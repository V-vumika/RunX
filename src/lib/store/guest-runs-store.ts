import { create } from "zustand";

const COUNT_KEY = "runx_guest_runs";
const DISMISSED_KEY = "runx_signin_prompt_dismissed";

function readPreferences(count: number, dismissed: boolean) {
  try {
    const storedCount = Number(window.localStorage.getItem(COUNT_KEY));
    return {
      count: Math.max(count, Number.isSafeInteger(storedCount) && storedCount >= 0 ? storedCount : 0),
      dismissed: dismissed || window.localStorage.getItem(DISMISSED_KEY) !== null,
    };
  } catch {
    return { count, dismissed }; // Storage restrictions must never stop a run.
  }
}

function persist(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* Keep working in memory. */ }
}

type GuestRunsState = {
  isGuest: boolean | null; // null while the initial auth check is pending.
  count: number;
  dismissed: boolean;
  _pendingRuns: number;
  setGuest: (isGuest: boolean | null, discardPending?: boolean) => void;
  recordRun: () => void;
  dismiss: () => void;
};

export const useGuestRunsStore = create<GuestRunsState>((set, get) => ({
  isGuest: null, count: 0, dismissed: false, _pendingRuns: 0,
  setGuest: (isGuest, discardPending = false) => {
    if (isGuest !== true) {
      set({ isGuest, ...(isGuest === false || discardPending ? { _pendingRuns: 0 } : {}) });
      return;
    }
    const state = get();
    const preferences = readPreferences(state.count, state.dismissed);
    const pending = discardPending ? 0 : state._pendingRuns;
    const count = Math.min(Number.MAX_SAFE_INTEGER, preferences.count + pending);
    if (pending > 0) persist(COUNT_KEY, String(count));
    set({ isGuest, count, dismissed: preferences.dismissed, _pendingRuns: 0 });
  },
  recordRun: () => {
    if (typeof window === "undefined") return;
    const state = get();
    if (state.isGuest === null) { set({ _pendingRuns: state._pendingRuns + 1 }); return; }
    if (!state.isGuest) return;
    const preferences = readPreferences(state.count, state.dismissed);
    const count = Math.min(Number.MAX_SAFE_INTEGER, preferences.count + 1);
    persist(COUNT_KEY, String(count));
    set({ count, dismissed: preferences.dismissed });
  },
  dismiss: () => {
    if (get().isGuest !== true) return;
    persist(DISMISSED_KEY, "1");
    set({ dismissed: true });
  },
}));
