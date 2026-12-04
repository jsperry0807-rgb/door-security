import Link from "next/link";
import { ShieldAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/** Browser title for the `/access-denied` route. */
export const metadata = { title: "Access denied" };

/**
 * Route `/access-denied` — the shared "you lack the permission" screen.
 *
 * Shown when a signed-in account reaches a page whose capability gate it does
 * not satisfy. It is intentionally static: it performs no auth check of its own
 * and reads no data, so it is safe to render for any visitor. It explains that
 * permissions are per capability and links back to the status page or to
 * `/login` so the visitor can switch accounts.
 *
 * @returns A centered card with the denial explanation and exit links.
 */
export default function AccessDeniedPage() {
  return (
    <main id="main" className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="size-5" aria-hidden />
            <span className="text-sm font-medium">Access denied</span>
          </div>
          <CardTitle className="text-2xl">You don&apos;t have access</CardTitle>
          <CardDescription>
            Your account is active, but it does not have the permission this
            screen requires. Permissions are granted per capability — a reporting
            account does not automatically get inspection access, or vice versa.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/">Back to status page</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/login">Sign in as someone else</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
