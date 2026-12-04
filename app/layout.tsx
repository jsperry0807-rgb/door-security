import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Document-level metadata shared by every route: the default title and the
 * `%s · Door Security` template used by child pages, plus the site description.
 */
export const metadata: Metadata = {
  title: {
    default: "Door Security — ECTS",
    template: "%s · Door Security",
  },
  description:
    "Record and review door security inspections for the ECTS hallway.",
};

/**
 * Root layout for the whole application.
 *
 * Renders the `<html>`/`<body>` document shell, attaches the Geist Sans and
 * Geist Mono CSS variables, wraps every route in `TooltipProvider` so Radix
 * tooltips work anywhere, and mounts the Sonner `Toaster`. It also renders a
 * "Skip to content" link that jumps to the `#main` landmark each page defines.
 *
 * **Props:**
 * - `children` — The rendered output of the active route segment.
 * @returns The HTML document shell around `children`.
 */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body className="flex min-h-dvh flex-col bg-background font-sans text-foreground antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster />
      </body>
    </html>
  );
}
