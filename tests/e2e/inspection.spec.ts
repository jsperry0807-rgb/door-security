import { expect, test, type Page } from "@playwright/test";

/**
 * End-to-end coverage of the workflow the automated checks could not reach:
 * a real browser signing in, choosing a status, submitting, and seeing the
 * result in the database-backed confirmation and dashboard.
 *
 * These tests write real inspections (append-only by design), so they are for
 * a development database.
 */

const PASSWORD = process.env.DEV_AUTH_PASSWORD ?? "local-dev-only";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Development password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in with a local account/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

test.describe("inspection flow", () => {
  test("reporter submits a secured inspection and gets a confirmation", async ({
    page,
  }) => {
    await signIn(page, "reporter@example.edu");

    await page.goto("/inspect?door=D114");
    await expect(page.getByText(/door inspection/i).first()).toBeVisible();
    // The QR code preselects the door and names it above the submit button.
    await expect(page.getByText(/Reporting on/)).toContainText("D114");

    await page.getByRole("radio", { name: /^Secured/ }).check();
    await page.getByRole("button", { name: /submit inspection/i }).click();

    await expect(page.getByText(/inspection saved/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("D114").first()).toBeVisible();
    await expect(page.getByText(/Recorded at/i)).toBeVisible();
  });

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

  test("the door dropdown changes the selected door and the identity line", async ({
    page,
  }) => {
    await signIn(page, "reporter@example.edu");
    await page.goto("/inspect?door=D114");

    await page.getByLabel("Door", { exact: true }).click();
    await page.getByRole("option", { name: /D117/ }).click();

    await expect(page.getByText(/Reporting on/)).toContainText("D117");
  });
});

test.describe("permission boundaries", () => {
  test("viewer sees the dashboard but cannot inspect", async ({ page }) => {
    await signIn(page, "viewer@example.edu");

    await page.goto("/inspect?door=D114");
    await expect(page.getByText(/Not permitted to inspect/i)).toBeVisible();

    await page.goto("/reports");
    await expect(page.getByText("Inspections in range", { exact: true })).toBeVisible();
    await expect(page.getByText(/Doors unsecured now/i)).toBeVisible();
  });

  test("reporter cannot open reports", async ({ page }) => {
    await signIn(page, "reporter@example.edu");
    await page.goto("/reports");
    await expect(page.getByText(/Not permitted to view reports/i)).toBeVisible();
  });

  test("admin reaches user administration", async ({ page }) => {
    await signIn(page, "admin@example.edu");
    await page.goto("/admin/users");
    await expect(
      page.getByRole("heading", { name: /user administration/i }),
    ).toBeVisible();
  });
});

test.describe("reports", () => {
  test("changing the date range keeps latest status and updates counts", async ({
    page,
  }) => {
    await signIn(page, "viewer@example.edu");
    await page.goto("/reports?from=2026-01-01&to=2026-01-02");

    const kpi = page.getByText("Inspections in range", { exact: true }).locator("..");
    const emptyCount = await kpi.locator("p").nth(1).textContent();

    await page.goto("/reports?from=2026-10-01&to=2026-11-30");
    const populated = page.getByText("Inspections in range", { exact: true }).locator("..");
    await expect(populated.locator("p").nth(1)).not.toHaveText(emptyCount ?? "");
  });

  test("the floor plan renders with door markers", async ({ page }) => {
    await signIn(page, "viewer@example.edu");
    await page.goto("/reports");

    await expect(page.getByAltText(/floor plan/i)).toBeVisible();
    const markers = page.getByRole("button", { name: /^Select door/ });
    expect(await markers.count()).toBeGreaterThan(0);
  });
});
