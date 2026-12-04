import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { createRemoteJWKSet, jwtVerify } from "jose";
import { eq, sql } from "drizzle-orm";

import { getDb } from "./db";
import { appBaseUrl } from "./base-url";
import { users } from "../db/schema";

/**
 * Entra ID (Microsoft 365) sign-in, implemented as a plain OIDC authorization
 * code flow with PKCE.
 *
 * Deliberately not Auth.js: Auth.js owns its own session cookie and tables, and
 * this application's security property depends on *its* session model — an
 * opaque database token re-checked (with `is_active`) on every request. Adding a
 * second session system would mean two places to get deactivation wrong.
 */

/**
 * Resolved Entra ID / OIDC endpoints and credentials for one tenant.
 *
 * `configured` is false when any of client id, secret, or tenant id is missing;
 * callers use it to hide the Microsoft button instead of failing at redirect
 * time.
 */
export type EntraConfig = {
  configured: boolean;
  clientId: string;
  clientSecret: string;
  tenantId: string;
  issuer: string;
  authorizeEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  redirectUri: string;
  scopes: string;
};

/** Short-lived cookie holding the OIDC `state` value (CSRF defence). */
export const ENTRA_STATE_COOKIE = "entra_state";
/** Short-lived cookie holding the PKCE `code_verifier`. */
export const ENTRA_VERIFIER_COOKIE = "entra_verifier";
/** Short-lived cookie holding the nonce expected inside the ID token. */
export const ENTRA_NONCE_COOKIE = "entra_nonce";
/** Short-lived cookie holding the post-login `next` path. */
export const ENTRA_NEXT_COOKIE = "entra_next";
/** Lifetime of the handshake cookies, in seconds (ten minutes). */
export const ENTRA_COOKIE_MAX_AGE = 10 * 60;

/**
 * Reads Entra configuration from the environment and derives the endpoints.
 *
 * Resolved per call so tests and tooling can vary environment variables without
 * reloading the module. Missing values degrade to empty strings rather than
 * throwing; use `configured` to decide whether to offer the flow.
 *
 * @returns Credentials, endpoints, and this deployment's callback URL.
 */
