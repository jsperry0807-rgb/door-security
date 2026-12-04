import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell";

/**
 * Shell for the `/inspect` segment.
 *
 * Wraps the inspection flow in the shared `AppShell` (header, account chip, and
 * navigation). It enforces no auth itself; the redirect to `/login` and the
 * `inspections:create` permission gate live in `app/inspect/page.tsx`.
 *
 * **Props:**
 * - `children` — The inspection route's content.
 * @returns The app chrome around `children`.
 */
export default function InspectLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
