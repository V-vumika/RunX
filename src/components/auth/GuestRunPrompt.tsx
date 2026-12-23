"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { useExecutionStore } from "@/lib/store/execution-store";
import { useGuestRunsStore } from "@/lib/store/guest-runs-store";
import { useAuth } from "./AuthProvider";

export function GuestRunPrompt() {
  const { user, loading, busy, configured, signIn } = useAuth();
  const isRunning = useExecutionStore((state) => state.isRunning);
  const show = useGuestRunsStore((state) => state.isGuest === true && state.count >= 3 && !state.dismissed);
  const dismiss = useGuestRunsStore((state) => state.dismiss);

  useEffect(() => {
    const sync = () => {
      const state = useGuestRunsStore.getState();
      if (state.isGuest === true) state.setGuest(true);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  if (!show || user || loading || !configured) return null;
  return (
    <aside aria-label="Sign-in suggestion" className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-xl border border-border bg-background p-4 shadow-xl sm:left-auto sm:mx-0">
      <p role="status" className="mb-3 text-sm">Enjoying RunX? Sign in to save your runs. You can keep running code as a guest.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || isRunning} onClick={() => void signIn()}>Sign in with Google</Button>
        <Button size="sm" variant="ghost" onClick={dismiss}>Maybe later</Button>
      </div>
    </aside>
  );
}
