import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class ProviderError extends Error { constructor(public readonly kind: string) { super(kind); } }
  class QuotaError extends Error { constructor() { super("Explanation usage could not be checked. Please try again later."); } }
  return { configured: vi.fn(), explain: vi.fn(), reserve: vi.fn(), settle: vi.fn(), ExplanationError: ProviderError, ExplanationQuotaError: QuotaError };
});
vi.mock("@/lib/ai/explain", () => ({ explanationConfigured: mocks.configured, explainWithLLM: mocks.explain, ExplanationError: mocks.ExplanationError }));
vi.mock("@/lib/ai/usage", () => ({ reserveExplanation: mocks.reserve, ExplanationQuotaError: mocks.ExplanationQuotaError }));

const context = { code: "print(1)", language: "python", title: "Script", complexity: "O(1)", latestRun: null };
const usage = { tier: "guest", limit: 3, used: 1, remaining: 2, resetsAt: "2026-12-24T00:00:00Z" };
const request = (body: unknown = context, headers = {}) => new Request("https://runx.test/api/explain", {
  method: "POST", headers: { Origin: "https://runx.test", "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks();
  mocks.configured.mockReturnValue(true);
  mocks.explain.mockResolvedValue({ text: "A concise explanation.", configured: true });
  mocks.reserve.mockResolvedValue({ allowed: true, usage, settle: mocks.settle });
  mocks.settle.mockResolvedValue(usage);
});
afterEach(() => vi.restoreAllMocks());

describe("AI explanation API", () => {
  it("validates and allowlists input before invoking the provider and never caches it", async () => {
    const { POST } = await import("./route");
    const response = await POST(request({ ...context, user_id: "PRIVATE_ID", stdin: "PRIVATE_STDIN", url: "#s=PRIVATE_CODE" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.explain.mock.calls[0][0]).toEqual(context);
    expect(await response.json()).toEqual({ text: "A concise explanation.", configured: true, usage });
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(true);
  });
  it("accepts the real Host when Next normalizes the URL host", async () => {
    const { POST } = await import("./route");
    const response = await POST(new Request("http://localhost:3000/api/explain", {
      method: "POST", headers: { Origin: "http://127.0.0.1:3000", Host: "127.0.0.1:3000", "Content-Type": "application/json" }, body: JSON.stringify(context),
    }));
    expect(response.status).toBe(200);
  });
  it("rejects other origins and invalid media types without calling AI", async () => {
    const { POST } = await import("./route");
    expect((await POST(request(context, { Origin: "https://evil.test" }))).status).toBe(403);
    expect((await POST(request(context, { Origin: "" }))).status).toBe(403);
    expect((await POST(request(context, { "Content-Type": "text/plain" }))).status).toBe(415);
    expect(mocks.explain).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON, invalid context and oversized streamed bodies", async () => {
    const { POST } = await import("./route");
    expect((await POST(request(null))).status).toBe(400);
    expect((await POST(request({ ...context, code: "x".repeat(24001) }))).status).toBe(400);
    for (const body of ["{bad", "x".repeat(256001)]) {
      expect((await POST(new Request("https://runx.test/api/explain", { method: "POST", headers: { Origin: "https://runx.test", "Content-Type": "application/json" }, body }))).status).toBe(400);
    }
    expect(mocks.explain).not.toHaveBeenCalled();
  });
  it("reports an unconfigured backend as a usable error state", async () => {
    const { POST } = await import("./route");
    mocks.configured.mockReturnValue(false);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ configured: false, text: null });
    expect(mocks.explain).not.toHaveBeenCalled();
  });
  it("returns a daily-limit card contract and reset Retry-After without invoking AI", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-23T23:59:00Z"));
    const { POST } = await import("./route");
    mocks.reserve.mockResolvedValue({ allowed: false, usage: { ...usage, used: 3, remaining: 0 }, settle: mocks.settle });
    const blocked = await POST(request());
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("60");
    expect(await blocked.json()).toMatchObject({ code: "daily_limit", usage: { limit: 3, remaining: 0, resetsAt: usage.resetsAt } });
    expect(mocks.explain).not.toHaveBeenCalled();
    expect(mocks.settle).not.toHaveBeenCalled();
  });
  it("fails closed if quota storage or verified auth is unavailable", async () => {
    const { POST } = await import("./route");
    mocks.reserve.mockRejectedValue(new Error("PRIVATE_DATABASE_KEY"));
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("PRIVATE");
    expect(mocks.explain).not.toHaveBeenCalled();
  });
  it("does not deliver a generation whose quota commit fails", async () => {
    const { POST } = await import("./route");
    mocks.settle.mockRejectedValueOnce(new mocks.ExplanationQuotaError());
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("A concise explanation");
    expect(mocks.settle.mock.calls).toEqual([[true], [false]]);
  });
  it.each([["timeout", 504], ["refused", 422], ["rate_limit", 429], ["invalid_response", 502], ["aborted", 408]])("handles provider failure %s without returning secrets", async (kind, status) => {
    const { POST } = await import("./route");
    mocks.explain.mockRejectedValue(new mocks.ExplanationError(kind as string));
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(false);
    if (kind === "rate_limit") expect(await response.clone().json()).toMatchObject({ code: "provider_rate_limit" });
    expect(await response.text()).not.toContain("PRIVATE");
  });
  it("does not expose unexpected provider exception text", async () => {
    const { POST } = await import("./route");
    mocks.explain.mockRejectedValue(new Error("PRIVATE_KEY_OR_CODE"));
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("PRIVATE");
  });
});
