/**
 * Create a session for a seeded user and print the cookie value.
 *
 * Development tooling for exercising the permission matrix over HTTP without
 * driving the sign-in form:
 *
 *   pnpm tsx tools/make-session.ts reporter@example.edu
 *   curl -s -H "Cookie: door_security_session=<token>" localhost:3000/api/doors
 */
import { sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import { createSession } from "../lib/session";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when DATABASE_URL is already exported.
}

async function main(): Promise<void> {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!email) {
    throw new Error("Usage: pnpm tsx tools/make-session.ts <email>");
  }

  const [user] = await getDb()
    .select({ id: sql<string>`id`, email: sql<string>`email` })
    .from(sql`users`)
    .where(sql`lower(email) = ${email}`)
    .limit(1);

  if (!user) {
    throw new Error(`No user with email ${email}. Run pnpm db:seed first.`);
  }

  const { token, expires } = await createSession(user.id);
  console.log(`user:  ${user.email}`);
  console.log(`token: ${token}`);
  console.log(`until: ${expires.toISOString()}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
