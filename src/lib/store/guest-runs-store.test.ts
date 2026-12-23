import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGuestRunsStore } from "./guest-runs-store";

let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  } });
  useGuestRunsStore.setState({ isGuest: null, count: 0, dismissed: false, _pendingRuns: 0 });
});
afterEach(() => vi.unstubAllGlobals());

describe("guest run suggestion", () => {
  it("counts guest runs across mounts and reaches the threshold on the third trigger", () => {
    const store = useGuestRunsStore.getState();
    store.setGuest(true);
    store.recordRun();
    store.recordRun();
    expect(useGuestRunsStore.getState().count).toBe(2);
    store.setGuest(null);
    store.setGuest(true);
    store.recordRun();
    expect(storage.get("runx_guest_runs")).toBe("3");
    expect(useGuestRunsStore.getState()).toMatchObject({ count: 3, dismissed: false });
    expect([...storage.keys()]).toEqual(["runx_guest_runs"]);
  });
  it("never writes counts for authenticated runs, including runs during initial auth loading", () => {
    const store = useGuestRunsStore.getState();
    store.recordRun();
    store.setGuest(false);
    store.recordRun();
    expect(storage.size).toBe(0);
    expect(useGuestRunsStore.getState().count).toBe(0);
  });
  it("counts early runs only after the initial check confirms a guest", () => {
    const store = useGuestRunsStore.getState();
    store.recordRun();
    store.recordRun();
    expect(storage.size).toBe(0);
    store.setGuest(true);
    expect(storage.get("runx_guest_runs")).toBe("2");
    store.setGuest(null);
    store.recordRun();
    store.setGuest(true, true); // A sign-out event must not relabel a previous run.
    expect(storage.get("runx_guest_runs")).toBe("2");
  });
  it("persists Maybe later across reloads while allowing further guest runs", () => {
    storage.set("runx_guest_runs", "3");
    const store = useGuestRunsStore.getState();
    store.setGuest(true);
    store.dismiss();
    expect(storage.get("runx_signin_prompt_dismissed")).toBe("1");
    useGuestRunsStore.setState({ count: 0, dismissed: false, isGuest: null });
    store.setGuest(true);
    store.recordRun();
    expect(useGuestRunsStore.getState()).toMatchObject({ count: 4, dismissed: true });
  });
  it("ignores corrupt counts and reads another tab's increments and dismissal", () => {
    storage.set("runx_guest_runs", "bad");
    const store = useGuestRunsStore.getState();
    store.setGuest(true);
    store.recordRun();
    expect(storage.get("runx_guest_runs")).toBe("1");
    storage.set("runx_guest_runs", "5");
    storage.set("runx_signin_prompt_dismissed", "1");
    store.setGuest(true);
    expect(useGuestRunsStore.getState()).toMatchObject({ count: 5, dismissed: true });
  });
  it.each(["read", "write"])("continues in memory when storage %s throws", (operation) => {
    vi.stubGlobal("window", { localStorage: {
      getItem: () => { if (operation === "read") throw new Error("Storage blocked"); return null; },
      setItem: () => { throw new Error("Storage full"); },
    } });
    const store = useGuestRunsStore.getState();
    store.setGuest(true);
    expect(() => { store.recordRun(); store.recordRun(); store.recordRun(); store.dismiss(); }).not.toThrow();
    expect(useGuestRunsStore.getState()).toMatchObject({ count: 3, dismissed: true });
  });
});
