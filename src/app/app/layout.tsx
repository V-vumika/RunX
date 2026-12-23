import type { ReactNode } from "react";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { GuestRunPrompt } from "@/components/auth/GuestRunPrompt";

export default function AppLayout({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}<GuestRunPrompt /></AuthProvider>;
}
