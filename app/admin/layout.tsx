import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell";

/**
 * Shell for the `/admin` segment.
 *
 * Wraps every administration route in the shared `AppShell` header and nav. It
 * enforces no permission gate of its own — each admin page redirects anonymous
 * visitors to `/login` and checks the capability it needs (`users:manage` or
 * `doors:manage`) before rendering data.
 *
 * **Props:**
 * - `children` — The admin route's content.
 * @returns The app chrome around `children`.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
