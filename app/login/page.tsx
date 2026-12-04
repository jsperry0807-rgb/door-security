import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2, ScanLine, ShieldCheck } from "lucide-react";

import { BrandLockup } from "@/components/brand";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getSessionUser } from "@/lib/session";
import { devSignIn } from "./actions";

/**
 * Maps the `?error=` code on `/login` to a human-readable explanation.
 *
 * Keys cover local development sign-in failures (`invalid`, `unknown`,
 * `inactive`, `dev-auth-disabled`, `rate-limited`) and Microsoft Entra ID
 * failures (`entra-unavailable`, `entra-cancelled`, `entra-state`,
 * `entra-token`, `entra-unknown`, `entra-inactive`, `entra-mismatch`).
 * Unknown codes resolve to `undefined` and render no alert.
 */
const ERROR_MESSAGES: Record<string, string> = {
  invalid: "That password does not match the local development password.",
  unknown: "No account exists with that email address.",
  inactive: "That account is disabled. Ask an administrator to reactivate it.",
  "dev-auth-disabled": "Local sign-in is disabled on this deployment.",
  "rate-limited":
    "Too many sign-in attempts for that account. Wait a few minutes and try again.",
  "entra-unavailable":
    "Microsoft sign-in is not configured on this deployment.",
  "entra-cancelled": "Microsoft sign-in was cancelled.",
  "entra-state":
    "That sign-in took too long or the state check failed. Try signing in again.",
  "entra-token":
    "Microsoft could not confirm your identity. Try signing in again.",
  "entra-unknown":
    "Your Microsoft account is not registered here. Ask an administrator to add your email first.",
  "entra-inactive":
    "Your account is disabled. Ask an administrator to reactivate it.",
  "entra-mismatch":
    "This Microsoft account does not match the account linked to that email. Contact an administrator.",
};

/**
 * Seeded local development accounts, listed as email suggestions and as a
 * legend so testers know which capability each sample account carries.
 */
const DEV_ACCOUNTS = [
  { email: "reporter@example.edu", note: "Can submit inspections" },
  { email: "viewer@example.edu", note: "Can read reports" },
  { email: "exporter@example.edu", note: "Reports + CSV export" },
  { email: "admin@example.edu", note: "Everything" },
  { email: "inactive@example.edu", note: "Disabled account" },
];

/**
 * The interactive half of `/login`: provider buttons plus the dev password form.
 *
 * Awaits `searchParams`, resolves the post-sign-in destination from `?next`
 * (default `/`), and maps `?error` through `ERROR_MESSAGES`. A visitor who is
 * already signed in is redirected straight to `next`, so this screen never
 * shows a form to someone with a session. The Microsoft button is rendered only
 * when `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`, and `ENTRA_TENANT_ID` are all
 * set; the local form is rendered only when `DEV_AUTH === "1"`. When neither
 * provider is usable an alert explains that Entra ID is required.
 *
 * **Props:**
 * - `searchParams` — Promise of the route's `error` and `next` query params.
 * @returns The sign-in form column.
 */
