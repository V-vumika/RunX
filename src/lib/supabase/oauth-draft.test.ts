import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberOAuthDraft, takeOAuthDraft } from "./oauth-draft";

const draft = { language: "python" as const, code: "def solve(n):\n    return n", stdin: "private input", inputs: { n: "4" } };
let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("window", { sessionStorage: {
    setItem: (key: string, value: string) => storage.set(key, value),
    getItem: (key: string) => storage.get(key) ?? null,
    removeItem: (key: string) => storage.delete(key),
  } });
});
afterEach(() => vi.unstubAllGlobals());
describe("OAuth editor draft", () => {
  it("preserves only this tab's editor configuration and consumes it once", () => {
    rememberOAuthDraft(draft);
    expect(takeOAuthDraft()).toEqual(draft);
    expect(takeOAuthDraft()).toBeNull();
    expect(storage.size).toBe(0);
  });
  it("discards malformed storage safely", () => {
    storage.set("runx:oauth-draft", "{bad json");
    expect(takeOAuthDraft()).toBeNull();
    expect(storage.size).toBe(0);
  });
  it("returns no draft if browser storage is unavailable", () => {
    vi.stubGlobal("window", { get sessionStorage() { throw new Error("blocked"); } });
    expect(takeOAuthDraft()).toBeNull();
  });
});
