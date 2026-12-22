"use client";

import { useEffect, type ReactNode } from "react";
import { initializeAnalytics } from "@/lib/analytics/posthog";

/** Explicit analytics only. Children render immediately even without configuration. */
export function PostHogProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    void initializeAnalytics();
  }, []);

  return children;
}
