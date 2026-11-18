import { defineConfig } from "drizzle-kit";

// drizzle-kit reads `.env` by default; this project keeps config in `.env.local`
// to match Next.js, so load it explicitly (and fall back to the dev default).
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local yet: rely on the default below.
}

export default defineConfig({
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://door_security:door_security_dev@127.0.0.1:5434/door_security",
  },
  verbose: true,
  strict: true,
});
