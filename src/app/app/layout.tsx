import type { ReactNode } from "react";
import { GuestRunPrompt } from "@/components/auth/GuestRunPrompt";

export default function AppLayout({ children }: { children: ReactNode }) {
  return <>{children}<GuestRunPrompt /></>;
}