export function entraConfig(): EntraConfig {
  const clientId = process.env.ENTRA_CLIENT_ID ?? "";
  const clientSecret = process.env.ENTRA_CLIENT_SECRET ?? "";
  const tenantId = process.env.ENTRA_TENANT_ID ?? "";
  const baseUrl = appBaseUrl();

  const issuer = `https://login.microsoftonline.com/${tenantId}/v2.0`;
  const configured = Boolean(clientId && clientSecret && tenantId);

  return {
    configured,
    clientId,
    clientSecret,
    tenantId,
    issuer,
    authorizeEndpoint: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize`,
    tokenEndpoint: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    jwksUri: `https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`,
    redirectUri: `${baseUrl}/api/auth/entra/callback`,
    scopes: "openid profile email",
  };
}

/**
 * Encodes bytes as unpadded base64url, the alphabet OIDC parameters require.
 *
 * @param buffer - Raw bytes to encode.
 */
function base64url(buffer: Buffer): string {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Output of starting the authorization-code flow.
 *
 * `url` is where the browser goes; `state`, `verifier`, and `nonce` must be
 * persisted in cookies and checked when the callback returns.
 */
export type EntraRequestState = {
  url: string;
  state: string;
  verifier: string;
  nonce: string;
};

/**
 * Builds the authorize URL and the secrets that must survive the round trip.
 *
 * Generates 256-bit `state` and `nonce` values to defend against CSRF and token
 * replay, plus a PKCE verifier whose SHA-256 challenge is sent instead of the
 * verifier itself. None of the returned secrets should be logged.
 *
 * @param config - Resolved Entra configuration.
 * @param options.prompt - Optional forced account picker or re-login.
 * @returns The authorize URL plus the values to stash in cookies.
 */
export function beginEntraSignIn(
  config: EntraConfig,
  options: { prompt?: "select_account" | "login" } = {},
): EntraRequestState {
  const state = base64url(randomBytes(32));
  const nonce = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(48));
  const challenge = base64url(createHash("sha256").update(verifier).digest());

  const url = new URL(config.authorizeEndpoint);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", config.scopes);
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (options.prompt) url.searchParams.set("prompt", options.prompt);

  return { url: url.toString(), state, verifier, nonce };
}

/**
 * Constant-time string comparison for secret values.
 *
 * Length differences return early (length is not secret); equal-length values
 * are compared with `timingSafeEqual` so a timing signal cannot reveal a
 * matching prefix.
 *
 * @param a - First value, typically user-supplied.
 * @param b - Second value, typically the expected cookie value.
 * @returns True when the byte sequences are identical.
 */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * The claims this application requires from a verified ID token.
 *
 * `oid` is the per-tenant object id used for account linking; `email` is
 * normalized to lowercase before matching a local account.
 */
export type EntraClaims = {
  oid: string;
  email: string;
  name: string;
};

/**
 * Result of completing the callback: verified claims or a coarse error code.
 *
 * Error codes are intentionally vague to the browser; the specific cause is
 * logged server-side.
 */
export type EntraCallbackResult =
  | { ok: true; claims: EntraClaims }
  | { ok: false; error: "invalid-state" | "token-exchange-failed" | "invalid-token" };

/** Subset of the token endpoint's JSON response that this application uses. */
type TokenResponse = {
  id_token?: string;
  error?: string;
  error_description?: string;
};

/**
 * Exchanges the authorization code, then verifies the ID token's signature,
 * issuer, audience, and nonce. Anything unexpected is a hard failure — there is
 * no "best effort" path here.
 *
 * `state` is compared in constant time against the cookie value before the token
 * request, so a forged callback never triggers a network call to Microsoft.
 *
 * @param config - Resolved Entra configuration.
 * @param input.code - Authorization code from the callback query string.
 * @param input.state - State echoed back by Entra.
 * @param input.expectedState - State stored in the cookie before redirect.
 * @param input.verifier - PKCE verifier stored in the cookie.
 * @param input.expectedNonce - Nonce stored in the cookie before redirect.
 * @returns Verified claims, or `invalid-state`/`token-exchange-failed`/
 *   `invalid-token`.
 */
export async function completeEntraSignIn(
  config: EntraConfig,
  input: {
    code: string;
    state: string;
    expectedState: string;
    verifier: string;
    expectedNonce: string;
  },
): Promise<EntraCallbackResult> {
  if (!safeEqual(input.state, input.expectedState)) {
    return { ok: false, error: "invalid-state" };
  }

  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: config.redirectUri,
    code_verifier: input.verifier,
    scope: config.scopes,
  });

  let token: TokenResponse;
  try {
    const response = await fetch(config.tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
    });
    token = (await response.json()) as TokenResponse;
  } catch (error) {
    console.error("[entra] token endpoint request failed:", error);
    return { ok: false, error: "token-exchange-failed" };
  }

  if (!token.id_token) {
    // AADSTS codes land here: invalid client secret (AADSTS7000215), redirect
    // URI mismatch (AADSTS50011), wrong tenant (AADSTS700016), and so on. The
    // browser only sees `entra-token`, so this log line is the diagnosis.
    console.error(
      "[entra] token exchange rejected:",
      token.error ?? "(no error code)",
      token.error_description ?? "(no description)",
    );
    return { ok: false, error: "token-exchange-failed" };
  }

  try {
    const jwks = createRemoteJWKSet(new URL(config.jwksUri));
    const { payload } = await jwtVerify(token.id_token, jwks, {
      issuer: config.issuer,
      audience: config.clientId,
    });

    if (payload.nonce !== input.expectedNonce) {
      return { ok: false, error: "invalid-token" };
    }

    const oid = typeof payload.oid === "string" ? payload.oid : null;
    const email = pickEmail(payload);
    const name =
      (typeof payload.name === "string" && payload.name) ||
      email ||
      "Unknown user";

    if (!oid || !email) {
      console.error(
        "[entra] id token is missing claims; oid:",
        oid ?? "(missing)",
        "email:",
        email ?? "(missing)",
        "| claims present:",
        Object.keys(payload).join(", "),
      );
      return { ok: false, error: "invalid-token" };
    }

    return { ok: true, claims: { oid, email, name } };
  } catch (error) {
    // Signature, issuer, audience, expiry, or nonce failed. Log the reason; the
    // browser only sees `entra-token`.
    console.error("[entra] id token verification failed:", error);
    return { ok: false, error: "invalid-token" };
  }
}

/**
 * Picks the first usable email claim from an ID token.
 *
 * Entra may place the address in `email`, `preferred_username`, or `upn`
 * depending on tenant configuration; only values containing `@` qualify. The
 * result is lowercased to match the case-insensitive local lookup.
 *
 * @param payload - Verified ID token claims.
 * @returns A lowercased email address, or null when none is present.
 */
function pickEmail(payload: Record<string, unknown>): string | null {
  const candidates = [
    payload.email,
    payload.preferred_username,
    payload.upn,
  ].filter((value): value is string => typeof value === "string" && value.includes("@"));

  return candidates[0]?.toLowerCase() ?? null;
}

/**
 * Outcome of mapping verified claims onto a local account.
 *
 * `linked` is true when the account already carried this Entra object id, false
 * when the id was just attached on this sign-in.
 */
export type EntraUserResolution =
  | { ok: true; userId: string; displayName: string; linked: boolean }
  | { ok: false; error: "unknown" | "inactive" | "identity-mismatch" };

/**
 * Maps verified claims onto a local account.
 *
 * Accounts are provisioned by administrators, not on first sign-in: an unknown
 * email is refused. The Entra object id is stored on first successful sign-in so
 * later email changes cannot silently take over an account. A linked oid whose
 * email no longer matches is treated as `identity-mismatch` rather than a
 * rename. Disabled and soft-deleted accounts are refused after lookup, so the
 * check is not skipped just because the oid matched.
 *
 * @param claims - Verified claims from `completeEntraSignIn`.
 * @returns The local user id and display name, or an `unknown`/`inactive`/
 *   `identity-mismatch` error.
 */
export async function resolveEntraUser(
  claims: EntraClaims,
): Promise<EntraUserResolution> {
  const db = getDb();

  const [byOid] = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      isActive: users.isActive,
      deletedAt: users.deletedAt,
      email: users.email,
    })
    .from(users)
    .where(eq(users.externalIdentityId, claims.oid))
    .limit(1);

  if (byOid) {
    if (byOid.email.toLowerCase() !== claims.email) {
      // Object id matched but the email does not: treat as a mismatch rather than
      // silently renaming the account.
      console.warn(
        `[entra] identity mismatch: oid is linked to ${byOid.email}, token says ${claims.email}`,
      );
      return { ok: false, error: "identity-mismatch" };
    }
    if (!byOid.isActive || byOid.deletedAt) {
      console.warn(
        `[entra] ${claims.email} signed in but the account is disabled or removed`,
      );
      return { ok: false, error: "inactive" };
    }
    return {
      ok: true,
      userId: byOid.id,
      displayName: byOid.displayName,
      linked: true,
    };
  }

  const [byEmail] = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      isActive: users.isActive,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${claims.email}`)
    .limit(1);

  if (!byEmail) {
    console.warn(
      `[entra] no local account for ${claims.email}. Add it first: pnpm tsx tools/grant-admin.ts "${claims.email}" "Full Name"`,
    );
    return { ok: false, error: "unknown" };
  }
  if (!byEmail.isActive || byEmail.deletedAt) {
    console.warn(
      `[entra] ${claims.email} signed in but the account is disabled or removed`,
    );
    return { ok: false, error: "inactive" };
  }

  await db
    .update(users)
    .set({ externalIdentityId: claims.oid, lastSignInAt: new Date() })
    .where(eq(users.id, byEmail.id));

  return {
    ok: true,
    userId: byEmail.id,
    displayName: byEmail.displayName,
    linked: false,
  };
}
