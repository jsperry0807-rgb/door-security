/**
 * Playwright configuration for the end-to-end suite in `tests/e2e`.
 *
 * The suite deliberately runs against a **production build** so that Server
 * Components, caching, and security headers behave exactly as they will in
 * deployment:
 *
 *   pnpm build
 *   pnpm test:e2e
 *
 * Notable settings:
 * - `fullyParallel: false` with `workers: 1`: the tests write real rows to a
 *   shared database, so serial execution keeps them deterministic.
 * - `retries` is 1 on CI (flaky network/db) and 0 locally so failures are loud.
 * - `baseURL` can be overridden with `PLAYWRIGHT_BASE_URL` for remote runs.
 * - Traces and screenshots are captured only on failure to keep runs fast.
 * - `webServer` boots `next start` on port 3100; `reuseExistingServer` means a
 *   dev server already on that port is used instead of starting another one.
 */
import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests run against a production build:
 *
 *   pnpm build
 *   pnpm test:e2e
 *
 * `reuseExistingServer` means a dev server on the same port is used instead of
 * starting another one.
 */
export default defineConfig({
  // Root for spec discovery; mirrors the `tests/e2e/*.spec.ts` layout.
  testDir: "./tests/e2e",
  // Serial execution: the specs share one database and assert on counts.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  // Generous timeouts because pages stream from a real Next.js server.
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100",
    // Keep artifacts only when something fails, so green runs stay cheap.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Chromium viewport/user-agent defaults; specs assume a desktop layout.
    ...devices["Desktop Chrome"],
  },
  webServer: {
    // Port 3100 avoids colliding with `next dev` on the default 3000.
    command: "pnpm exec next start -p 3100",
    // Wait for `/login` (public) rather than `/`, which redirects when signed out.
    url: "http://localhost:3100/login",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
