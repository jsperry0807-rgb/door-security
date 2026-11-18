#!/usr/bin/env node
/**
 * Checks the Entra ID client credentials without a browser.
 *
 *   node tools/check-entra-credentials.mjs
 *
 * Reads ENTRA_CLIENT_ID / ENTRA_CLIENT_SECRET / ENTRA_TENANT_ID from the
 * environment (falling back to .env.local), then asks Microsoft for a
 * client-credentials token. That isolates the three things `entra-token`
 * usually means, without deploying anything:
 *
 *   - the secret is wrong, expired, or is the Secret *ID* rather than its Value
 *   - the tenant does not match the app registration
 *   - the credentials are fine and only the scope is missing (expected)
 *
 * The secret is never printed. Only its length and a short SHA-256 prefix are
 * shown, which is enough to tell two values apart.
 */
import { createHash } from "node:crypto";

try {
  // Do not override values that are already exported in the environment.
  if (!process.env.ENTRA_CLIENT_SECRET) process.loadEnvFile(".env.local");
} catch {
  // .env.local is optional.
}

const clientId = (process.env.ENTRA_CLIENT_ID ?? "").trim();
const clientSecret = process.env.ENTRA_CLIENT_SECRET ?? "";
const tenantId = (process.env.ENTRA_TENANT_ID ?? "").trim();

const GUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const problems = [];
const warnings = [];

if (!clientId) problems.push("ENTRA_CLIENT_ID is not set.");
else if (!GUID.test(clientId)) {
  problems.push(
    `ENTRA_CLIENT_ID does not look like an application id (${clientId}).`,
  );
}

if (!tenantId) problems.push("ENTRA_TENANT_ID is not set.");
else if (!GUID.test(tenantId) && !tenantId.includes(".")) {
  problems.push(
    `ENTRA_TENANT_ID is neither a directory id nor a domain (${tenantId}).`,
  );
}

if (!clientSecret) {
  problems.push("ENTRA_CLIENT_SECRET is not set.");
} else {
  if (clientSecret !== clientSecret.trim()) {
    warnings.push(
      "ENTRA_CLIENT_SECRET has leading or trailing whitespace; Microsoft will reject it.",
    );
  }

  // Secrets are ~40 characters. A GUID in this field is the secret *ID*, which
  // is shown next to the Value in the portal and is a common mix-up.
  if (GUID.test(clientSecret.trim())) {
    warnings.push(
      "ENTRA_CLIENT_SECRET is a GUID. That is the Secret ID, not the secret Value — copy the Value column.",
    );
  }

  const fingerprint = createHash("sha256")
    .update(clientSecret)
    .digest("hex")
    .slice(0, 10);

  console.log(
    `secret: ${clientSecret.length} characters, sha256:${fingerprint}`,
  );
}

for (const warning of warnings) console.warn(`WARN  ${warning}`);

if (problems.length > 0) {
  for (const problem of problems) console.error(`FAIL  ${problem}`);
  process.exit(1);
}

const endpoint = `https://login.microsoftonline.com/${encodeURIComponent(
  tenantId,
)}/oauth2/v2.0/token`;

let response;
let body;

try {
  response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
      scope: "https://graph.microsoft.com/.default",
    }),
    cache: "no-store",
  });

  body = await response.json();
} catch (error) {
  console.error("FAIL  could not reach login.microsoftonline.com:", error);
  process.exit(1);
}

const description = String(body.error_description ?? "");

if (body.access_token) {
  console.log(
    "PASS  credentials are valid: Microsoft issued a token for this tenant.",
  );
  console.log(
    "      If sign-in still fails with entra-token, the value deployed to Railway differs from the one you just tested.",
  );
  process.exit(0);
}

const code = description.match(/AADSTS\d+/)?.[0] ?? body.error ?? "unknown";

const ADVICE = {
  AADSTS7000215:
    "Invalid client secret. Copy the secret **Value** (not the Secret ID) and update ENTRA_CLIENT_SECRET, then redeploy.",
  AADSTS7000222:
    "The client secret is missing. ENTRA_CLIENT_SECRET did not reach the process.",
  AADSTS700016:
    "Application not found in this tenant. ENTRA_CLIENT_ID and ENTRA_TENANT_ID belong to different directories.",
  AADSTS700024: "The client secret has expired. Create a new one and redeploy.",
  AADSTS90002:
    "Tenant not found. ENTRA_TENANT_ID is not a directory in this cloud.",
  AADSTS70011:
    "Credentials are VALID; the app simply has no application permission for this scope. That is expected here and not the cause of entra-token.",
  invalid_scope:
    "Credentials are VALID; the app has no application permission for this scope. Not the cause of entra-token.",
};

console.error(`FAIL  Microsoft answered: ${code}`);
if (ADVICE[code]) console.error(`      ${ADVICE[code]}`);
if (description) console.error(`      ${description}`);
process.exit(1);
