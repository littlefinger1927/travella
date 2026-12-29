import { expect, type Browser, type Locator, type Page } from "@playwright/test";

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

/** Organizer opens a date poll, marks two days, adds them as an option and locks them: May 3 to May 4, 2027. */
export async function lockMay3to4(org: Page) {
  await openTab(org, "Overview");
  await org.getByLabel("Window start").fill("2027-05-01");
  await org.getByLabel("Window end").fill("2027-05-10");
  await org.getByLabel("Trip length (nights)").fill("1");
  await org.getByRole("button", { name: "Find dates" }).click();
  await expect(org.getByText("Tap the days you're free")).toBeVisible();
  await toggleDays(org, ["May 3, 2027", "May 4, 2027"]);
  await org.getByRole("button", { name: "Add May 3 to May 4 as an option" }).click();
  await org.getByRole("button", { name: "Lock dates May 3 to May 4" }).first().click();
  await expect(org.getByTestId("dates-locked")).toHaveText("Dates locked: May 3 to May 4");
}

export type TripTabName = "Overview" | "Itinerary" | "Activities" | "Votes" | "Budget" | "Bookings";

/** Open a trip tab (the tab's name may carry a count, so match its start) and wait until it is selected. */
export async function openTab(page: Page, name: TripTabName) {
  const tab = page.getByRole("tab", { name: new RegExp(`^${name}`) });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** The budget tab's add forms open from a button. Safe to call when the form is already open. */
export async function openAddForm(scope: Page | Locator, which: "cost" | "expense") {
  const open = scope.getByRole("button", { name: which === "cost" ? "Add a planned cost" : "Add an expense" });
  const form = scope.getByRole("form", { name: which === "cost" ? "Add planned cost" : "Add expense" });
  await expect(open.or(form)).toBeVisible();
  if (await open.isVisible()) await open.click();
  await expect(form).toBeVisible();
}
