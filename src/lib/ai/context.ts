import type { Language } from "@/lib/execution/entry";
import type { RunResult } from "@/types/snapshot";
import { classifyProgram } from "@/lib/explain/classify";

export const MAX_EXPLAIN_CODE_CHARS = 24_000;
export const MAX_EXPLAIN_BODY_BYTES = 256_000;
const MAX_OUTPUT_CHARS = 6_000;

export type ResultContext = { code: string; language: Language };
export type ExplainContext = {
  code: string;
  language: "python" | "javascript";
  title: string;
  complexity: string;
  latestRun: {
    stdout: string;
    outputClipped: boolean;
    error: { type: string; message: string; line: number | null } | null;
    truncated: boolean;
    executedLines: number[];
  } | null;
};
export type ExplainResult = { text: string | null; configured: boolean };

/** Select a bounded run summary, never variables, stdin, inputs, URLs or traces. */
export function buildExplainContext(code: string, language: ExplainContext["language"], result: RunResult | null, resultContext: ResultContext | null): ExplainContext {
  const matches = result && resultContext?.code === code && resultContext.language === language;
  const summary = matches ? classifyProgram(code, result.snapshots, result.complexity, language) : null;
  const lineCount = code.split("\n").length;
  return {
    code, language, title: summary?.title ?? "Current code", complexity: summary?.complexity ?? "—",
    latestRun: matches ? {
      stdout: result.stdout.slice(0, MAX_OUTPUT_CHARS),
      outputClipped: result.stdout.length > MAX_OUTPUT_CHARS,
      error: result.error ? {
        type: result.error.type.slice(0, 120), message: result.error.message.slice(0, 1_000),
        line: result.error.line !== null && result.error.line >= 1 && result.error.line <= lineCount ? result.error.line : null,
      } : null,
      truncated: result.truncated,
      executedLines: [...new Set(result.snapshots.map((step) => step.line))]
        .filter((line) => Number.isInteger(line) && line >= 1 && line <= lineCount).slice(0, 256),
    } : null,
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

/** Rebuild the API payload so extra properties cannot reach the provider. */
export function parseExplainContext(value: unknown): ExplainContext | null {
  if (!record(value) || !text(value.code, MAX_EXPLAIN_CODE_CHARS) || !value.code.trim()) return null;
  if (value.language !== "python" && value.language !== "javascript") return null;
  if (!text(value.title, 160) || !text(value.complexity, 120)) return null;
  let latestRun: ExplainContext["latestRun"] = null;
  if (value.latestRun !== null) {
    const run = value.latestRun;
    if (!record(run) || !text(run.stdout, MAX_OUTPUT_CHARS) || typeof run.outputClipped !== "boolean" || typeof run.truncated !== "boolean") return null;
    const lineCount = value.code.split("\n").length;
    if (!Array.isArray(run.executedLines) || run.executedLines.length > 256 || !run.executedLines.every((line) => Number.isInteger(line) && line >= 1 && line <= lineCount)) return null;
    let error: NonNullable<ExplainContext["latestRun"]>["error"] = null;
    if (run.error !== null) {
      if (!record(run.error) || !text(run.error.type, 120) || !text(run.error.message, 1_000)) return null;
      const line = run.error.line;
      if (line !== null && (typeof line !== "number" || !Number.isInteger(line) || line < 1 || line > lineCount)) return null;
      error = { type: run.error.type, message: run.error.message, line: line as number | null };
    }
    latestRun = { stdout: run.stdout, outputClipped: run.outputClipped, truncated: run.truncated, executedLines: [...new Set(run.executedLines)], error };
  }
  return { code: value.code, language: value.language, title: value.title, complexity: value.complexity, latestRun };
}
