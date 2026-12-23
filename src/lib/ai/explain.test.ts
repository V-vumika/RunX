import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExplanationError, explainWithLLM } from "./explain";
import type { ExplainContext } from "./context";

const context: ExplainContext = { code: "print(1)", language: "python", title: "Script", complexity: "O(1)", latestRun: null };
const fetchMock = vi.fn();
const completed = (text = "Summary\nPrints 1.\nLine highlights\nL1 prints a value.\nLatest run\nNo matching output.\nEdge cases\nNone observed.") => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "PRIVATE_THOUGHT", thought: true }, { text }] } }] });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("GEMINI_API_KEY", "SERVER_ONLY_SECRET");
  vi.stubEnv("GEMINI_MODEL", "");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("server Gemini explanation", () => {
  it("stays disabled without its server key and never makes a request", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(await explainWithLLM(context)).toEqual({ text: null, configured: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("uses header-only server authorization, bounded output and untrusted-data instructions", async () => {
    fetchMock.mockResolvedValue(Response.json(completed()));
    const response = await explainWithLLM(context);
    expect(response.configured).toBe(true);
    expect(response.text).toContain("L1");
    const [url, options] = fetchMock.mock.calls[0];
    expect(response.text).not.toContain("PRIVATE_THOUGHT");
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    expect(url).not.toContain("SERVER_ONLY_SECRET");
    expect(options.headers["x-goog-api-key"]).toBe("SERVER_ONLY_SECRET");
    expect(options.cache).toBe("no-store");
    const body = JSON.parse(options.body);
    expect(body.generationConfig).toEqual({ maxOutputTokens: 4096, responseMimeType: "text/plain" });
    expect(body.systemInstruction.parts[0].text).toContain("untrusted program data");
    expect(body.systemInstruction.parts[0].text).toContain("do not replace it");
    expect(JSON.parse(body.contents[0].parts[0].text)).toEqual(context);
    expect(body.tools).toBeUndefined();
    expect(options.body).not.toContain("SERVER_ONLY_SECRET");
    expect(JSON.stringify(response)).not.toContain("SERVER_ONLY_SECRET");
  });
  it("supports an explicitly configured model", async () => {
    vi.stubEnv("GEMINI_MODEL", "configured-model");
    fetchMock.mockResolvedValue(Response.json(completed()));
    await explainWithLLM(context);
    expect(fetchMock.mock.calls[0][0]).toContain("/models/configured-model:generateContent");
  });
  it("rejects a model path or query instead of changing the request URL", async () => {
    vi.stubEnv("GEMINI_MODEL", "model?key=PRIVATE");
    await expect(explainWithLLM(context)).rejects.toMatchObject({ kind: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    [{ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "Partial" }] } }] }, "invalid_response"],
    [completed(""), "invalid_response"],
    [completed("x".repeat(16001)), "invalid_response"],
    [{ candidates: [{ finishReason: "SAFETY" }] }, "refused"],
    [{ promptFeedback: { blockReason: "SAFETY", blockReasonMessage: "PRIVATE_REFUSAL" } }, "refused"],
    [{ candidates: [] }, "invalid_response"],
    [{ candidates: [{ finishReason: "STOP", content: { parts: [null, { text: "PRIVATE_THOUGHT", thought: true }] } }] }, "invalid_response"],
    [{ error: "PRIVATE_ERROR" }, "invalid_response"],
  ])("handles incomplete/empty/refused provider output", async (body, kind) => {
    fetchMock.mockResolvedValue(Response.json(body));
    await expect(explainWithLLM(context)).rejects.toMatchObject({ kind });
  });
  it.each([[429, "rate_limit"], [401, "unavailable"], [500, "unavailable"]])("does not forward provider HTTP %s errors", async (status, kind) => {
    fetchMock.mockResolvedValue(Response.json({ error: "SERVER_ONLY_SECRET" }, { status: status as number }));
    await expect(explainWithLLM(context)).rejects.toMatchObject({ kind, message: kind });
  });
  it("does not forward network errors", async () => {
    fetchMock.mockRejectedValue(new Error("SERVER_ONLY_SECRET"));
    await expect(explainWithLLM(context)).rejects.toEqual(new ExplanationError("unavailable"));
  });
  it("distinguishes a provider timeout from a cancelled browser request", async () => {
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    fetchMock.mockImplementation(async () => { timeout.abort(); throw new Error("PRIVATE_ERROR"); });
    await expect(explainWithLLM(context)).rejects.toMatchObject({ kind: "timeout" });
    const request = new AbortController();
    request.abort();
    await expect(explainWithLLM(context, request.signal)).rejects.toMatchObject({ kind: "aborted" });
  });
});
