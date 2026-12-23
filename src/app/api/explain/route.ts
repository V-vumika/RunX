import { explainWithLLM, explanationConfigured, ExplanationError } from "@/lib/ai/explain";
import { MAX_EXPLAIN_BODY_BYTES, parseExplainContext } from "@/lib/ai/context";
import { ExplanationQuotaError, reserveExplanation } from "@/lib/ai/usage";
import type { ExplanationUsage } from "@/lib/ai/usage-contract";

export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status: number, extraHeaders = {}) => Response.json(body, { status, headers: { ...headers, ...extraHeaders } });

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_EXPLAIN_BODY_BYTES) throw new Error("size");
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally { await reader.cancel(); }
}

export async function POST(request: Request) {
  // Compare the actual Host header, since Next can normalize request.url to localhost.
  try {
    const origin = new URL(request.headers.get("origin") ?? "");
    const url = new URL(request.url);
    if (origin.host !== (request.headers.get("host") ?? url.host) || origin.protocol !== url.protocol) throw new Error("origin");
  } catch {
    return reply({ error: "AI requests must come from this app." }, 403);
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return reply({ error: "Expected JSON." }, 415);
  let context;
  try { context = parseExplainContext(await readBody(request)); } catch { /* Invalid or oversized data. */ }
  if (!context) return reply({ error: "Enter Python or JavaScript code up to 24,000 characters, with a valid run summary." }, 400);
  if (!explanationConfigured()) return reply({ text: null, configured: false, error: "AI Explanation is not configured on the server." }, 503);
  let reservation;
  try { reservation = await reserveExplanation(request); }
  catch { return reply({ error: new ExplanationQuotaError().message }, 503); }
  if (!reservation.allowed) {
    const seconds = Math.max(1, Math.ceil((Date.parse(reservation.usage.resetsAt) - Date.now()) / 1_000));
    return reply({ code: "daily_limit", error: "Your daily free explanations are used up.", usage: reservation.usage }, 429, { "Retry-After": String(seconds) });
  }
  try {
    const result = await explainWithLLM(context, request.signal);
    if (!result.configured || !result.text) throw new ExplanationError("unavailable");
    if (request.signal.aborted) throw new ExplanationError("aborted");
    const usage = await reservation.settle(true);
    return reply({ ...result, usage }, 200);
  } catch (error) {
    let usage: ExplanationUsage | undefined;
    // Failed generations return their credit. Crashed requests expire after two minutes.
    try { usage = await reservation.settle(false); } catch { /* Fail closed; the lease will expire. */ }
    if (error instanceof ExplanationQuotaError) return reply({ error: error.message }, 503);
    const kind = error instanceof ExplanationError ? error.kind : "unavailable";
    if (kind === "timeout") return reply({ error: "AI Explanation timed out. Please try again.", usage }, 504);
    if (kind === "rate_limit") return reply({ code: "provider_rate_limit", error: "The AI provider is busy. Please try again later.", usage }, 429);
    if (kind === "refused") return reply({ error: "AI could not explain this code. Try a smaller example.", usage }, 422);
    if (kind === "invalid_response") return reply({ error: "AI returned an empty or incomplete explanation. Try a smaller example or retry.", usage }, 502);
    if (kind === "aborted") return reply({ error: "Explanation request cancelled.", usage }, 408);
    return reply({ error: "AI Explanation is temporarily unavailable. Please try again.", usage }, 502);
  }
}
