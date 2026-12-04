"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  DoorOpen,
  ScanLine,
  Settings2,
  type LucideIcon,
} from "lucide-react";

import { QuickScanButton } from "@/components/quick-scan";
import { cn } from "@/lib/utils";

/**
 * One entry in the primary navigation.
 *
 * `requires` is a list of permission keys; the item is shown when the user holds
 * at least one of them (OR semantics). Omit `requires` for an always-visible
 * link.
 */
type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  requires?: string[];
};

/**
 * Static source of truth for the primary nav, in display order.
 *
 * Hrefs are top-level routes so `isActive` can prefix-match their subpages.
 */
const NAV: NavItem[] = [
  {
    href: "/inspect",
    label: "Inspect",
    icon: ScanLine,
    requires: ["inspections:create"],
  },
  {
    href: "/reports",
    label: "Reports",
    icon: BarChart3,
    requires: ["reports:read"],
  },
  {
    href: "/admin/doors",
    label: "Doors",
    icon: DoorOpen,
    requires: ["doors:manage"],
  },
  {
    href: "/admin/users",
    label: "Users",
    icon: Settings2,
    requires: ["users:manage"],
  },
];

/**
 * Filters `NAV` down to the items a user is allowed to see.
 *
 * This is a presentation filter only — server routes and actions still enforce
 * permissions with `requirePermission()`. Hiding a link here is not access
 * control.
 *
 * @param permissions Permission keys granted to the current user.
 * @returns Nav entries whose requirement matches at least one permission.
 */
export function visibleNavItems(permissions: string[]): NavItem[] {
  return NAV.filter(
    (item) => !item.requires || item.requires.some((key) => permissions.includes(key)),
  );
}

/**
 * Reports whether a nav href is the current location.
 *
 * Matches the exact path or any descendant path, so `/reports/doors/1` keeps
 * the `/reports` tab highlighted.
 *
 * @param pathname Current pathname from `usePathname()`.
 * @param href Nav item href to test.
 * @returns `true` when the item should be marked active.
 */
function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Permission-aware primary navigation, rendered in two shapes.
 *
 * The default `"desktop"` variant is an inline row in the header; `"mobile"` is
 * a fixed bottom tab bar (hidden from `sm` up) that returns `null` when the user
 * has no visible items. Both variants use the same links and mark the active
 * route with `aria-current="page"`, and their icons are decorative
 * (`aria-hidden`) since each link carries a text label.
 *
 * The mobile bar also carries a raised `QuickScanButton` in the middle when the
 * user may create inspections — the same permission that gates `/inspect`. It
 * opens the camera QR reader, which is the fastest path from label to form.
 *
 * **Props:**
 * - `permissions` — Permission keys used to filter visible links.
 * - `variant` — Layout to render; defaults to `"desktop"`.
 */
export function AppNav({
  permissions,
  variant = "desktop",
}: {
  permissions: string[];
  variant?: "desktop" | "mobile";
}) {
  const pathname = usePathname() ?? "/";
  const items = visibleNavItems(permissions);

  if (variant === "mobile") {
    if (items.length === 0) return null;

    const canQuickScan = permissions.includes("inspections:create");

    const tabs = items.map((item) => {
      const active = isActive(pathname, item.href);
      return (
        <li key={item.href} className="flex-1">
          <Link
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors",
              active
                ? "text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <item.icon className="size-5" aria-hidden />
            {item.label}
          </Link>
        </li>
      );
    });

    // Keep the raised scan action centred among the links.
    if (canQuickScan) {
      tabs.splice(
        Math.ceil(tabs.length / 2),
        0,
        <li key="quick-scan" className="relative flex-1">
          <QuickScanButton />
        </li>,
      );
    }

    return (
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden print:hidden"
      >
        <ul className="mx-auto flex max-w-md items-stretch">{tabs}</ul>
      </nav>
    );
  }

  return (
    <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors",
              active
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
            )}
          >
            <item.icon className="size-4" aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
