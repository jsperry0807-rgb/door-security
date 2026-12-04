import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * Brand mark: a door with a status dot, drawn in SVG so it stays crisp at any
 * size and inherits the theme.
 *
 * The wrapper is `aria-hidden` because it is always paired with visible
 * "Door Security" text; callers pass sizing and colour via `className`.
 *
 * **Props:**
 * - `className` — Extra classes merged onto the square badge.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-lg bg-primary text-primary-foreground",
        "size-8 shadow-sm",
        className,
      )}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" fill="none" className="size-5">
        <rect
          x="5.5"
          y="3.5"
          width="11"
          height="17"
          rx="1.5"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <circle cx="13.6" cy="12" r="1.1" fill="currentColor" />
        <path
          d="M19 8.5c1.2 1 1.2 6 0 7"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.55"
        />
      </svg>
    </span>
  );
}

/**
 * Home link combining `BrandMark` with the product wordmark.
 *
 * Used in the app header. The link has an explicit `aria-label` so its purpose
 * is clear even though the visible text is a brand name rather than "Home".
 *
 * **Props:**
 * - `className` — Extra classes merged onto the anchor.
 * - `showTagline` — Whether to render the small "ECTS hallway" subtitle.
 */
export function BrandLockup({
  className,
  showTagline = true,
}: {
  className?: string;
  showTagline?: boolean;
}) {
  return (
    <Link
      href="/"
      className={cn("flex items-center gap-2.5 rounded-md", className)}
      aria-label="Door Security home"
    >
      <BrandMark />
      <span className="flex flex-col leading-tight">
        <span className="text-sm font-semibold tracking-tight">
          Door Security
        </span>
        {showTagline ? (
          <span className="text-[11px] text-muted-foreground">ECTS hallway</span>
        ) : null}
      </span>
    </Link>
  );
}
