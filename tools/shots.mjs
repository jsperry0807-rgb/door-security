/**
 * Capture screenshots of the main screens for visual review.
 *
 *   pnpm build
 *   pnpm exec next start -p 3100
 *   node tools/shots.mjs
 */
import { mkdirSync } from "node:fs";

import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const PASSWORD = process.env.DEV_AUTH_PASSWORD ?? "local-dev-only";
const OUT = ".shots";

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();

async function capture(name, path, { width = 1280, height = 900, login = "admin@example.edu" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();

  if (login) {
    await page.goto(`${BASE}/login`);
    await page.getByLabel("Email").fill(login);
    await page.getByLabel("Development password").fill(PASSWORD);
    await page.getByRole("button", { name: /sign in with a local account/i }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  }

  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log(`${name}.png  <- ${path}`);
  await context.close();
}

await capture("01-home", "/", { login: null });
await capture("02-home-signed-in", "/");
await capture("03-login", "/login", { login: null });
await capture("04-inspect", "/inspect?door=D114");
await capture("05-inspect-mobile", "/inspect?door=D114", { width: 390, height: 844 });
await capture("06-reports", "/reports");
await capture("07-admin-users", "/admin/users");
await capture("08-admin-doors", "/admin/doors");
await capture("09-door-detail", "/admin/doors", { login: "admin@example.edu" });

await browser.close();
console.log("done");
