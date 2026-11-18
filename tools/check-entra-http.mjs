/**
 * Entra sign-in over HTTP: the redirect to Microsoft, the cookies that carry the
 * PKCE handshake, and failure paths that must not 500.
 *
 *   pnpm dev            # or pnpm start
 *   node tools/check-entra-http.mjs
 */
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

const CLIENT_ID = process.env.ENTRA_CLIENT_ID ?? "";

const rows = [];
let failures = 0;
function check(name, actual, expected, ok) {
  if (!ok) failures += 1;
  rows.push({ check: name, actual, expected, ok });
}

// 1. Starting sign-in redirects to Microsoft, not to our login page, and not 401.
{
  const response = await fetch(`${BASE}/api/auth/entra/start?next=/inspect`, {
    redirect: "manual",
  });
  const location = response.headers.get("location") ?? "";
  const cookies = response.headers
    .getSetCookie?.()
    .join(";") ?? response.headers.get("set-cookie") ?? "";

  let parsed = null;
  try {
    parsed = new URL(location);
  } catch {
    parsed = null;
  }

  check(
    "start redirects to Microsoft",
    `${response.status} ${parsed?.hostname ?? "no-location"}`,
    "307 login.microsoftonline.com",
    response.status === 307 && parsed?.hostname === "login.microsoftonline.com",
  );

  check(
    "authorize URL carries client id + PKCE",
    `${parsed?.searchParams.get("client_id") === CLIENT_ID} ${
      parsed?.searchParams.get("code_challenge_method") ?? "none"
    }`,
    "client id + S256",
    parsed?.searchParams.get("client_id") === CLIENT_ID &&
      parsed?.searchParams.get("code_challenge_method") === "S256",
  );

  check(
    "state / verifier / nonce cookies set",
    ["entra_state", "entra_verifier", "entra_nonce"]
      .map((name) => `${name}:${cookies.includes(name)}`)
      .join(" "),
    "all three",
    ["entra_state", "entra_verifier", "entra_nonce"].every((name) =>
      cookies.includes(name),
    ),
  );

  check(
    "next parameter is preserved for after sign-in",
    cookies.includes("entra_next") ? "cookie present" : "missing",
    "entra_next cookie",
    cookies.includes("entra_next"),
  );
}

// 2. Login page offers the Microsoft button.
{
  const response = await fetch(`${BASE}/login`);
  const body = await response.text();
  check(
    "login page offers Microsoft sign-in",
    `${response.status} ${body.includes("Sign in with Microsoft")}`,
    "200 + button",
    response.status === 200 && body.includes("Sign in with Microsoft"),
  );
}

// 3. A callback without the handshake cookies fails cleanly.
{
  const response = await fetch(
    `${BASE}/api/auth/entra/callback?code=fake&state=fake`,
    { redirect: "manual" },
  );
  const location = response.headers.get("location") ?? "";
  check(
    "callback without state fails to login, not 500",
    `${response.status} ${location.includes("error=entra-state")}`,
    "307 + entra-state",
    response.status === 307 && location.includes("error=entra-state"),
  );
}

// 4. A forged callback with a mismatched state is refused too.
{
  const response = await fetch(
    `${BASE}/api/auth/entra/callback?code=fake&state=forged`,
    {
      redirect: "manual",
      headers: { cookie: "entra_state=expected; entra_verifier=verifier; entra_nonce=nonce" },
    },
  );
  const location = response.headers.get("location") ?? "";
  check(
    "mismatched state refused",
    `${response.status} ${location.includes("error=entra-state")}`,
    "307 + entra-state",
    response.status === 307 && location.includes("error=entra-state"),
  );
}

console.table(rows);

if (failures > 0) {
  console.error(`\n${failures} unexpected result(s).`);
  process.exitCode = 1;
} else {
  console.log("\nEntra HTTP OK.");
}
