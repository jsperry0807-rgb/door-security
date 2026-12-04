/**
 * Exercises the local development credential path directly (no browser):
 * correct password, wrong password, unknown email, disabled account, and
 * DEV_AUTH=0.
 *
 *   pnpm tsx tools/check-dev-auth.ts
 *
 * Reads `.env.local` (optional), `DEV_AUTH_PASSWORD`, and the database named by
 * `DATABASE_URL`. It requires the seeded `@example.edu` accounts. The throttle
 * test deletes its own `login_attempts` rows before and after; no other data is
 * written.
 *
 * Safe to re-run. A failure means the dev sign-in path accepts bad credentials,
 * ignores a disabled account, or fails to throttle repeated guesses; the process
 * exits non-zero.
 */
import { eq } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import { loginAttempts } from "../db/schema";
import { LOGIN_MAX_ATTEMPTS, verifyDevCredentials } from "../lib/dev-auth";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/** Shared dev password from the environment; empty when unset. */
const PASSWORD = process.env.DEV_AUTH_PASSWORD ?? "";

/**
 * Table of credential cases with the result each must produce.
 *
 * `expected` is the error code the verifier should return (`ok`, `invalid`,
 * `unknown`, `inactive`), compared against the actual outcome in `main`.
 */
const cases: Array<{
  label: string;
  email: string;
  password: string;
  expected: string;
}> = [
  {
    label: "active reporter, correct password",
    email: "reporter@example.edu",
    password: PASSWORD,
    expected: "ok",
  },
  {
    label: "active admin, correct password",
    email: "admin@example.edu",
    password: PASSWORD,
    expected: "ok",
  },
  {
    label: "wrong password",
    email: "admin@example.edu",
    password: "definitely-not-it",
    expected: "invalid",
  },
  {
    label: "unknown email",
    email: "nobody@example.edu",
    password: PASSWORD,
    expected: "unknown",
  },
  {
    label: "disabled account",
    email: "inactive@example.edu",
    password: PASSWORD,
    expected: "inactive",
  },
];

/**
 * Runs the credential cases, the DEV_AUTH=0 case, and the throttle case.
 *
 * Invariants: correct passwords succeed for active accounts; wrong passwords,
 * unknown emails, and disabled accounts are refused with the right reason;
 * `DEV_AUTH=0` refuses even a valid user; and after `LOGIN_MAX_ATTEMPTS` bad
 * guesses the next attempt is `rate-limited`.
 */
async function main(): Promise<void> {
  let failures = 0;

  for (const testCase of cases) {
    const result = await verifyDevCredentials(testCase.email, testCase.password);
    const actual = result.ok ? "ok" : result.error;
    const ok = actual === testCase.expected;
    if (!ok) failures += 1;
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${testCase.label.padEnd(34)} ${actual}`,
    );
  }

  // With DEV_AUTH disabled the provider must refuse even a valid user.
  const previous = process.env.DEV_AUTH;
  process.env.DEV_AUTH = "0";
  const disabled = await verifyDevCredentials("admin@example.edu", PASSWORD);
  const disabledOk = !disabled.ok && disabled.error === "dev-auth-disabled";
  if (!disabledOk) failures += 1;
  console.log(
    `${disabledOk ? "PASS" : "FAIL"}  ${"DEV_AUTH=0".padEnd(34)} ${
      disabled.ok ? "ok" : disabled.error
    }`,
  );
  process.env.DEV_AUTH = previous;

  // Repeated guesses are throttled. Clean the ledger first so the count is ours.
  {
    const db = getDb();
    const email = "viewer@example.edu";
    await db.delete(loginAttempts).where(eq(loginAttempts.email, email));

    let last = "";
    for (let attempt = 0; attempt < LOGIN_MAX_ATTEMPTS; attempt += 1) {
      const result = await verifyDevCredentials(email, "wrong-password");
      last = result.ok ? "ok" : result.error;
    }

    const blocked = await verifyDevCredentials(email, PASSWORD);
    const ok = last === "invalid" && !blocked.ok && blocked.error === "rate-limited";

    if (!ok) failures += 1;
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${`throttled after ${LOGIN_MAX_ATTEMPTS} tries`.padEnd(34)} ${
        blocked.ok ? "still accepted" : blocked.error
      }`,
    );

    await db.delete(loginAttempts).where(eq(loginAttempts.email, email));
  }

  if (failures > 0) {
    console.error(`\n${failures} failure(s).`);
    process.exitCode = 1;
  } else {
    console.log("\nDev auth OK.");
  }
}

main().finally(closeDb);
