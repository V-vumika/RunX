"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { rememberOAuthDraft, takeOAuthDraft } from "@/lib/supabase/oauth-draft";
import { useExecutionStore } from "@/lib/store/execution-store";
import { useGuestRunsStore } from "@/lib/store/guest-runs-store";

type AuthState = {
  user: User | null;
  loading: boolean;
  busy: boolean;
  configured: boolean;
  error: string;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(getSupabaseConfig()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const configured = Boolean(getSupabaseConfig());
  const actionPending = useRef(false);
  const oauthFailure = useRef(false);

  useEffect(() => {
    useGuestRunsStore.getState().setGuest(null);
    const params = new URLSearchParams(window.location.search);
    if (params.get("auth_error") === "oauth_failed") {
      oauthFailure.current = true;
      params.delete("auth_error");
      const query = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    }
    const draft = takeOAuthDraft();
    if (draft) useExecutionStore.getState().restoreRun(draft);
    const supabase = createClient();
    let active = true;
    let authChanged = false;
    const subscription = supabase?.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "INITIAL_SESSION") return;
      authChanged = true;
      useGuestRunsStore.getState().setGuest(!session?.user, true);
      // UI state only: every saved-runs API request verifies with getUser again.
      setUser(session?.user ?? null);
      setLoading(false);
    }).data.subscription;
    const initialUser = supabase ? supabase.auth.getUser() : Promise.resolve({ data: { user: null }, error: null });
    void initialUser.then(({ data, error }) => {
      if (active && oauthFailure.current) setError("Google sign-in did not finish. Please try again.");
      if (active && !authChanged) {
        useGuestRunsStore.getState().setGuest(error && error.name !== "AuthSessionMissingError" ? null : !data.user);
        setUser(error ? null : data.user);
        setLoading(false);
      }
    }).catch(() => {
      if (active && !authChanged) {
        useGuestRunsStore.getState().setGuest(null);
        setUser(null); setLoading(false); setError("Could not check sign-in. Please retry.");
      }
    });
    return () => { active = false; subscription?.unsubscribe(); useGuestRunsStore.getState().setGuest(null); };
  }, []);

  async function signIn() {
    const supabase = createClient();
    if (!supabase || actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setError("");
    try {
      const { code, language, stdin, inputs } = useExecutionStore.getState();
      if (language === "python" || language === "javascript") rememberOAuthDraft({ code, language, stdin, inputs });
      // No query/hash from the current page (especially #s=...) is sent to OAuth.
      const callback = new URL("/auth/callback", window.location.origin);
      const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback.toString() } });
      if (error) throw error;
    } catch {
      takeOAuthDraft(); // Do not restore a stale draft after a failed sign-in attempt.
      setError("Could not start Google sign-in. Check your connection and try again.");
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  }

  async function signOut() {
    const supabase = createClient();
    if (!supabase || actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      setUser(null);
    } catch {
      setError("Could not sign out. Please try again.");
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  }

  return <AuthContext.Provider value={{ user, loading, busy, configured, error, signIn, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth requires AuthProvider");
  return auth;
}
