/** Development only: process-local daily quotas survive module reloads, not restarts. */
import { randomBytes, randomUUID } from "node:crypto";
import type { ExplanationReservation } from "./usage";
import type { ExplanationUsage } from "./usage-contract";

type Bucket = { resetsAt: number; completed: number; pending: Map<string, number> };
type MemoryUsage = { cookieSecret: string; buckets: Map<string, Bucket> };
const developmentGlobal = globalThis as typeof globalThis & { __runxExplanationUsage?: MemoryUsage };

function memory() {
  if (process.env.NODE_ENV !== "development") throw new Error("In-memory explanation quotas are development-only.");
  return developmentGlobal.__runxExplanationUsage ??= { cookieSecret: randomBytes(32).toString("base64url"), buckets: new Map() };
}

export function developmentCookieSecret() { return memory().cookieSecret; }

export function reserveMemoryExplanation(subject: string): ExplanationReservation {
  const buckets = memory().buckets;
  const now = new Date();
  const resetsAt = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  for (const [key, bucket] of buckets) if (bucket.resetsAt <= now.getTime()) buckets.delete(key);
  const key = `${resetsAt}:${subject}`;
  let bucket = buckets.get(key);
  if (!bucket) { bucket = { resetsAt, completed: 0, pending: new Map() }; buckets.set(key, bucket); }
  const current = bucket;
  const tier = subject.startsWith("user:") ? "signed-in" : "guest";
  const limit = tier === "guest" ? 3 : 10;
  function usage(): ExplanationUsage {
    for (const [id, expiry] of current.pending) if (expiry <= Date.now()) current.pending.delete(id);
    const used = current.completed + current.pending.size;
    return { tier, limit, used, remaining: limit - used, resetsAt: new Date(resetsAt).toISOString() };
  }
  if (usage().remaining === 0) return { allowed: false, usage: usage(), settle: async () => usage() };
  const id = randomUUID();
  current.pending.set(id, Date.now() + 120_000);
  let status: "reserved" | "completed" | "released" = "reserved";
  return {
    allowed: true, usage: usage(),
    async settle(success) {
      if (status === "reserved") {
        const expiry = current.pending.get(id) ?? 0;
        current.pending.delete(id);
        status = success && expiry > Date.now() ? "completed" : "released";
        if (status === "completed") current.completed++;
      }
      if (success && status !== "completed") throw new Error("Development explanation reservation expired.");
      return usage();
    },
  };
}
