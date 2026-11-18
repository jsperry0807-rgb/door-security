import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { LogOut, ShieldCheck } from "lucide-react";

import { BrandLockup } from "@/components/brand";
import { AppNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { getSessionUser } from "@/lib/session";
import { signOut } from "@/app/login/actions";

export type ShellSection = "inspect" | "reports" | "admin" | "home";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

async function AccountNav() {
  const user = await getSessionUser();

  if (!user) {
    return (
      <div className="flex items-center gap-2">
        <Button asChild size="sm" variant="ghost">
          <Link href="/login">Sign in</Link>
        </Button>
        <Button asChild size="sm">
          <Link href="/inspect">Report a door</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <AppNav permissions={user.permissions} />

      <div className="hidden h-6 w-px bg-border sm:block" aria-hidden />

      <div className="flex items-center gap-2">
        <span
          className="grid size-8 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
          title={`${user.displayName} (${user.email})`}
          aria-hidden
        >
          {initials(user.displayName)}
        </span>
        <span className="hidden flex-col leading-tight sm:flex">
          <span className="text-sm font-medium">{user.displayName}</span>
          <span className="text-[11px] text-muted-foreground">
            {user.permissions.length} permission
            {user.permissions.length === 1 ? "" : "s"}
          </span>
        </span>
        <form action={signOut}>
          <Button type="submit" size="icon" variant="ghost" aria-label="Sign out">
            <LogOut className="size-4" aria-hidden />
          </Button>
        </form>
      </div>
    </div>
  );
}

async function MobileNav() {
  const user = await getSessionUser();
  if (!user) return null;
  return <AppNav permissions={user.permissions} variant="mobile" />;
}

/**
 * Shared chrome for the app: brand, section navigation, account menu, and a
 * mobile tab bar. Pages keep their own `<main id="main">`.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md print:hidden">
        <div className="app-container flex h-14 items-center justify-between gap-3">
          <BrandLockup />
          <Suspense
            fallback={<div className="h-8 w-24 animate-pulse rounded-md bg-muted" />}
          >
            <AccountNav />
          </Suspense>
        </div>
      </header>

      <div className="flex-1 pb-20 sm:pb-0">{children}</div>

      <footer className="border-t border-border/70 py-4 text-xs text-muted-foreground print:hidden">
        <div className="app-container flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5" aria-hidden />
            Reported observations only — not live monitoring.
          </span>
          <span>ECTS Door Security</span>
        </div>
      </footer>

      <Suspense fallback={null}>
        <MobileNav />
      </Suspense>
    </div>
  );
}
