/** Public quota metadata only. Never expose the quota subject or reservation ID. */
export type ExplanationUsage = {
  tier: "guest" | "signed-in";
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
};

export function parseExplanationUsage(value: unknown): ExplanationUsage | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const limit = data.tier === "guest" ? 3 : data.tier === "signed-in" ? 10 : 0;
  if (!limit || data.limit !== limit || !Number.isInteger(data.used) || (data.used as number) < 0 || (data.used as number) > limit || data.remaining !== limit - (data.used as number) || typeof data.resetsAt !== "string" || !Number.isFinite(Date.parse(data.resetsAt))) return null;
  return { tier: data.tier as ExplanationUsage["tier"], limit, used: data.used as number, remaining: data.remaining as number, resetsAt: data.resetsAt };
}
