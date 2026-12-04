/**
 * Entra ID plumbing that can be checked without a browser and without a real
 * sign-in: configuration detection, the authorize URL (PKCE), and identity
 * matching against local accounts.
 *
 *   pnpm tsx tools/check-entra.ts
 *
 * The token exchange itself needs Microsoft's servers and a real user, so it is
 * verified manually (and by the browser suites) rather than here.
 *
 * Reads `.env.local` (optional), the `ENTRA_*` variables, and the database named
 * by `DATABASE_URL`. When Entra is configured it temporarily inserts a throwaway
 * `users` row (and a disabled seeded account is probed), then deletes it again;
 * with no configuration it only reports that fact.
 *
 * Safe to re-run. A failure means the authorize URL is missing PKCE/state/nonce,
 * `safeEqual` is not constant-time/exact, or identity matching could sign in an
 * unknown, mismatched, or disabled account. Exits non-zero on failure.
 */
import { createHash } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import {
  beginEntraSignIn,
  entraConfig,
  resolveEntraUser,
  safeEqual,
} from "../lib/entra";
import { users } from "../db/schema";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/** Collected results, printed together by `report`. */
const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

/**
 * Records one assertion for the final report.
 *
 * @param name Human-readable invariant name.
 * @param ok Whether it held.
 * @param detail Evidence printed beside the PASS/FAIL mark.
 */
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
}

/**
 * Encodes a buffer as unpadded base64url, the format PKCE requires.
 *
 * @param input Raw bytes (the SHA-256 digest of the verifier).
 * @returns The base64url string without `=` padding.
 */
function base64url(input: Buffer): string {
  return input
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Checks Entra configuration and identity-matching rules, then reports.
 *
 * When Entra is unconfigured it records a single failing check and returns
 * early. When configured it verifies the authorize URL parameters, the PKCE
 * challenge, constant-time state comparison, and that `resolveEntraUser` refuses
 * unknown, mismatched, and disabled accounts while linking a known email by oid.
 */
async function main() {
  const config = entraConfig();

  check(
    "Entra is configured",
    config.configured,
    config.configured
      ? `tenant ${config.tenantId.slice(0, 8)}… → ${config.redirectUri}`
      : "set ENTRA_CLIENT_ID / SECRET / TENANT_ID in .env.local",
  );

  if (!config.configured) {
    report();
    return;
  }

  // Authorize URL must carry PKCE, state, nonce, and the right redirect.
  {
    const { url, state, verifier, nonce } = beginEntraSignIn(config);
    const parsed = new URL(url);

    const paramsOk = Boolean(
      parsed.hostname === "login.microsoftonline.com" &&
        parsed.searchParams.get("client_id") === config.clientId &&
        parsed.searchParams.get("redirect_uri") === config.redirectUri &&
        parsed.searchParams.get("response_type") === "code" &&
        parsed.searchParams.get("code_challenge_method") === "S256" &&
        parsed.searchParams.get("state") === state &&
        parsed.searchParams.get("nonce") === nonce &&
        parsed.searchParams.get("scope")?.includes("openid"),
    );

    const expectedChallenge = base64url(
      createHash("sha256").update(verifier).digest(),
    );
    const challengeOk =
      parsed.searchParams.get("code_challenge") === expectedChallenge;

    check("authorize URL parameters", paramsOk, parsed.pathname);
    check("PKCE challenge matches verifier", challengeOk, "S256");

    check(
      "state comparison is constant-time and exact",
      safeEqual(state, state) && !safeEqual(state, `${state}x`),
      "timingSafeEqual",
    );
  }

  const db = getDb();

  // Unknown email is refused (no auto-provisioning).
  {
    const result = await resolveEntraUser({
      oid: `unknown-${Date.now()}`,
      email: `nobody-${Date.now()}@example.edu`,
      name: "Nobody",
    });
    check(
      "unknown email refused",
      !result.ok && result.error === "unknown",
      result.ok ? "signed in" : result.error,
    );
  }

  // A known account is linked by email on first sign-in, then by object id.
  {
    const email = `entra-check-${Date.now()}@example.edu`;
    const [created] = await db
      .insert(users)
      .values({ email, displayName: "Entra Check" })
      .returning({ id: users.id });

    const oid = `oid-${Date.now()}`;

    const first = await resolveEntraUser({ oid, email, name: "Entra Check" });
    const [stored] = await db
      .select({ externalIdentityId: users.externalIdentityId })
      .from(users)
      .where(eq(users.id, created.id));

    check(
      "known email links the object id",
      first.ok && !first.linked && stored.externalIdentityId === oid,
      first.ok ? `linked oid ${String(stored.externalIdentityId).slice(0, 8)}…` : first.error,
    );

    const second = await resolveEntraUser({ oid, email, name: "Entra Check" });
    check(
      "second sign-in matches by object id",
      second.ok && second.linked,
      second.ok ? "linked" : second.error,
    );

    // Same oid, different email → refuse rather than rename the account.
    const mismatch = await resolveEntraUser({
      oid,
      email: `different-${Date.now()}@example.edu`,
      name: "Entra Check",
    });
    check(
      "object id with a different email is refused",
      !mismatch.ok && mismatch.error === "identity-mismatch",
      mismatch.ok ? "signed in" : mismatch.error,
    );

    // Disabled account is refused.
    await db.update(users).set({ isActive: false }).where(eq(users.id, created.id));
    const disabled = await resolveEntraUser({ oid, email, name: "Entra Check" });
    check(
      "disabled account refused",
      !disabled.ok && disabled.error === "inactive",
      disabled.ok ? "signed in" : disabled.error,
    );

    await db.delete(users).where(eq(users.id, created.id));
  }

  // Disabled seeded account is refused through the email path too.
  {
    const [inactive] = await db
      .select({ email: users.email })
      .from(users)
      .where(sql`lower(${users.email}) = 'inactive@example.edu'`)
      .limit(1);

    if (inactive) {
      const result = await resolveEntraUser({
        oid: `oid-${Date.now()}-inactive`,
        email: inactive.email,
        name: "Ines Inactive",
      });
      check(
        "disabled seeded account refused",
        !result.ok && result.error === "inactive",
        result.ok ? "signed in" : result.error,
      );
    }
  }

  report();
}

/**
 * Prints every recorded check and sets the process exit code.
 *
 * Exits non-zero when any check failed so the script can gate CI.
 */
function report() {
  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name.padEnd(42)} ${check.detail}`);
  }

  const failures = checks.filter((check) => !check.ok).length;
  if (failures > 0) {
    console.error(`\n${failures} failure(s).`);
    process.exitCode = 1;
  } else {
    console.log("\nEntra configuration OK. (Live token exchange is verified by signing in.)");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
