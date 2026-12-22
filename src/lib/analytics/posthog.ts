import type { CaptureResult, PostHog, PostHogConfig } from "posthog-js/dist/module.slim";
import type { Language } from "@/lib/execution/entry";

const LANGUAGES: ReadonlySet<string> = new Set(["python", "javascript", "java", "cpp"]);
const STATUSES = ["success", "error", "truncated", "engine_error"] as const;
export type ExecutionStatus = (typeof STATUSES)[number];

const VISUALIZERS = [
  "sort", "binary-search", "linear-search", "recursion", "bfs", "dfs", "dijkstra",
  "tree", "linked-list", "trie", "backtracking", "nested-loop", "iterative", "script",
  "array", "string", "set", "stack", "queue", "matrix", "grid", "hashmap", "counter",
  "heap", "union-find", "intervals", "binary", "fenwick", "segment-tree", "generic",
] as const;
export type VisualizerKind = (typeof VISUALIZERS)[number];

// Rebuild metadata rather than filtering known secrets: new properties must opt in.
function eventProperties(event: string, properties: Record<string, unknown>) {
  const language = properties.language;
  if (typeof language !== "string" || !LANGUAGES.has(language)) return null;
  if (event === "code_executed" && STATUSES.some((status) => status === properties.status)) {
    return { language, status: properties.status as ExecutionStatus };
  }
  if (event === "visualizer_opened" && VISUALIZERS.some((kind) => kind === properties.visualizer)) {
    return { language, visualizer: properties.visualizer as VisualizerKind };
  }
  return null;
}

const UUID = /^(?:\$device:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Final boundary, after the SDK adds URL/referrer/person properties. Fail closed. */
export function sanitizeAnalyticsEvent(event: CaptureResult, key: string): CaptureResult | null {
  try {
    const metadata = eventProperties(event.event, event.properties);
    const distinctId: unknown = event.properties.distinct_id;
    if (!metadata || typeof distinctId !== "string" || !UUID.test(distinctId)) return null;
    if (!UUID.test(event.uuid)) return null;

    // No object spreads from the incoming envelope: $set/$set_once can contain URLs too.
    return {
      uuid: event.uuid,
      event: event.event,
      properties: { token: key, distinct_id: distinctId, $process_person_profile: false, ...metadata },
    };
  } catch {
    return null;
  }
}

export function analyticsConfig(key: string, host: string): Partial<PostHogConfig> {
  return {
    api_host: host,
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_exceptions: false,
    capture_performance: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    rageclick: false,
    disable_session_recording: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    disable_surveys: true,
    disable_web_experiments: true,
    save_referrer: false,
    save_campaign_params: false,
    disable_capture_url_hashes: true,
    disable_persistence: true,
    persistence: "memory",
    person_profiles: "never",
    before_send: (event) => sanitizeAnalyticsEvent(event, key),
  };
}

let initialization: Promise<PostHog | undefined> | undefined;

/** Browser-only, optional, and initialized once even under React Strict Mode. */
export function initializeAnalytics(): Promise<PostHog | undefined> {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim();
  if (typeof window === "undefined" || process.env.NODE_ENV !== "production" || !key || !host) {
    return Promise.resolve(undefined);
  }
  initialization ??= import("posthog-js/dist/module.slim")
    .then(({ default: posthog }) => {
      posthog.init(key, analyticsConfig(key, host));
      return posthog;
    })
    .catch(() => undefined);
  return initialization;
}

function capture(event: string, properties: Record<string, unknown>) {
  const safeProperties = eventProperties(event, properties);
  if (!safeProperties) return;
  // SDK loading/network failures must never affect code execution or playback.
  void initializeAnalytics().then((posthog) => {
    try {
      posthog?.capture(event, safeProperties);
    } catch {
      // Analytics is best-effort; never forward the exception or its message.
    }
  });
}

export function trackCodeExecuted(language: Language, status: ExecutionStatus) {
  capture("code_executed", { language, status });
}

const openedVisualizers = new WeakMap<object, Set<string>>();

/** One event per visualizer kind per run, including across tab remounts. */
export function trackVisualizerOpened(run: object, language: Language, visualizer: VisualizerKind) {
  const seen = openedVisualizers.get(run) ?? new Set<string>();
  const key = `${language}:${visualizer}`;
  if (seen.has(key)) return;
  seen.add(key);
  openedVisualizers.set(run, seen);
  capture("visualizer_opened", { language, visualizer });
}
