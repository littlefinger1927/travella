import { expect, type Browser, type Page } from "@playwright/test";

/** Create a trip as a new organizer in a fresh browser context; returns the page and invite URL. */
export async function createTripAs(browser: Browser, name: string, organizerName: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill(name);
  await page.getByLabel("Where to (rough idea is fine)").fill("Lisbon");
  await page.getByLabel("How many people?").fill("4");
  await page.getByLabel("Your name").fill(organizerName);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page.getByTestId("trip-name")).toHaveText(name);
  const inviteUrl = await page.getByTestId("invite-link").inputValue();
  return { ctx, page, inviteUrl };
}

/** Join a trip as a new member in a fresh browser context. */
export async function joinAs(browser: Browser, inviteUrl: string, displayName: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(inviteUrl);
  await page.getByLabel("Your name").fill(displayName);
  await page.getByRole("button", { name: "Join trip" }).click();
  await expect(page.getByTestId("members")).toContainText(displayName);
  return { ctx, page };
}

export async function toggleDays(page: Page, days: string[]) {
  for (const day of days) {
    // The label gains ", N free" once anyone is free that day.
    const escaped = day.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const button = page.getByRole("button", { name: new RegExp(`^${escaped}(, \\d+ free)?$`) });
    const before = await button.getAttribute("aria-pressed");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", before === "true" ? "false" : "true");
  }
}
