import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

// App pages share the shell (header, nav, badges, status poll).
// /login lives outside this group and stays a bare sign-in portal.
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
