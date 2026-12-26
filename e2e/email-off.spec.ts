import { expect, test } from "@playwright/test";
import { createTripAs } from "./helpers";

// Run with: NEXT_PUBLIC_EMAIL_SIGN_IN=off NEXT_PUBLIC_CONTACT_EMAIL=hello@example.test npx playwright test e2e/email-off.spec.ts
test.skip(process.env.NEXT_PUBLIC_EMAIL_SIGN_IN !== "off", "only with email sign-in switched off");

test("with email off, a guest is never asked to sign in and can still delete their data", async ({ browser }) => {
  const org = await createTripAs(browser, "Free trial", "Maya");
  const page = org.page;

  await page.goto("/trips");
  await expect(page.getByText("Your trips are tied to this browser.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Account" }).click();
  await expect(page.getByRole("heading", { name: "Your data" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete my data" })).toBeVisible();
});

test("the privacy page shows the contact address", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("link", { name: "hello@example.test" })).toHaveAttribute("href", "mailto:hello@example.test");
});
