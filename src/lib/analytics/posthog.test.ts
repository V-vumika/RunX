import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureResult, PostHogConfig } from "posthog-js/dist/module.slim";

const sdk = vi.hoisted(() => ({ init: vi.fn(), capture: vi.fn() }));
vi.mock("posthog-js/dist/module.slim", () => ({ default: sdk }));

const id = "01900000-0000-7000-8000-000000000001";
const secret = "PRIVATE_CODE: print('secret')";
const sharedUrl = `https://runx.example/app?code=${secret}#s=PRIVATE_SHARE_TOKEN`;
const event = (name = "code_executed", properties: Record<string, unknown> = {}): CaptureResult => ({
  uuid: id,
  event: name,
  properties: { distinct_id: id, language: "python", status: "success", ...properties },
});

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal("window", { location: { href: sharedUrl } });
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://us.i.posthog.com");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("analytics privacy boundary", () => {
  it("removes code, input, output, errors, URLs, nested properties and person updates", async () => {
    const { sanitizeAnalyticsEvent } = await import("./posthog");
    const raw = event("code_executed", {
      token: secret, code: secret, source: secret, stdin: secret, stdout: secret,
      error: { message: secret, traceback: secret },
      $current_url: sharedUrl, $referrer: sharedUrl, $initial_referrer: sharedUrl,
      $set: { source: secret }, $set_once: { $initial_current_url: sharedUrl },
      nested: [{ secret }], $session_id: secret, $device_id: secret,
    });
    raw.$set = { code: secret };
    raw.$set_once = { $initial_current_url: sharedUrl };
    raw.$unset = [secret];
    const sanitized = sanitizeAnalyticsEvent(raw, "phc_test");

    expect(sanitized).toEqual({
      uuid: id,
      event: "code_executed",
      properties: {
        token: "phc_test", distinct_id: id, $process_person_profile: false,
        language: "python", status: "success",
      },
    });
    expect(JSON.stringify(sanitized)).not.toContain("PRIVATE_");
    expect(JSON.stringify(sanitized)).not.toContain("#s=");
  });

  it("rejects automatic events and arbitrary metadata values rather than sanitizing strings", async () => {
    const { sanitizeAnalyticsEvent } = await import("./posthog");
    for (const name of ["$pageview", "$autocapture", "$exception", "$snapshot", "$identify", secret]) {
      expect(sanitizeAnalyticsEvent(event(name), "phc_test")).toBeNull();
    }
    for (const properties of [{ language: secret }, { status: secret }, { distinct_id: sharedUrl }]) {
      expect(sanitizeAnalyticsEvent(event("code_executed", properties), "phc_test")).toBeNull();
    }
    expect(sanitizeAnalyticsEvent(event("visualizer_opened", { visualizer: secret }), "phc_test")).toBeNull();
    expect(sanitizeAnalyticsEvent({ ...event(), uuid: secret }, "phc_test")).toBeNull();
  });

  it("allows only fixed visualizer metadata and fails closed if property access throws", async () => {
    const { sanitizeAnalyticsEvent } = await import("./posthog");
    expect(sanitizeAnalyticsEvent(event("visualizer_opened", {
      language: "javascript", visualizer: "array", name: secret,
    }), "phc_test")?.properties).toEqual({
      token: "phc_test", distinct_id: id, $process_person_profile: false,
      language: "javascript", visualizer: "array",
    });
    const raw = event();
    Object.defineProperty(raw.properties, "language", { get() { throw new Error(secret); } });
    expect(sanitizeAnalyticsEvent(raw, "phc_test")).toBeNull();
  });
});

describe("client initialization and explicit events", () => {
  it("initializes once, disables all automatic collection and installs the final send filter", async () => {
    const { initializeAnalytics } = await import("./posthog");
    await Promise.all([initializeAnalytics(), initializeAnalytics()]);
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.init).toHaveBeenCalledWith("phc_test", expect.objectContaining({
      api_host: "https://us.i.posthog.com", autocapture: false,
      capture_pageview: false, capture_pageleave: false, capture_exceptions: false,
      capture_performance: false, capture_heatmaps: false,
      disable_session_recording: true, disable_external_dependency_loading: true,
      advanced_disable_flags: true, disable_capture_url_hashes: true,
      save_referrer: false, save_campaign_params: false,
      disable_persistence: true, persistence: "memory", person_profiles: "never",
    }));
    const config = sdk.init.mock.calls[0][1] as PostHogConfig;
    const beforeSend = config.before_send as (value: CaptureResult) => CaptureResult | null;
    expect(beforeSend(event("code_executed", { $current_url: sharedUrl }))?.properties.$current_url).toBeUndefined();
    expect(beforeSend(event("$pageview"))).toBeNull();
  });

  it.each(["NEXT_PUBLIC_POSTHOG_KEY", "NEXT_PUBLIC_POSTHOG_HOST"])("does nothing without %s", async (name) => {
    vi.stubEnv(name, "");
    const { initializeAnalytics, trackCodeExecuted } = await import("./posthog");
    await initializeAnalytics();
    trackCodeExecuted("python", "success");
    await Promise.resolve();
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it("does nothing on the server or in development", async () => {
    const { initializeAnalytics } = await import("./posthog");
    vi.stubEnv("NODE_ENV", "development");
    await initializeAnalytics();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("window", undefined);
    await initializeAnalytics();
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it("captures each execution and deduplicates visualizers across stepping and remounts", async () => {
    const { initializeAnalytics, trackCodeExecuted, trackVisualizerOpened } = await import("./posthog");
    await initializeAnalytics();
    const firstRun: object = [];
    trackCodeExecuted("python", "success");
    trackCodeExecuted("javascript", "error");
    trackVisualizerOpened(firstRun, "python", "array");
    trackVisualizerOpened(firstRun, "python", "array");
    trackVisualizerOpened(firstRun, "python", "hashmap");
    trackVisualizerOpened([], "python", "array");
    await Promise.resolve();
    expect(sdk.capture.mock.calls).toEqual([
      ["code_executed", { language: "python", status: "success" }],
      ["code_executed", { language: "javascript", status: "error" }],
      ["visualizer_opened", { language: "python", visualizer: "array" }],
      ["visualizer_opened", { language: "python", visualizer: "hashmap" }],
      ["visualizer_opened", { language: "python", visualizer: "array" }],
    ]);
  });

  it("keeps SDK initialization failures out of the app", async () => {
    sdk.init.mockImplementationOnce(() => { throw new Error(secret); });
    const { initializeAnalytics, trackCodeExecuted } = await import("./posthog");
    await expect(initializeAnalytics()).resolves.toBeUndefined();
    expect(() => trackCodeExecuted("python", "success")).not.toThrow();
    await Promise.resolve();
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it("ignores capture failures without sending their messages", async () => {
    sdk.capture.mockImplementationOnce(() => { throw new Error(secret); });
    const { initializeAnalytics, trackCodeExecuted } = await import("./posthog");
    await initializeAnalytics();
    trackCodeExecuted("python", "success");
    await Promise.resolve();
    expect(sdk.capture.mock.calls).toEqual([["code_executed", { language: "python", status: "success" }]]);
  });
});
