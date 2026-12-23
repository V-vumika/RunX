import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExplanationQuotaError, reserveExplanation } from "./usage";
import { parseExplanationUsage } from "./usage-contract";

const mocks = vi.hoisted(() => ({ authClient: vi.fn(), getUser: vi.fn(), cookies: vi.fn(), getCookie: vi.fn(), setCookie: vi.fn(), admin: vi.fn(), rpc: vi.fn(), result: vi.fn(), explain: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.authClient }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.admin }));
vi.mock("@/lib/ai/explain", () => ({ explanationConfigured: () => true, explainWithLLM: mocks.explain, ExplanationError: class extends Error {} }));
const request = new Request("https://runx.test/api/explain", { method: "POST", body: JSON.stringify({ user_id: "forged", tier: "signed-in", limit: 999 }) });
const usage = { tier: "guest", limit: 3, used: 1, remaining: 2, resetsAt: "2026-12-24T00:00:00Z" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  Reflect.deleteProperty(globalThis, "__runxExplanationUsage");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "PRIVATE_SERVICE_ROLE");
  vi.stubEnv("AI_GUEST_COOKIE_SECRET", "test-secret-at-least-thirty-two-characters");
  mocks.authClient.mockResolvedValue({ auth: { getUser: mocks.getUser } });
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: { name: "AuthSessionMissingError" } });
  mocks.cookies.mockResolvedValue({ get: mocks.getCookie, set: mocks.setCookie });
  mocks.admin.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockReturnValue({ abortSignal: mocks.result });
  mocks.result.mockResolvedValue({ data: { allowed: true, usage }, error: null });
  mocks.explain.mockResolvedValue({ text: "A concise explanation.", configured: true });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); Reflect.deleteProperty(globalThis, "__runxExplanationUsage"); });

describe("durable explanation quotas", () => {
  it("assigns guests a signed HttpOnly cookie and never takes an identity/tier from the body", async () => {
    const reservation = await reserveExplanation(request);
    expect(reservation).toMatchObject({ allowed: true, usage });
    const [name, value, options] = mocks.setCookie.mock.calls[0];
    expect(name).toBe("runx_ai_guest");
    expect(value).toMatch(/^v1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, path: "/api/explain" });
    expect(mocks.rpc.mock.calls[0]).toEqual(["reserve_ai_explanation", { p_subject: `guest:${value.split(".")[1]}`, p_request_id: expect.any(String) }]);
    expect(mocks.admin).toHaveBeenCalledWith("https://project.supabase.co", "PRIVATE_SERVICE_ROLE", { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    expect(JSON.stringify(reservation)).not.toContain(value);
    expect(JSON.stringify(reservation)).not.toContain("PRIVATE_SERVICE_ROLE");
  });
  it("reuses a valid cookie across requests and rejects a modified identifier/signature", async () => {
    await reserveExplanation(request);
    const cookie = mocks.setCookie.mock.calls[0][1] as string;
    mocks.getCookie.mockReturnValue({ value: cookie });
    mocks.setCookie.mockClear();
    await reserveExplanation(request);
    expect(mocks.setCookie).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls[1][1].p_subject).toBe(mocks.rpc.mock.calls[0][1].p_subject);
    mocks.getCookie.mockReturnValue({ value: `${cookie.slice(0, -1)}${cookie.endsWith("a") ? "b" : "a"}` });
    await reserveExplanation(request);
    expect(mocks.setCookie).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[2][1].p_subject).not.toBe(mocks.rpc.mock.calls[0][1].p_subject);
  });
  it("uses verified Supabase user identity and the signed-in quota, without a guest cookie", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "a0000000-0000-4000-8000-000000000001" } }, error: null });
    const userUsage = { ...usage, tier: "signed-in", limit: 10, remaining: 9 };
    mocks.result.mockResolvedValue({ data: { allowed: true, usage: userUsage }, error: null });
    expect(await reserveExplanation(request)).toMatchObject({ usage: userUsage });
    expect(mocks.rpc.mock.calls[0][1].p_subject).toBe("user:a0000000-0000-4000-8000-000000000001");
    expect(mocks.cookies).not.toHaveBeenCalled();
  });
  it.each([null, { name: "AuthRetryableFetchError" }, { name: "AuthApiError" }])("does not downgrade unknown/failed auth to a guest", async (error) => {
    if (!error) mocks.authClient.mockResolvedValue(null);
    else mocks.getUser.mockResolvedValue({ data: { user: null }, error });
    await expect(reserveExplanation(request)).rejects.toBeInstanceOf(ExplanationQuotaError);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "AI_GUEST_COOKIE_SECRET"])("fails closed without %s", async (key) => {
    vi.stubEnv(key, "");
    await expect(reserveExplanation(request)).rejects.toBeInstanceOf(ExplanationQuotaError);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("fails closed for a short cookie secret or unavailable database, without raw error text", async () => {
    vi.stubEnv("AI_GUEST_COOKIE_SECRET", "short");
    await expect(reserveExplanation(request)).rejects.toBeInstanceOf(ExplanationQuotaError);
    vi.stubEnv("AI_GUEST_COOKIE_SECRET", "long-enough-test-cookie-secret-for-runx");
    mocks.result.mockRejectedValue(new Error("PRIVATE_DATABASE_ERROR"));
    await expect(reserveExplanation(request)).rejects.toEqual(new ExplanationQuotaError());
  });
  it("reports exhaustion without requesting a configurable client-side limit", async () => {
    mocks.result.mockResolvedValue({ data: { allowed: false, usage: { ...usage, used: 3, remaining: 0 } }, error: null });
    expect(await reserveExplanation(request)).toMatchObject({ allowed: false, usage: { remaining: 0 } });
    expect(Object.keys(mocks.rpc.mock.calls[0][1])).toEqual(["p_subject", "p_request_id"]);
  });
  it("settles with the server-generated reservation ID and refunds provider failures", async () => {
    const reservation = await reserveExplanation(request);
    mocks.result.mockResolvedValue({ data: { settled: false, usage: { ...usage, used: 0, remaining: 3 } }, error: null });
    expect(await reservation.settle(false)).toMatchObject({ used: 0, remaining: 3 });
    expect(mocks.rpc.mock.calls[1]).toEqual(["settle_ai_explanation", { p_request_id: mocks.rpc.mock.calls[0][1].p_request_id, p_success: false }]);
    await expect(reservation.settle(true)).rejects.toBeInstanceOf(ExplanationQuotaError);
    mocks.result.mockResolvedValue({ data: { settled: true, usage }, error: null });
    expect(await reservation.settle(true)).toEqual(usage);
  });
  it.each([null, {}, { ...usage, tier: "paid" }, { ...usage, limit: 999 }, { ...usage, remaining: 9 }, { ...usage, used: -1 }, { ...usage, resetsAt: "bad" }])("rejects invalid public quota metadata", (value) => {
    expect(parseExplanationUsage(value)).toBeNull();
  });
});

