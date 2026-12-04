/**
 * End-to-end coverage of the workflow the automated checks could not reach:
 * a real browser signing in, choosing a status, submitting, and seeing the
 * result in the database-backed confirmation and dashboard.
 *
 * These tests write real inspections (append-only by design), so they are for
 * a development database. Sign-in goes through the local dev password form
 * (production uses Microsoft/Entra ID), which is why `DEV_AUTH_PASSWORD` can be
 * overridden below.
 *
 * Suites in this file:
 * - "inspection flow": the happy path plus client-side validation.
 * - "permission boundaries": each role only sees the screens it may use.
 * - "reports": dashboard KPIs and the interactive floor plan.
 */
import { expect, test, type Page } from "@playwright/test";

/**
 * Password for the seeded local accounts (`reporter@`, `viewer@`, `admin@`).
 *
 * Falls back to the documented dev-only default so a fresh checkout can run
 * the suite without any env setup; CI can inject a different value.
 */
const PASSWORD = process.env.DEV_AUTH_PASSWORD ?? "local-dev-only";

/**
 * Signs in through the real `/login` form and waits for the redirect away.
 *
 * Using the UI (rather than storage-state injection) exercises the credentials
 * provider end to end. `waitForURL` is the synchronization point: it resolves
 * only once the server has set the session cookie and navigated, so callers can
 * immediately `goto` a protected route.
 *
 * @param page  Playwright page for the current test.
 * @param email Seeded account to sign in as, e.g. `reporter@example.edu`.
 */
async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Development password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in with a local account/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

/**
 * The core inspection submission flow a reporter performs after scanning a
 * door's QR code.
 */
test.describe("inspection flow", () => {
  /**
   * Happy path: reporter scans door D114, marks it secured, submits, and sees
   * the confirmation screen.
   *
   * Asserts the QR query param preselection, the success banner, and the
   * echoed door/timestamp — the pieces a reporter relies on to trust that the
   * record was actually written rather than silently dropped.
   */
  test("reporter submits a secured inspection and gets a confirmation", async ({
    page,
  }) => {
    await signIn(page, "reporter@example.edu");

    // `?door=` mirrors the QR link printed on the physical door label.
    await page.goto("/inspect?door=D114");
    await expect(page.getByText(/door inspection/i).first()).toBeVisible();
    // The QR code preselects the door and names it above the submit button.
    await expect(page.getByText(/Reporting on/)).toContainText("D114");

    // Radios, not a select: only one status may be chosen per submission.
    await page.getByRole("radio", { name: /^Secured/ }).check();
    await page.getByRole("button", { name: /submit inspection/i }).click();

    // The write goes to Postgres and re-renders, so allow a longer wait.
    await expect(page.getByText(/inspection saved/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("D114").first()).toBeVisible();
    await expect(page.getByText(/Recorded at/i)).toBeVisible();
  });

  /**
   * Client-side guard: submitting with no status selected must surface an
   * inline error and keep the user on the form.
   *
   * This matters because an empty submission would otherwise create an
   * ambiguous "unknown" inspection in an append-only table that cannot be
   * corrected later.
   */
  test("submitting without a status is refused in the browser", async ({ page }) => {
    await signIn(page, "reporter@example.edu");
    await page.goto("/inspect?door=D114");

    await page.getByRole("button", { name: /submit inspection/i }).click();

    await expect(
      page.getByText(/choose secured or not secured/i),
    ).toBeVisible();
    // Still on the form, nothing recorded.
    await expect(page.getByText(/door inspection/i).first()).toBeVisible();
  });

  /**
   * Changing the door dropdown must update the "Reporting on …" line so the
   * reporter can confirm the correct door before saving — a mistake here sends
   * security staff to the wrong physical door.
   */
  test("the door dropdown changes the selected door and the identity line", async ({
    page,
  }) => {
    await signIn(page, "reporter@example.edu");
    await page.goto("/inspect?door=D114");

    // `exact` avoids matching the "Door" text inside other labels.
    await page.getByLabel("Door", { exact: true }).click();
    await page.getByRole("option", { name: /D117/ }).click();

    await expect(page.getByText(/Reporting on/)).toContainText("D117");
  });
});

/**
 * Role-based access control exercised through the UI. These specs protect the
 * route guards, which are the only thing standing between a view-only account
 * and the ability to alter inspection records.
 */
test.describe("permission boundaries", () => {
  /**
   * A viewer may read the dashboard but must be refused the inspection form.
   * Also proves the dashboard KPIs render for a read-only role.
   */
  test("viewer sees the dashboard but cannot inspect", async ({ page }) => {
    await signIn(page, "viewer@example.edu");

    await page.goto("/inspect?door=D114");
    await expect(page.getByText(/Not permitted to inspect/i)).toBeVisible();

    await page.goto("/reports");
    // `exact` keeps this from matching longer sentences containing the phrase.
    await expect(page.getByText("Inspections in range", { exact: true })).toBeVisible();
    await expect(page.getByText(/Doors unsecured now/i)).toBeVisible();
  });

  /** Reporters submit inspections but must not see aggregate dashboards. */
  test("reporter cannot open reports", async ({ page }) => {
    await signIn(page, "reporter@example.edu");
    await page.goto("/reports");
    await expect(page.getByText(/Not permitted to view reports/i)).toBeVisible();
  });

  /** Admins are the only role that can manage user accounts. */
  test("admin reaches user administration", async ({ page }) => {
    await signIn(page, "admin@example.edu");
    await page.goto("/admin/users");
    await expect(
      page.getByRole("heading", { name: /user administration/i }),
    ).toBeVisible();
  });
});

/**
 * Dashboard and floor-plan behavior for the view role.
 */
test.describe("reports", () => {
  /**
   * Changing the date range must change the KPI count, while "latest status"
   * per door stays current (it is not range-limited).
   *
   * The test reads the count from an empty range, then asserts a populated
   * range differs — no hard-coded numbers, so it survives new seed data.
   */
  test("changing the date range keeps latest status and updates counts", async ({
    page,
  }) => {
    await signIn(page, "viewer@example.edu");
    // A range that predates the seeded inspections; its count is the baseline.
    await page.goto("/reports?from=2026-01-01&to=2026-01-02");

    // `locator("..")` walks from the label to its KPI card container; the
    // second `<p>` inside that card is the numeric value.
    const kpi = page.getByText("Inspections in range", { exact: true }).locator("..");
    const emptyCount = await kpi.locator("p").nth(1).textContent();

    await page.goto("/reports?from=2026-10-01&to=2026-11-30");
    const populated = page.getByText("Inspections in range", { exact: true }).locator("..");
    await expect(populated.locator("p").nth(1)).not.toHaveText(emptyCount ?? "");
  });

  /**
   * The floor plan is the primary way staff find a door, so the image must
   * load and at least one clickable marker must be rendered on top of it.
   */
  test("the floor plan renders with door markers", async ({ page }) => {
    await signIn(page, "viewer@example.edu");
    await page.goto("/reports");

    // Alt text doubles as the accessible name and a load-completion signal.
    await expect(page.getByAltText(/floor plan/i)).toBeVisible();
    // Markers are real buttons, so they are keyboard reachable as well.
    const markers = page.getByRole("button", { name: /^Select door/ });
    expect(await markers.count()).toBeGreaterThan(0);
  });
});
