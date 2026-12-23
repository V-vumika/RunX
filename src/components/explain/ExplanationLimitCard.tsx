"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import type { ExplanationUsage } from "@/lib/ai/usage-contract";

export function ExplanationLimitCard({ usage, isRunning }: { usage: ExplanationUsage; isRunning: boolean }) {
  const { signIn, loading, busy, configured, error } = useAuth();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    if (upgradeOpen) dialog.current?.showModal();
    else dialog.current?.close();
  }, [upgradeOpen]);
  const reset = new Date(usage.resetsAt);
  const resetLabel = reset.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

  return (
    <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4" role="status">
      <h3 className="font-semibold">Daily explanation limit reached</h3>
      <p className="text-sm text-muted-foreground">You have used your {usage.limit} free explanations for today. Resets <time dateTime={usage.resetsAt}>{resetLabel}</time> (midnight UTC).</p>
      {usage.tier === "guest" && <p className="text-sm text-muted-foreground">Sign in for 10 free explanations per day.</p>}
      <div className="flex flex-wrap gap-2">
        {usage.tier === "guest" && <Button size="sm" onClick={() => void signIn()} disabled={loading || busy || !configured || isRunning}>{busy ? "Signing in..." : "Sign in with Google"}</Button>}
        <Button size="sm" variant="outline" onClick={() => setUpgradeOpen(true)}>Upgrade / Pay</Button>
      </div>
      {usage.tier === "guest" && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">You can keep running and visualizing code for free.</p>
      <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={() => setUpgradeOpen(false)} onClose={() => setUpgradeOpen(false)} className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-background p-5 text-foreground shadow-xl backdrop:bg-black/60">
        <div className="space-y-4">
          <h2 id={titleId} className="text-lg font-semibold">RunX upgrades are coming soon</h2>
          <p id={descriptionId} className="text-sm text-muted-foreground">This is a preview of the upgrade screen. Pricing and checkout are not enabled, and no payment will be taken. Your free explanations reset daily.</p>
          <Button size="sm" onClick={() => setUpgradeOpen(false)}>Close</Button>
        </div>
      </dialog>
    </div>
  );
}
