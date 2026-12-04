import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell";

/**
 * Shell for the `/reports` segment.
 *
 * Provides the shared `AppShell` header and navigation for the reports
 * dashboard and door detail routes. It performs no auth checks; each page
 * redirects anonymous visitors to `/login` and enforces `reports:read` itself.
 *
 * **Props:**
 * - `children` — The reports route's content.
 * @returns The app chrome around `children`.
 */
export default function ReportsLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
