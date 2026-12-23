"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { BookMarked, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "./AuthProvider";
import { useExecutionStore } from "@/lib/store/execution-store";

export function RunAccountControls({ allowSave = true }: { allowSave?: boolean }) {
  const { user } = useAuth();
  return <AccountControls key={user?.id ?? "signed-out"} allowSave={allowSave} />;
}

function AccountControls({ allowSave }: { allowSave: boolean }) {
  const { user, loading, busy, configured, error, signIn, signOut } = useAuth();
  const isRunning = useExecutionStore((s) => s.isRunning);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [title, setTitle] = useState("");
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(true);
  const pending = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || pending.current || useExecutionStore.getState().isRunning) return;
    pending.current = true;
    setSaving(true);
    setMessage("");
    try {
      const { code, language, stdin, inputs } = useExecutionStore.getState();
      const response = await fetch("/api/saved-runs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, code, language, stdin, inputs }),
      });
      if (!response.ok) throw new Error("Save failed");
      if (active.current) { setMessage("Run saved."); setOpen(false); setTitle(""); }
    } catch {
      if (active.current) setMessage("Could not save. Check sign-in, title and size limits, then retry.");
    } finally {
      pending.current = false;
      if (active.current) setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {allowSave && (
        <Button size="sm" variant="outline" disabled={!configured || loading || busy || isRunning || saving} onClick={() => {
          if (!user) { void signIn(); return; }
          setMessage(""); setOpen(true);
        }} title={user ? "Save code and inputs to your account" : "Sign in to save runs"}>
          <Save className="size-3.5" /> Save Run
        </Button>
      )}
      <Button asChild size="sm" variant="ghost"><Link href="/app/saved"><BookMarked className="size-3.5" /> Saved Runs</Link></Button>
      {user ? (
        <Button size="sm" variant="outline" disabled={busy || loading} onClick={() => void signOut()}>Sign out</Button>
      ) : (
        <Button size="sm" variant="outline" disabled={!configured || loading || busy || isRunning} onClick={() => void signIn()}>
          {loading ? "Checking sign-in…" : busy ? "Signing in…" : "Sign in with Google"}
        </Button>
      )}
      {!configured && <span className="text-xs text-muted-foreground">Account saving is not configured.</span>}
      {(error || (!open && message)) && <span className="basis-full text-xs text-muted-foreground" role="status">{error || message}</span>}
      <dialog ref={dialog} onCancel={() => setOpen(false)} onClose={() => setOpen(false)} aria-labelledby="save-run-heading" className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-border bg-background p-6 text-foreground shadow-xl backdrop:bg-black/70">
        <form onSubmit={save} className="space-y-4">
          <h2 id="save-run-heading" className="text-lg font-semibold">Save Run</h2>
          <p className="text-sm text-muted-foreground">Save your current code, language, stdin and function inputs privately to your account. Open it later and press Run to rebuild the trace.</p>
          <label className="block text-sm">Title
            <input autoFocus required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-2 w-full rounded-md border bg-background px-3 py-2" placeholder="e.g. Two Sum practice" />
          </label>
          <p className="text-xs text-muted-foreground">Code: 100 KB · stdin: 16 KB · function inputs: 32 KB</p>
          <p className="text-sm text-muted-foreground" role="status">{message}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving || !user || isRunning || !title.trim()}>{saving ? "Saving…" : "Save Run"}</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
