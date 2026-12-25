import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createTripAs } from "./helpers";
import { clearMail, uniqueEmail, waitForCode } from "../tests/helpers/mail";

async function signIn(page: Page, email: string) {
  await clearMail(email);
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(await waitForCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("account-email")).toHaveText(email);
}

test("a guest keeps their trip, signs out, and gets it back", async ({ browser }) => {
  const email = uniqueEmail("e2e");
  const { ctx, page } = await createTripAs(browser, "Kept trip", "Maya");
  await signIn(page, email);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Account" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-empty")).toBeVisible();
  await page.waitForTimeout(1100); // one email per address per second
  await signIn(page, email);
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-list")).toContainText("Kept trip");
  await ctx.close();
});

test("guest trips on a second device move into the account", async ({ browser }) => {
  const email = uniqueEmail("e2e-two");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  await signIn(laptop.page, email);
  const phone = await createTripAs(browser, "Phone trip", "Maya");
  await phone.page.waitForTimeout(1100);
  await signIn(phone.page, email);
  // The signed-in view waits for the move, so leaving the page now cannot cut it off.
  await expect(phone.page.getByText("The trips from this browser are now in your account.")).toBeVisible();
  for (const p of [phone.page, laptop.page]) {
    await p.goto("/trips");
    await expect(p.getByTestId("my-trips-list")).toContainText("Laptop trip");
    await expect(p.getByTestId("my-trips-list")).toContainText("Phone trip");
  }
  await laptop.ctx.close();
  await phone.ctx.close();
});

test("a wrong code shows a plain message", async ({ page }) => {
  const email = uniqueEmail("e2e-wrong");
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  const real = await waitForCode(email);
  await page.getByLabel("6-digit code").fill(real === "000000" ? "111111" : "000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "wrong or has expired" })).toBeVisible();
});