async function SignInForm({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  const next = params.next ?? "/";
  const errorMessage = params.error ? ERROR_MESSAGES[params.error] : undefined;

  const user = await getSessionUser();
  if (user) redirect(next);

  const devAuthEnabled = process.env.DEV_AUTH === "1";
  const entraEnabled = Boolean(
    process.env.ENTRA_CLIENT_ID &&
      process.env.ENTRA_CLIENT_SECRET &&
      process.env.ENTRA_TENANT_ID,
  );

  return (
    <div className="flex w-full max-w-md flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-sm text-muted-foreground">
          Use your school Microsoft 365 account.
          {devAuthEnabled
            ? " Local development accounts are available below."
            : ""}
        </p>
      </div>

      {errorMessage ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>Sign-in failed</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      {entraEnabled ? (
        <a
          href={`/api/auth/entra/start?next=${encodeURIComponent(next)}`}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#0f6cbd] px-4 text-sm font-medium text-white transition-colors hover:bg-[#115ea3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <MicrosoftGlyph />
          Sign in with Microsoft
        </a>
      ) : null}

      {entraEnabled && devAuthEnabled ? (
        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-border" aria-hidden />
          <span className="text-[11px] uppercase tracking-wide text-muted-foreground">
            or local development
          </span>
          <span className="h-px flex-1 bg-border" aria-hidden />
        </div>
      ) : null}

      {devAuthEnabled ? (
        <form action={devSignIn} className="flex flex-col gap-4">
          <input type="hidden" name="next" value={next} />

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              list="dev-accounts"
              placeholder="admin@example.edu"
              autoComplete="username"
              className="h-11"
              required
            />
            <datalist id="dev-accounts">
              {DEV_ACCOUNTS.map((account) => (
                <option key={account.email} value={account.email} />
              ))}
            </datalist>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Development password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              className="h-11"
              required
            />
            <p className="text-xs text-muted-foreground">
              Value of <code className="font-mono">DEV_AUTH_PASSWORD</code> in
              <code className="font-mono"> .env.local</code>.
            </p>
          </div>

          <Button type="submit" size="lg" className="w-full">
            Sign in with a local account
          </Button>
        </form>
      ) : (
        <Alert>
          <AlertTitle>Microsoft Entra ID required</AlertTitle>
          <AlertDescription>
            Local sign-in is disabled. Entra ID sign-in is configured in Phase 1b
            once the app registration exists.
          </AlertDescription>
        </Alert>
      )}

      <div className="rounded-lg border bg-muted/40 p-3">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium">
          <ShieldCheck className="size-3.5" aria-hidden />
          {devAuthEnabled ? "Local test accounts" : "Accounts"}
        </p>
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {DEV_ACCOUNTS.map((account) => (
            <li key={account.email} className="flex flex-wrap justify-between gap-2">
              <span className="font-mono">{account.email}</span>
              <span>{account.note}</span>
            </li>
          ))}
        </ul>
      </div>

      <Link
        href="/"
        className="flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:underline"
      >
        <ArrowLeft className="size-3" aria-hidden />
        Back to home
      </Link>
    </div>
  );
}

/**
 * Inline four-square Microsoft logo used by the Entra ID sign-in button.
 *
 * Kept as a local SVG so the button needs no image asset; it is marked
 * `aria-hidden` because the adjacent text already names the provider.
 *
 * @returns The decorative Microsoft glyph.
 */
function MicrosoftGlyph() {
  return (
    <svg viewBox="0 0 23 23" className="size-4" aria-hidden>
      <path fill="#f25022" d="M1 1h10v10H1z" />
      <path fill="#7fba00" d="M12 1h10v10H12z" />
      <path fill="#00a4ef" d="M1 12h10v10H1z" />
      <path fill="#ffb900" d="M12 12h10v10H12z" />
    </svg>
  );
}

/**
 * Decorative marketing panel shown beside the form on large screens.
 *
 * Purely presentational (brand lockup, value proposition, three-step list, and
 * the "reported observations only" disclaimer); it is hidden below the `lg`
 * breakpoint, where `BrandLockup` is rendered above the form instead.
 *
 * @returns The dark primary-colored side panel.
 */
function BrandPanel() {  return (
    <div className="relative hidden flex-col justify-between overflow-hidden rounded-2xl bg-primary p-8 text-primary-foreground lg:flex">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          background:
            "radial-gradient(30rem 20rem at 80% 0%, white, transparent 60%)",
        }}
      />
      <div className="relative flex flex-col gap-8">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span className="grid size-8 place-items-center rounded-lg bg-primary-foreground/15">
            <ScanLine className="size-4" aria-hidden />
          </span>
          ECTS Door Security
        </span>

        <div className="flex flex-col gap-3">
          <p className="text-3xl font-semibold leading-tight tracking-tight">
            One scan per door.
            <br />
            A clear picture for everyone.
          </p>
          <p className="max-w-sm text-sm text-primary-foreground/80">
            Report a door in seconds. See the hallway at a glance. Every status
            carries the time it was observed, and history cannot be edited.
          </p>
        </div>

        <ul className="flex flex-col gap-2 text-sm text-primary-foreground/90">
          {[
            "Scan the QR label on the door",
            "Pick Secured or Not Secured — no default",
            "Time is recorded by the server",
          ].map((item) => (
            <li key={item} className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
              {item}
            </li>
          ))}
        </ul>
      </div>

      <p className="relative text-xs text-primary-foreground/70">
        Reported observations only — not live monitoring.
      </p>
    </div>
  );
}

/**
 * Route `/login` — sign-in page for both Entra ID and local development.
 *
 * Public by design: no session is required to view it (and an existing session
 * is bounced to `?next` by `SignInForm`). Renders the brand panel and the
 * form inside a `Suspense` boundary because the form awaits `searchParams`.
 * The actual authentication is handled by `/api/auth/entra/start` and the
 * `devSignIn` server action.
 *
 * **Props:**
 * - `searchParams` — Promise of the `error` and `next` query params.
 * @returns The two-column sign-in layout.
 */
export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  return (
    <main
      id="main"
      className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col justify-center px-4 py-10"
    >
      <div className="mb-6 lg:hidden">
        <BrandLockup />
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <BrandPanel />

        <div className="flex items-center justify-center">
          <Suspense
            fallback={
              <div className="h-96 w-full max-w-md animate-pulse rounded-xl border" />
            }
          >
            <SignInForm searchParams={searchParams} />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
