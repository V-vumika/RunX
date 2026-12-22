"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { Language } from "@/lib/execution/entry";
import { trackVisualizerOpened, type VisualizerKind } from "@/lib/analytics/posthog";
import type { Snapshot } from "@/types/snapshot";

export function TrackedVisualizer({
  children, snapshots, step, language, visualizer,
}: {
  children: ReactNode;
  snapshots: Snapshot[];
  step: number;
  language: Language;
  visualizer: VisualizerKind;
}) {
  const root = useRef<HTMLDivElement>(null);
  const tracked = useRef<{ run: Snapshot[]; kind: VisualizerKind; language: Language } | null>(null);

  useEffect(() => {
    const element = root.current?.firstElementChild;
    if (!element || snapshots.length === 0) return; // Some views return null until data exists.
    if (tracked.current?.run === snapshots && tracked.current.kind === visualizer && tracked.current.language === language) return;

    const opened = () => {
      tracked.current = { run: snapshots, kind: visualizer, language };
      trackVisualizerOpened(snapshots, language, visualizer);
    };
    // Observe the actual card: the wrapper uses display:contents to preserve layout.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        opened();
        observer.disconnect();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [snapshots, step, language, visualizer]);

  return <div ref={root} className="contents">{children}</div>;
}
