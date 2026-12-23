/** Server-only quota service. The admin client never receives user session cookies. */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { parseExplanationUsage, type ExplanationUsage } from "./usage-contract";
import { developmentCookieSecret, reserveMemoryExplanation } from "./usage-memory";

const COOKIE = "runx_ai_guest";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class ExplanationQuotaError extends Error {
  constructor() { super("Explanation usage could not be checked. Please try again later."); }
}

function signature(id: string, secret: string) {
  return createHmac("sha256", secret).update(`runx-ai:v1:${id}`).digest("base64url");
}

function readGuest(value: string | undefined, secret: string): string | null {
  const [version, id, mac, extra] = value?.split(".") ?? [];
  if (version !== "v1" || !UUID.test(id ?? "") || !/^[A-Za-z0-9_-]{43}$/.test(mac ?? "") || extra !== undefined) return null;
  const expected = Buffer.from(signature(id, secret));
  return timingSafeEqual(expected, Buffer.from(mac)) ? id : null;
}

export type ExplanationReservation = {
  allowed: boolean;
  usage: ExplanationUsage;
  settle: (success: boolean) => Promise<ExplanationUsage>;
};

function logDevelopmentError(operation: string, error: unknown) {
  if (process.env.NODE_ENV !== "development") return;
  // Preserve actionable database diagnostics without dumping request/cookie objects or keys.
  const diagnostic: Record<string, string> = {};
  for (const field of ["name", "message", "code", "details", "hint"]) {
    const value = error && typeof error === "object" ? (error as Record<string, unknown>)[field] : undefined;
    if (typeof value !== "string") continue;
    let safe = value;
    for (const key of ["SUPABASE_SERVICE_ROLE_KEY", "AI_GUEST_COOKIE_SECRET", "GEMINI_API_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
      const secret = process.env[key]?.trim();
      if (secret) safe = safe.split(secret).join("[redacted]");
    }
    diagnostic[field] = safe.replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 2_000);
  }
  console.error(`[RunX AI usage] ${operation}.`, diagnostic);
}

async function explanationSubject(request: Request, secret: string): Promise<string> {
  try {
    const auth = await createClient();
    if (!auth) throw new Error("Supabase public URL/anon key is not configured.");
    const { data, error } = await auth.auth.getUser();
    if (error && error.name !== "AuthSessionMissingError") throw error;
    if (data.user && !error) {
      if (!UUID.test(data.user.id)) throw new Error("Supabase returned an invalid user ID.");
      return `user:${data.user.id.toLowerCase()}`;
    }
  } catch (error) {
    if (process.env.NODE_ENV !== "development") throw error;
    logDevelopmentError("Identity check failed; using a guest identity", error);
  }
  const jar = await cookies();
  let id = readGuest(jar.get(COOKIE)?.value, secret);
  if (!id) {
    id = randomUUID();
    jar.set(COOKIE, `v1.${id}.${signature(id, secret)}`, {
      httpOnly: true, sameSite: "lax", secure: new URL(request.url).protocol === "https:",
      path: "/api/explain", maxAge: 60 * 60 * 24 * 365,
    });
  }
  return `guest:${id}`;
}

export async function reserveExplanation(request: Request): Promise<ExplanationReservation> {
  let subject: string | undefined;
  const development = process.env.NODE_ENV === "development";
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const secret = process.env.AI_GUEST_COOKIE_SECRET?.trim();
    const missing = [!url && "NEXT_PUBLIC_SUPABASE_URL", !serviceKey && "SUPABASE_SERVICE_ROLE_KEY", (!secret || secret.length < 32) && "AI_GUEST_COOKIE_SECRET (32+ characters)"].filter(Boolean);
    if (missing.length) throw new Error(`Missing/invalid explanation quota configuration: ${missing.join(", ")}`);
    // getUser verifies with Supabase Auth; never trust client-provided IDs or tiers.
    subject = await explanationSubject(request, secret!);
    const admin = createAdminClient(url!, serviceKey!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const requestId = randomUUID();
    const { data: reservation, error: reserveError } = await admin.rpc("reserve_ai_explanation", { p_subject: subject, p_request_id: requestId }).abortSignal(AbortSignal.timeout(5_000));
    const usage = parseExplanationUsage(reservation?.usage);
    if (reserveError) throw reserveError;
    if (!usage || typeof reservation?.allowed !== "boolean") throw new Error("Invalid response from reserve_ai_explanation.");
    let localReservation: ExplanationReservation | undefined;
    return {
      allowed: reservation.allowed, usage,
      async settle(success) {
        try {
          const { data: result, error: settleError } = await admin.rpc("settle_ai_explanation", { p_request_id: requestId, p_success: success }).abortSignal(AbortSignal.timeout(5_000));
          const finalUsage = parseExplanationUsage(result?.usage);
          if (settleError) throw settleError;
          if (!finalUsage || (success && result?.settled !== true)) throw new Error("Invalid or expired response from settle_ai_explanation.");
          return finalUsage;
        } catch (error) {
          if (development) {
            logDevelopmentError("Quota settlement failed; using development-only in-memory quotas", error);
            localReservation ??= reserveMemoryExplanation(subject!);
            return localReservation.settle(success);
          }
          throw new ExplanationQuotaError();
        }
      },
    };
  } catch (error) {
    if (development) {
      logDevelopmentError("Quota reservation failed; using development-only in-memory quotas", error);
      const configuredSecret = process.env.AI_GUEST_COOKIE_SECRET?.trim();
      const secret = configuredSecret && configuredSecret.length >= 32 ? configuredSecret : developmentCookieSecret();
      subject ??= await explanationSubject(request, secret);
      return reserveMemoryExplanation(subject);
    }
    throw new ExplanationQuotaError(); // Production never bypasses durable quotas or exposes diagnostics.
  }
}
