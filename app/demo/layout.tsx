import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { FlaskConical } from "lucide-react";

import { BrandLockup } from "@/components/brand";
import { Badge } from "@/components/ui/badge";

/** Metadata for the demo area: noindex/nofollow so sample data stays unlisted. */
export const metadata: Metadata = {
  title: "Demo — Door Security",
  description: "A sandbox copy of the door security app with sample data.",
  robots: { index: false, follow: false },
};

/**
 * Demo shell: no account chip, no sign-out, and a banner that never lets anyone
 * forget they are looking at sample data.
 *
 * Wraps `/demo/*` in its own header (brand lockup, "Demo" badge, Overview and
 * "Try an inspection" links), a persistent amber banner with an "Exit demo"
 * link back to `/`, and a footer reminding testers that the data lives in a
 * separate database reset by `pnpm db:demo:setup`. It enforces no auth: the demo
 * is deliberately open and unauthenticated.
 *
 * **Props:**
 * - `children` — The demo route's content.
 * @returns The demo chrome around `children`.
 */
export default function DemoLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="border-b border-amber-300/60 bg-amber-50 text-amber-950 dark:border-amber-400/30 dark:bg-amber-950/40 dark:text-amber-50">
        <div className="app-container flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <FlaskConical className="size-3.5" aria-hidden />
            Demo mode — sample data, separate database. Nothing here affects the
            real records.
          </span>
          <Link href="/" className="underline underline-offset-4">
            Exit demo
          </Link>
        </div>
      </div>

      <header className="border-b border-border/70 bg-background/85 backdrop-blur-md">
        <div className="app-container flex h-14 items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BrandLockup />
            <Badge variant="secondary" className="hidden sm:inline-flex">
              Demo
            </Badge>
          </div>
          <nav aria-label="Demo" className="flex items-center gap-1 text-sm">
            <Link
              href="/demo"
              className="rounded-md px-2.5 py-1.5 font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              Overview
            </Link>
            <Link
              href="/demo/inspect"
              className="rounded-md bg-primary px-2.5 py-1.5 font-medium text-primary-foreground hover:bg-primary/90"
            >
              Try an inspection
            </Link>
          </nav>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="border-t border-border/70 py-4 text-xs text-muted-foreground">
        <div className="app-container flex flex-wrap items-center justify-between gap-2">
          <span>Demo data is discarded-safe: reset it any time with pnpm db:demo:setup.</span>
          <span>ECTS Door Security</span>
        </div>
      </footer>
    </div>
  );
}
