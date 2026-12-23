"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { RunAccountControls } from "@/components/auth/RunAccountControls";
import { Button } from "@/components/ui/button";
import { useExecutionStore } from "@/lib/store/execution-store";
import type { SavedRunSummary } from "@/lib/supabase/database.types";
import { parseRunDraft } from "@/lib/supabase/saved-runs";

export function SavedRuns() {
  const { user, loading, configured } = useAuth();
  return (
    <main className="mx-auto min-h-screen max-w-3xl space-y-6 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link href="/app" className="text-sm text-muted-foreground hover:text-foreground">← Back to workspace</Link>
        <RunAccountControls allowSave={false} />
      </header>
      <h1 className="text-2xl font-semibold">Saved Runs</h1>
      <p className="text-sm text-muted-foreground">Your latest 50 saved runs. Opening restores code and inputs; press Run to execute. Only you can access them.</p>
      {loading ? <p role="status">Checking sign-in…</p> : !configured ? <p>Account saving is not configured yet.</p> : !user ? <p>Sign in with Google to view your saved runs.</p> : (
        // Account changes discard the old private list and cancel its requests.
        <UserSavedRuns key={user.id} />
      )}
    </main>
  );
}

function UserSavedRuns() {
  const [runs, setRuns] = useState<SavedRunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const activeRequest = useRef<AbortController | null>(null);
  const router = useRouter();
  const isRunning = useExecutionStore((s) => s.isRunning);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/saved-runs", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("List failed");
        const data = await response.json();
        if (!controller.signal.aborted) setRuns(data.runs);
      }).catch(() => {
        if (!controller.signal.aborted) setError("Could not load saved runs. Check your sign-in and try again.");
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); activeRequest.current?.abort(); activeRequest.current = null; };
  }, [retry]);

  async function openRun(id: string) {
    if (activeRequest.current || isRunning) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setOpening(id);
    setError("");
    try {
      const response = await fetch(`/api/saved-runs?id=${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Load failed");
      const data = await response.json();
      const draft = parseRunDraft(data.run);
      if (!draft) throw new Error("Invalid saved run");
      if (controller.signal.aborted) return;
      useExecutionStore.getState().restoreRun(draft);
      router.push("/app");
    } catch {
      if (!controller.signal.aborted) setError("Could not open this run. Please try again.");
    } finally {
      if (!controller.signal.aborted) { setOpening(null); activeRequest.current = null; }
    }
  }

  return (
    <>
      {loading && <p role="status">Loading saved runs…</p>}
      {!loading && !error && runs.length === 0 && <p>No saved runs yet. Use Save Run in the workspace or interview mode.</p>}
      {error && <div role="alert" className="space-y-2"><p>{error}</p><Button variant="outline" size="sm" onClick={() => { setError(""); setLoading(true); setRetry((value) => value + 1); }}>Retry</Button></div>}
      <ul className="space-y-3">
        {runs.map((run) => (
          <li key={run.id} className="flex items-center justify-between gap-4 rounded-xl border p-4">
            <div className="min-w-0"><h2 className="truncate font-medium">{run.title}</h2><p className="text-xs text-muted-foreground">{run.language} · {new Date(run.created_at).toLocaleString()}</p></div>
            <Button variant="outline" size="sm" disabled={Boolean(opening) || isRunning} onClick={() => void openRun(run.id)}>{opening === run.id ? "Opening…" : "Open"}</Button>
          </li>
        ))}
      </ul>
    </>
  );
}
