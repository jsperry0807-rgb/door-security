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

export const ENTRA_STATE_COOKIE = "entra_state";
export const ENTRA_VERIFIER_COOKIE = "entra_verifier";
export const ENTRA_NONCE_COOKIE = "entra_nonce";
export const ENTRA_NEXT_COOKIE = "entra_next";
export const ENTRA_COOKIE_MAX_AGE = 10 * 60;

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

function base64url(buffer: Buffer): string {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export type EntraRequestState = {
  url: string;
  state: string;
  verifier: string;
  nonce: string;
};

/** Builds the authorize URL and the secrets that must survive the round trip. */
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

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export type EntraClaims = {
  oid: string;
  email: string;
  name: string;
};

export type EntraCallbackResult =
  | { ok: true; claims: EntraClaims }
  | { ok: false; error: "invalid-state" | "token-exchange-failed" | "invalid-token" };

type TokenResponse = {
  id_token?: string;
  error?: string;
  error_description?: string;
};

/**
 * Exchanges the authorization code, then verifies the ID token's signature,
 * issuer, audience, and nonce. Anything unexpected is a hard failure — there is
 * no "best effort" path here.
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

function pickEmail(payload: Record<string, unknown>): string | null {
  const candidates = [
    payload.email,
    payload.preferred_username,
    payload.upn,
  ].filter((value): value is string => typeof value === "string" && value.includes("@"));

  return candidates[0]?.toLowerCase() ?? null;
}

export type EntraUserResolution =
  | { ok: true; userId: string; displayName: string; linked: boolean }
  | { ok: false; error: "unknown" | "inactive" | "identity-mismatch" };

/**
 * Maps verified claims onto a local account.
 *
 * Accounts are provisioned by administrators, not on first sign-in: an unknown
 * email is refused. The Entra object id is stored on first successful sign-in so
 * later email changes cannot silently take over an account.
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
