import type { RunDraft } from "./database.types";
import { parseRunDraft } from "./saved-runs";

const STORAGE_KEY = "runx:oauth-draft";

/** Keep editor work in this tab across Google's full-page redirect, never in the URL. */
export function rememberOAuthDraft(draft: RunDraft) {
  window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
}

export function takeOAuthDraft(): RunDraft | null {
  try {
    const saved = window.sessionStorage.getItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
    return saved ? parseRunDraft(JSON.parse(saved)) : null;
  } catch {
    return null;
  }
}
