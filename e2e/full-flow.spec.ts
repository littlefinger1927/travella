import { expect, test, type Page } from "@playwright/test";
import { joinAs, openTab } from "./helpers";

test.use({ actionTimeout: 10_000 });

const TABS = ["Overview", "Itinerary", "Activities", "Votes", "Budget", "Bookings"] as const;

/** Plans with a small budget so every plan is over it, then compares two plans and starts a trip from the first. */
async function planAndStart(page: Page, organizerName: string) {
  await page.goto("/plan");
  const form = page.getByRole("form", { name: "Trip builder" });
  await form.getByLabel("Budget amount", { exact: true }).fill("3000");
  await form.getByLabel("How many people?").fill("4");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await form.getByLabel("Departure city").fill("Chicago");
  await form.getByLabel("Departure region").selectOption({ label: "North America" });
  await form.getByLabel("Nights", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Show my plans" }).click();
  const cards = page.getByTestId("plan-card");
  await expect(cards).toHaveCount(3);

  // Over budget: the optimizer is shown, and nothing is changed until a cut is chosen and used.
  await expect(page.getByTestId("all-over-budget")).toBeVisible();
  await expect(page.getByTestId("optimizer")).toHaveCount(3);
  await cards.first().getByTestId("suggestion-one-fewer-night").check();
  await expect(cards.first().getByTestId("optimizer-after")).toBeVisible();

  // Compare two plans (nothing is applied by comparing).
  await cards.nth(0).getByRole("checkbox", { name: /^Compare / }).check();
  await cards.nth(1).getByRole("checkbox", { name: /^Compare / }).check();
  await page.getByTestId("compare-bar").getByRole("button", { name: "Compare 2 plans" }).click();
  await expect(page.getByTestId("compare-table")).toBeVisible();
  await expect(page.getByTestId("compare-table").getByRole("columnheader")).toHaveCount(3);
  await page.getByRole("button", { name: "Close comparison" }).click();
  await expect(page.getByTestId("plan-compare")).toHaveCount(0);

  await cards.first().getByRole("button", { name: "Use this plan" }).click();
  await page.getByLabel("Your name (for the trip)").fill(organizerName);
  await cards.first().getByRole("button", { name: /^Start a trip with / }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("trip-name")).toBeVisible();
  return page.getByTestId("invite-link").inputValue();
}

test("a whole trip with no account: plan, invite, join, tabs, vote, confirm, budget, bookings", async ({ browser }) => {
  test.setTimeout(300_000);
  const orgCtx = await browser.newContext();
  const org = await orgCtx.newPage();

  // 1. Plan, optimize, compare, start a trip as a guest organizer.
  const inviteUrl = await planAndStart(org, "Maya");

  // 2. A second guest joins with a name only.
  const friend = await joinAs(browser, inviteUrl, "Leo");
  const fp = friend.page;

  // 3. My Trips lists the trip for both, with role and people.
  await org.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My Trips" }).click();
  await expect(org).toHaveURL(/\/trips$/);
  const orgRow = org.getByTestId("my-trip");
  await expect(orgRow).toHaveCount(1);
  await expect(orgRow).toContainText("2 people");
  await expect(orgRow).toContainText("You are the organizer");
  await expect(orgRow).toContainText("Planning");
  await fp.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My Trips" }).click();
  await expect(fp.getByTestId("my-trip")).toContainText("You are a member");
  await fp.getByTestId("my-trip").click();
  await fp.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await orgRow.click();
  await org.waitForURL(/\/trips\/[0-9a-f-]{36}$/);

  // 4. Every tab opens, is selected, and shows its panel; the address follows.
  for (const name of TABS) {
    await openTab(fp, name);
    const panel = fp.getByRole("tabpanel");
    await expect(panel).toBeVisible();
    await expect(fp.getByRole("tab", { name: new RegExp(`^${name}`) })).toHaveAttribute("aria-selected", "true");
    if (name === "Overview") expect(new URL(fp.url()).searchParams.get("tab")).toBeNull();
    else expect(new URL(fp.url()).searchParams.get("tab")).toBe(name.toLowerCase());
  }
  // Back and forward move between tabs without reloading the trip.
  await fp.goBack();
  await expect(fp.getByRole("tab", { name: /^Budget/ })).toHaveAttribute("aria-selected", "true");
  await fp.goForward();
  await expect(fp.getByRole("tab", { name: /^Bookings/ })).toHaveAttribute("aria-selected", "true");
  // An unknown tab falls back to the overview.
  await fp.goto(`${new URL(fp.url()).pathname}?tab=nope`);
  await expect(fp.getByRole("tab", { name: /^Overview/ })).toHaveAttribute("aria-selected", "true");

  // 5. The friend suggests an activity from Explore; both vote on it in Votes; the organizer confirms.
  const tile = "Tile museum visit";
  await openTab(fp, "Activities");
  await fp.getByRole("link", { name: "Find activities" }).click();
  await fp.getByLabel(/^Destination/).selectOption({ label: "Lisbon" });
  await fp.getByRole("button", { name: `Suggest to the group: ${tile}` }).click();
  await expect(fp.getByRole("button", { name: `Already suggested: ${tile}` })).toBeDisabled();
  await fp.getByRole("link", { name: "Back to the trip" }).click();
  await openTab(fp, "Votes");
  await openTab(org, "Votes");
  const item = (p: Page) => p.getByRole("region", { name: "Votes", exact: true }).getByTestId("room-item").filter({ has: p.getByRole("heading", { name: tile, exact: true }) });
  await expect(item(org)).toContainText("Suggested by Leo");
  await item(fp).getByRole("button", { name: `Vote interested on ${tile}` }).click();
  await item(org).getByRole("button", { name: `Vote interested on ${tile}` }).click();
  await expect(item(fp)).toContainText("Interested 2 · Maybe 0 · Skip 0");
  await item(org).getByRole("button", { name: `Confirm ${tile}` }).click();
  await expect(item(org)).toHaveCount(0);
  await expect(fp.getByRole("region", { name: "Votes", exact: true }).getByTestId("room-decided-item").filter({ hasText: tile })).toContainText("Confirmed");

  // 6. The organizer adds an Explore activity to the budget from the Activities tab; the Budget tab updates.
  await openTab(org, "Activities");
  await org.getByRole("link", { name: "Find activities" }).click();
  await org.getByLabel(/^Destination/).selectOption({ label: "Cape Town" });
  const drive = "Scenic drive to the cape";
  await org.getByRole("button", { name: `Add to trip: ${drive}` }).click();
  await org.getByRole("form", { name: `Add ${drive} to the trip` }).getByRole("button", { name: "Add to trip" }).click();
  await expect(org.getByTestId("activity-card").filter({ has: org.getByRole("heading", { name: drive, exact: true }) })).toContainText("Added to the budget");
  await org.getByRole("link", { name: "Back to the trip" }).click();
  await openTab(org, "Budget");
  const line = org.getByRole("region", { name: "Budget", exact: true }).getByTestId("budget-item").filter({ hasText: `Activity: ${drive}` });
  await expect(line).toContainText("$900.00 per group");
  // The friend's Budget tab follows live.
  await openTab(fp, "Budget");
  await expect(fp.getByRole("region", { name: "Budget", exact: true }).getByTestId("budget-item").filter({ hasText: `Activity: ${drive}` })).toBeVisible();

  // 7. Bookings: the confirmed activity is listed, with the honest line about booking partners.
  await openTab(fp, "Bookings");
  await expect(fp.getByTestId("confirmed-activities")).toContainText(tile);
  await expect(fp.getByTestId("booking-links")).toContainText("Booking links appear here when a booking partner is connected.");
  await expect(fp.getByRole("tabpanel")).not.toContainText(/book now|from \$\d+ on /i);

  await orgCtx.close();
  await friend.ctx.close();
});
