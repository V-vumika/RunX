import { describe, expect, it } from "vitest";
import type { RunResult } from "@/types/snapshot";
import { buildExplainContext, MAX_EXPLAIN_CODE_CHARS, parseExplainContext } from "./context";

const code = "value = 1\nprint(value)";
const context = { code, language: "python" as const, title: "Script", complexity: "O(1)", latestRun: null };
const result: RunResult = { snapshots: [], stdout: "1\n", error: null, truncated: false, durationMs: 1 };

describe("AI run context", () => {
  it("includes only output belonging to the exact current source and language", () => {
    expect(buildExplainContext(code, "python", result, { code, language: "python" }).latestRun?.stdout).toBe("1\n");
    expect(buildExplainContext("print(2)", "python", result, { code, language: "python" }).latestRun).toBeNull();
    expect(buildExplainContext(code, "javascript", result, { code, language: "python" }).latestRun).toBeNull();
    expect(buildExplainContext(code, "python", result, null).latestRun).toBeNull();
    expect(buildExplainContext(code, "python", null, { code, language: "python" }).latestRun).toBeNull();
  });
  it("bounds stdout/errors and excludes synthetic driver lines, variables and tracebacks", () => {
    const run: RunResult = {
      ...result, stdout: "x".repeat(6_001), truncated: true,
      error: { type: "Error", message: "e".repeat(1_001), line: 30, traceback: "PRIVATE_TRACEBACK" },
      snapshots: [1, 2, 2, 30].map((line, step) => ({ line, step, event: "line", stack: [], stdout: "PRIVATE_SNAPSHOT" })),
    };
    const payload = buildExplainContext(code, "python", run, { code, language: "python" });
    expect(payload.latestRun).toMatchObject({ outputClipped: true, truncated: true, executedLines: [1, 2], error: { line: null } });
    expect(payload.latestRun?.stdout).toHaveLength(6_000);
    expect(payload.latestRun?.error?.message).toHaveLength(1_000);
    expect(JSON.stringify(payload)).not.toContain("PRIVATE");
  });
  it("strips unexpected fields at both request and run levels", () => {
    const parsed = parseExplainContext({
      ...context, user_id: "PRIVATE_ID", stdin: "PRIVATE_STDIN", inputs: { n: "PRIVATE_INPUT" }, url: "#s=PRIVATE_CODE",
      latestRun: { stdout: "1", outputClipped: false, error: { type: "Error", message: "oops", line: 2, traceback: "PRIVATE_TRACEBACK" }, truncated: false, executedLines: [1, 1], snapshots: "PRIVATE_VARIABLES" },
    });
    expect(parsed?.latestRun?.executedLines).toEqual([1]);
    expect(JSON.stringify(parsed)).not.toContain("PRIVATE");
    expect(parseExplainContext(context)).toEqual(context);
  });
  it.each([
    null, [], {}, { ...context, code: " " }, { ...context, code: "x".repeat(MAX_EXPLAIN_CODE_CHARS + 1) },
    { ...context, language: "cpp" }, { ...context, title: 2 }, { ...context, complexity: null },
    { ...context, latestRun: {} }, { ...context, latestRun: { stdout: 1 } },
    { ...context, latestRun: { stdout: "", outputClipped: false, truncated: false, error: null, executedLines: [3] } },
    { ...context, latestRun: { stdout: "", outputClipped: false, truncated: false, error: { type: "Error", message: "oops", line: -1 }, executedLines: [] } },
  ])("rejects malformed or oversized context (%j)", (value) => expect(parseExplainContext(value)).toBeNull());
});
