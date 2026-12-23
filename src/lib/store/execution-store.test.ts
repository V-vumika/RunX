import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunResult } from "@/types/snapshot";

const mocks = vi.hoisted(() => ({ run: vi.fn(), trackCodeExecuted: vi.fn() }));
vi.mock("@/lib/execution/providers", () => ({
  getExecutionClient: () => ({ run: mocks.run }),
}));
vi.mock("@/lib/analytics/posthog", () => ({ trackCodeExecuted: mocks.trackCodeExecuted }));

import { useExecutionStore } from "./execution-store";
import { useGuestRunsStore } from "./guest-runs-store";

beforeEach(() => {
  vi.clearAllMocks();
  useGuestRunsStore.setState({ isGuest: null, count: 0, dismissed: false, _pendingRuns: 0 });
  useExecutionStore.getState().reset();
  useExecutionStore.setState({ language: "python", isRunning: false });
  useExecutionStore.getState().setCode("print('PRIVATE_SOURCE')");
  useExecutionStore.getState().setStdin("PRIVATE_STDIN");
});
afterEach(() => useExecutionStore.getState().pause());

describe("execution analytics", () => {
  it.each([
    [null, false, "success"],
    [{ type: "Error", message: "PRIVATE_ERROR", line: 1, traceback: "PRIVATE_SOURCE" }, false, "error"],
    [null, true, "truncated"],
  ] as const)("sends only language and status after a worker result (%s, %s)", async (error, truncated, status) => {
    mocks.run.mockResolvedValue({
      snapshots: [], stdout: "PRIVATE_STDOUT", error, truncated, durationMs: 1,
    } satisfies RunResult);
    await useExecutionStore.getState().run();
    expect(mocks.trackCodeExecuted.mock.calls).toEqual([["python", status]]);
  });

  it("uses the language at run start even if the store changes while awaiting the worker", async () => {
    let resolve!: (value: RunResult) => void;
    mocks.run.mockReturnValue(new Promise<RunResult>((done) => { resolve = done; }));
    useExecutionStore.setState({ language: "javascript" });
    useExecutionStore.getState().setCode("console.log('PRIVATE_SOURCE')");
    const running = useExecutionStore.getState().run();
    useExecutionStore.setState({ language: "python" });
    resolve({ snapshots: [], stdout: "PRIVATE_STDOUT", error: null, truncated: false, durationMs: 1 });
    await running;
    expect(mocks.trackCodeExecuted.mock.calls).toEqual([["javascript", "success"]]);
    expect(useExecutionStore.getState().resultContext?.language).toBe("javascript");
  });

  it("reports engine failures without forwarding exception text", async () => {
    mocks.run.mockRejectedValue(new Error("PRIVATE_SOURCE in engine failure"));
    await useExecutionStore.getState().run();
    expect(mocks.trackCodeExecuted.mock.calls).toEqual([["python", "engine_error"]]);
  });

  it("does not count preflight validation failures as executed code", async () => {
    useExecutionStore.getState().setCode("def solve(n):\n    return n");
    await useExecutionStore.getState().run();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.trackCodeExecuted).not.toHaveBeenCalled();
  });
});

describe("AI result provenance", () => {
  it("retains the executed editor source even if code changes before the worker finishes", async () => {
    let resolve!: (value: RunResult) => void;
    mocks.run.mockReturnValue(new Promise<RunResult>((done) => { resolve = done; }));
    const code = useExecutionStore.getState().code;
    const running = useExecutionStore.getState().run();
    useExecutionStore.getState().setCode("print('new code')");
    resolve({ snapshots: [], stdout: "old output", error: null, truncated: false, durationMs: 1 });
    await running;
    expect(useExecutionStore.getState().resultContext).toEqual({ code, language: "python" });
    expect(useExecutionStore.getState().code).toBe("print('new code')");
    useExecutionStore.getState().reset();
    expect(useExecutionStore.getState().resultContext).toBeNull();
  });
});

describe("restore saved run", () => {
  it("restores source, language and matching inputs together without running or sending analytics", () => {
    const store = useExecutionStore.getState();
    store.play();
    store.restoreRun({
      code: "function solve(n) { return n; }", language: "javascript", stdin: "saved stdin", inputs: { n: "[2, 4]", stale: "ignored" },
    });
    const restored = useExecutionStore.getState();
    expect(restored.language).toBe("javascript");
    expect(restored.code).toBe("function solve(n) { return n; }");
    expect(restored.stdin).toBe("saved stdin");
    expect(restored.inputs).toEqual({ n: "[2, 4]" });
    expect(restored.snapshots).toEqual([]);
    expect(restored.result).toBeNull();
    expect(restored.isPlaying).toBe(false);
    expect(restored._playTimer).toBeNull();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.trackCodeExecuted).not.toHaveBeenCalled();
  });
  it("does not replace an in-flight execution", () => {
    useExecutionStore.setState({ isRunning: true });
    useExecutionStore.getState().restoreRun({ code: "print('saved')", language: "python", stdin: "", inputs: {} });
    expect(useExecutionStore.getState().code).toBe("print('PRIVATE_SOURCE')");
  });
});

describe("guest run counting", () => {
  it("records one trigger before the worker settles, even if it fails", async () => {
    const record = vi.spyOn(useGuestRunsStore.getState(), "recordRun");
    mocks.run.mockRejectedValueOnce(new Error("Worker failed"));
    await useExecutionStore.getState().run();
    expect(record).toHaveBeenCalledOnce();
    record.mockRestore();
  });
  it("does not count missing inputs or duplicate in-flight triggers", async () => {
    const record = vi.spyOn(useGuestRunsStore.getState(), "recordRun");
    useExecutionStore.getState().setCode("def solve(n):\n    return n");
    await useExecutionStore.getState().run();
    useExecutionStore.setState({ isRunning: true });
    await useExecutionStore.getState().run();
    expect(record).not.toHaveBeenCalled();
    record.mockRestore();
  });
});
