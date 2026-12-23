import { describe, expect, it } from "vitest";
import { MAX_RUN_BODY_BYTES, parseNewSavedRun, readRunBody } from "./saved-runs";
import { safeAuthNext } from "./redirect";

const run = { title: " Practice ", language: "javascript", code: "function solve(n) { return n; }", stdin: "", inputs: { n: "[1,2]" } };

describe("saved run validation", () => {
  it("keeps only explicit source/configuration fields, dropping forged owners and results", () => {
    expect(parseNewSavedRun({ ...run, user_id: "another-user", id: "forged", stdout: "output", snapshots: [1], error: "private" }))
      .toEqual({ ...run, title: "Practice" });
  });
  it.each([
    null, { ...run, title: " " }, { ...run, title: "a".repeat(121) },
    { ...run, language: "cpp" }, { ...run, code: " " }, { ...run, code: "x".repeat(100001) },
    { ...run, code: "界".repeat(33334) }, { ...run, stdin: "a".repeat(16001) },
    { ...run, inputs: [] }, { ...run, inputs: { n: 4 } }, { ...run, inputs: { n: "a".repeat(32000) } },
  ])("rejects invalid or oversized data (%j)", (value) => expect(parseNewSavedRun(value)).toBeNull());
  it("accepts Unicode titles and source", () => {
    expect(parseNewSavedRun({ ...run, title: "অনুশীলন", code: "print('বাংলা')", language: "python" })?.title).toBe("অনুশীলন");
  });
  it("reads JSON but bounds chunked bodies and rejects malformed JSON", async () => {
    const request = (body: string) => new Request("https://runx.test/api/saved-runs", { method: "POST", body });
    expect(await readRunBody(request(JSON.stringify(run)))).toEqual(run);
    await expect(readRunBody(request("x".repeat(MAX_RUN_BODY_BYTES + 1)))).rejects.toThrow("Body too large");
    await expect(readRunBody(request("{bad"))).rejects.toThrow();
  });
});

describe("OAuth redirects", () => {
  it.each([null, "/app", "/app/interview", "//evil.test", "https://evil.test", "/\\evil.test", "/app#s=PRIVATE", "/app?next=https://evil.test", "/auth/callback", "/%2f%2fevil.test", "/app/saved?code=PRIVATE"])("uses a fixed safe default for %s", (value) => {
    expect(safeAuthNext(value)).toBe("/app");
  });
  it("allows the saved library destination without copying arbitrary URL data", () => {
    expect(safeAuthNext("/app/saved")).toBe("/app/saved");
  });
});
