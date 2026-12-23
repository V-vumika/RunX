"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useExecutionStore } from "@/lib/store/execution-store";
import { buildExplainContext, MAX_EXPLAIN_CODE_CHARS, type ExplainContext } from "@/lib/ai/context";
import { useAuth } from "@/components/auth/AuthProvider";
import { ExplanationLimitCard } from "./ExplanationLimitCard";
import { parseExplanationUsage, type ExplanationUsage } from "@/lib/ai/usage-contract";

type ExplanationState = { input: ExplainContext; scope: string; status: "loading" | "success" | "error"; text?: string; error?: string };

async function copyExplanation(text: string) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return; }
  } catch { /* Fall back for browsers without clipboard permission. */ }
  const previousFocus = document.activeElement as HTMLElement | null;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  try {
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    if (!document.execCommand("copy")) throw new Error("copy");
  } finally {
    textarea.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

export function AIExplanationPanel() {
  const { user, loading: authLoading } = useAuth();
  const scope = user?.id ?? "guest";
  const code = useExecutionStore((state) => state.code);
  const language = useExecutionStore((state) => state.language);
  const result = useExecutionStore((state) => state.result);
  const resultContext = useExecutionStore((state) => state.resultContext);
  const isRunning = useExecutionStore((state) => state.isRunning);
  const tooLarge = code.length > MAX_EXPLAIN_CODE_CHARS;
  const input = useMemo(() => {
    if (isRunning || tooLarge || !code.trim() || (language !== "python" && language !== "javascript")) return null;
    return buildExplainContext(code, language, result, resultContext);
  }, [code, language, result, resultContext, isRunning, tooLarge]);
  const [state, setState] = useState<ExplanationState | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [copy, setCopy] = useState<{ input: ExplainContext; message: string } | null>(null);
  const [quota, setQuota] = useState<{ scope: string; usage: ExplanationUsage } | null>(null);
  const pending = useRef<{ controller: AbortController; input: ExplainContext } | null>(null);
  const current = state?.input === input && state?.scope === scope ? state : null;
  const loading = current?.status === "loading";
  const usage = quota?.scope === scope ? quota.usage : null;
  const limited = usage?.remaining === 0;

  // Cancel on edit/new run/tab unmount. Old responses can never label new code.
  useEffect(() => () => { pending.current?.controller.abort(); pending.current = null; }, [input, scope]);
  useEffect(() => {
    if (!quota) return;
    const timer = setTimeout(() => setQuota((current) => current === quota ? null : current), Math.max(0, Math.min(86_400_000, Date.parse(quota.usage.resetsAt) - Date.now())));
    return () => clearTimeout(timer);
  }, [quota]);

  async function generate() {
    if (!input || authLoading || limited || (pending.current?.input === input && !pending.current.controller.signal.aborted)) return;
    pending.current?.controller.abort();
    const controller = new AbortController();
    pending.current = { controller, input };
    setState({ input, scope, status: "loading" });
    setCopy(null);
    setCollapsed(false);
    const timeout = setTimeout(() => controller.abort("timeout"), 35_000);
    try {
      const response = await fetch("/api/explain", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input), signal: controller.signal, cache: "no-store",
      });
      const body = await response.json();
      if (pending.current?.controller !== controller) return;
      if (controller.signal.aborted) throw new Error("cancelled");
      const nextUsage = parseExplanationUsage(body?.usage);
      if (nextUsage) setQuota({ scope, usage: nextUsage });
      if (response.status === 429 && body?.code === "daily_limit" && nextUsage?.remaining === 0) {
        setState(null);
        return;
      }
      if (!response.ok) {
        setState({ input, scope, status: "error", error: typeof body?.error === "string" ? body.error.slice(0, 300) : "Could not generate an explanation. Please retry." });
      } else if (typeof body?.text !== "string" || !body.text.trim() || body.text.length > 16_000) {
        setState({ input, scope, status: "error", error: "AI returned an empty or incomplete explanation. Please retry." });
      } else {
        setState({ input, scope, status: "success", text: body.text.trim() });
      }
    } catch {
      if (pending.current?.controller !== controller) return;
      if (controller.signal.aborted && controller.signal.reason !== "timeout") return;
      setState({ input, scope, status: "error", error: controller.signal.reason === "timeout" ? "AI Explanation timed out. Please retry." : "Could not generate an explanation. Check your connection and retry." });
    } finally {
      clearTimeout(timeout);
      if (pending.current?.controller === controller) pending.current = null;
    }
  }

  async function handleCopy() {
    if (!input || !current?.text) return;
    try {
      await copyExplanation(current.text);
      setCopy({ input, message: "Explanation copied." });
    } catch {
      setCopy({ input, message: "Could not copy. Select the explanation text and copy it manually." });
    }
  }

  return (
    <ScrollArea className="h-full">
      <section className="space-y-4 p-4" aria-label="AI Explanation">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">AI Explanation</h2>
          <Button size="sm" disabled={!input || loading || authLoading || limited} onClick={() => void generate()}>{loading ? "Generating…" : current?.text ? "Regenerate" : "Generate explanation"}</Button>
        </div>
        <p className="text-xs text-muted-foreground">Generate sends the current code and a bounded summary of its matching run to Google Gemini. AI can be wrong; verify it against the trace.</p>
        {limited && usage && <ExplanationLimitCard key={scope} usage={usage} isRunning={isRunning} />}
        {isRunning ? <p role="status" className="text-sm text-muted-foreground">Wait for the current run to finish.</p>
          : tooLarge ? <p role="status" className="text-sm text-muted-foreground">Use up to 24,000 characters of code for AI Explanation.</p>
          : !code.trim() ? <p className="text-sm text-muted-foreground">Add code in the editor to get an explanation.</p>
          : !input ? <p className="text-sm text-muted-foreground">AI Explanation supports Python and JavaScript.</p>
          : !input.latestRun ? <p className="text-sm text-muted-foreground">No matching run output yet. Generate can explain the code alone; run it first to include its output.</p>
          : <p className="text-sm text-muted-foreground">Includes the latest completed run. {input.latestRun.outputClipped ? "Long output is shortened." : ""} {input.latestRun.truncated ? "The trace was truncated." : ""}</p>}
        {!current && input && <p className="text-sm text-muted-foreground">Click Generate for a short summary, important line highlights and potential edge cases.</p>}
        {loading && <p role="status" className="text-sm">Generating your explanation…</p>}
        {current?.error && <p role="alert" className="text-sm text-destructive">{current.error}</p>}
        {current?.text && (
          <div className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" aria-expanded={!collapsed} aria-controls="ai-explanation-text" onClick={() => setCollapsed((value) => !value)}>{collapsed ? "Expand explanation" : "Collapse explanation"}</Button>
              <Button size="sm" variant="outline" onClick={() => void handleCopy()}>Copy explanation</Button>
            </div>
            <div id="ai-explanation-text" hidden={collapsed} className="whitespace-pre-wrap break-words text-sm leading-relaxed [overflow-wrap:anywhere]">{current.text}</div>
          </div>
        )}
        {copy?.input === input && <p role="status" className="text-xs text-muted-foreground">{copy?.message}</p>}
      </section>
    </ScrollArea>
  );
}