describe("development explanation quota fallback", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.setCookie.mockImplementation((_name, value) => mocks.getCookie.mockReturnValue({ value }));
  });

  it("uses a daily guest counter without service credentials or a configured cookie secret", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("AI_GUEST_COOKIE_SECRET", "");
    for (let i = 1; i <= 3; i++) {
      const reservation = await reserveExplanation(request);
      expect(reservation).toMatchObject({ allowed: true, usage: { tier: "guest", used: i, remaining: 3 - i } });
      expect(await reservation.settle(true)).toMatchObject({ used: i });
    }
    expect(await reserveExplanation(request)).toMatchObject({ allowed: false, usage: { used: 3, remaining: 0 } });
    expect(mocks.setCookie).toHaveBeenCalledOnce();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("SUPABASE_SERVICE_ROLE_KEY");
  });

  it("logs the underlying missing-table/function error and continues locally", async () => {
    mocks.result.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find public.reserve_ai_explanation", hint: "Reload the schema cache" } });
    const reservation = await reserveExplanation(request);
    expect(reservation.allowed).toBe(true);
    expect(await reservation.settle(true)).toMatchObject({ used: 1, remaining: 2 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Quota reservation failed"), expect.objectContaining({ code: "PGRST202", message: "Could not find public.reserve_ai_explanation" }));
  });

  it("refunds a failed generation and never refunds a completed credit on a late retry", async () => {
    mocks.result.mockRejectedValue(new Error("Local database unavailable"));
    const failed = await reserveExplanation(request);
    expect(await failed.settle(false)).toMatchObject({ used: 0, remaining: 3 });
    const completed = await reserveExplanation(request);
    await completed.settle(true);
    expect(await completed.settle(false)).toMatchObject({ used: 1, remaining: 2 });
  });

  it("counts concurrent reservations atomically and expires abandoned ones", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
    mocks.result.mockRejectedValue(new Error("Local database unavailable"));
    const reservations = await Promise.all(Array.from({ length: 12 }, () => reserveExplanation(request)));
    expect(reservations.filter((item) => item.allowed)).toHaveLength(3);
    vi.setSystemTime(new Date("2026-12-23T12:02:01Z"));
    expect(await reserveExplanation(request)).toMatchObject({ allowed: true, usage: { used: 1 } });
  });

  it("resets the local counter at midnight UTC", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T23:59:59Z"));
    mocks.result.mockRejectedValue(new Error("Local database unavailable"));
    for (let i = 0; i < 3; i++) await (await reserveExplanation(request)).settle(true);
    expect(await reserveExplanation(request)).toMatchObject({ allowed: false, usage: { resetsAt: "2026-12-24T00:00:00.000Z" } });
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    expect(await reserveExplanation(request)).toMatchObject({ allowed: true, usage: { used: 1, remaining: 2, resetsAt: "2026-12-25T00:00:00.000Z" } });
  });

  it("gives verified signed-in users ten local credits in separate account buckets", async () => {
    mocks.result.mockRejectedValue(new Error("Local database unavailable"));
    mocks.getUser.mockResolvedValue({ data: { user: { id: "a0000000-0000-4000-8000-000000000001" } }, error: null });
    for (let i = 1; i <= 10; i++) {
      const reservation = await reserveExplanation(request);
      expect(reservation).toMatchObject({ allowed: true, usage: { tier: "signed-in", limit: 10, used: i } });
      await reservation.settle(true);
    }
    expect(await reserveExplanation(request)).toMatchObject({ allowed: false });
    mocks.getUser.mockResolvedValue({ data: { user: { id: "a0000000-0000-4000-8000-000000000002" } }, error: null });
    expect(await reserveExplanation(request)).toMatchObject({ allowed: true, usage: { used: 1 } });
    expect(mocks.cookies).not.toHaveBeenCalled();
  });

  it("allows local guest testing when auth is unconfigured or unavailable", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    mocks.authClient.mockResolvedValueOnce(null);
    expect(await reserveExplanation(request)).toMatchObject({ allowed: true, usage: { tier: "guest" } });
    mocks.getUser.mockRejectedValueOnce(new Error("Auth network unavailable"));
    expect(await reserveExplanation(request)).toMatchObject({ allowed: true, usage: { tier: "guest", used: 2 } });
  });

  it("redacts configured credentials from development diagnostics", async () => {
    vi.stubEnv("GEMINI_API_KEY", "PRIVATE_GEMINI_KEY");
    mocks.result.mockRejectedValue(new Error("Connection failed: PRIVATE_SERVICE_ROLE PRIVATE_GEMINI_KEY Bearer private-session-token"));
    await reserveExplanation(request);
    const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logs).toContain("Connection failed");
    expect(logs).not.toContain("PRIVATE_SERVICE_ROLE");
    expect(logs).not.toContain("PRIVATE_GEMINI_KEY");
    expect(logs).not.toContain("private-session-token");
  });

  it("falls back when the database fails during settlement, with idempotent local accounting", async () => {
    const reservation = await reserveExplanation(request);
    mocks.result.mockRejectedValue(new Error("Settlement database unavailable"));
    expect(await reservation.settle(true)).toMatchObject({ used: 1 });
    expect(await reservation.settle(false)).toMatchObject({ used: 1 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Quota settlement failed"), expect.objectContaining({ message: "Settlement database unavailable" }));
  });

  it("lets the real API generate locally and returns 429 at the local daily limit", async () => {
    const { POST } = await import("@/app/api/explain/route");
    mocks.result.mockResolvedValue({ data: null, error: { code: "42P01", message: "Usage table does not exist" } });
    const apiRequest = () => new Request("http://localhost:3000/api/explain", {
      method: "POST", headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
      body: JSON.stringify({ code: "print(1)", language: "python", title: "Script", complexity: "O(1)", latestRun: null }),
    });
    for (let i = 0; i < 3; i++) {
      const response = await POST(apiRequest());
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ text: "A concise explanation.", configured: true });
    }
    const blocked = await POST(apiRequest());
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ code: "daily_limit", usage: { remaining: 0 } });
    expect(mocks.explain).toHaveBeenCalledTimes(3);
  });

  it.each(["production", "test"])("never falls back or logs diagnostics in %s", async (environment) => {
    vi.stubEnv("NODE_ENV", environment);
    mocks.result.mockRejectedValue(new Error("PRIVATE_DATABASE_ERROR"));
    await expect(reserveExplanation(request)).rejects.toEqual(new ExplanationQuotaError());
    expect(console.error).not.toHaveBeenCalled();
    expect(Reflect.has(globalThis, "__runxExplanationUsage")).toBe(false);
  });
});
