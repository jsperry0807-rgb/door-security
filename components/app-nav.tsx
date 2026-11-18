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

import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  requires?: string[];
};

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

export function visibleNavItems(permissions: string[]): NavItem[] {
  return NAV.filter(
    (item) => !item.requires || item.requires.some((key) => permissions.includes(key)),
  );
}

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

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
    return (
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden print:hidden"
      >
        <ul className="mx-auto flex max-w-md items-stretch">
          {items.map((item) => {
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
          })}
        </ul>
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
