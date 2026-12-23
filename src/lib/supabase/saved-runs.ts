import type { NewSavedRun, RunDraft } from "./database.types";

// Includes JSON escaping overhead for the field limits below.
export const MAX_RUN_BODY_BYTES = 1_000_000;
const bytes = (value: string) => new TextEncoder().encode(value).byteLength;

export function parseRunDraft(value: unknown): RunDraft | null {
  if (!value || typeof value !== "object") return null;
  const run = value as Record<string, unknown>;
  if (run.language !== "python" && run.language !== "javascript") return null;
  if (typeof run.code !== "string" || !run.code.trim() || bytes(run.code) > 100_000) return null;
  if (typeof run.stdin !== "string" || bytes(run.stdin) > 16_000) return null;
  if (!run.inputs || typeof run.inputs !== "object" || Array.isArray(run.inputs)) return null;
  if (!Object.values(run.inputs).every((input) => typeof input === "string")) return null;
  if (bytes(JSON.stringify(run.inputs)) > 32_000) return null;
  return { language: run.language, code: run.code, stdin: run.stdin, inputs: { ...run.inputs } as RunDraft["inputs"] };
}

/** Construct an allowlisted object; ignore client-supplied owner IDs and output. */
export function parseNewSavedRun(value: unknown): NewSavedRun | null {
  const draft = parseRunDraft(value);
  if (!draft) return null;
  const title = (value as Record<string, unknown>).title;
  if (typeof title !== "string" || !title.trim() || [...title.trim()].length > 120) return null;
  return { ...draft, title: title.trim() };
}

/** Bound the body while streaming, even if Content-Length was omitted or forged. */
export async function readRunBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RUN_BODY_BYTES) throw new Error("Body too large");
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(body));
  } finally {
    await reader.cancel();
  }
}
