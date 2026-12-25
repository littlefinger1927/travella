import { expect, test } from "@playwright/test";
import { createTripAs, joinAs, lockMay3to4, openTab } from "./helpers";

const card = (page: import("@playwright/test").Page, title: string) =>
  page.getByTestId("activity-card").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test("anyone can browse, filter, sort and save activities with no account", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/explore");
  await expect(page.getByRole("heading", { name: "Explore activities" })).toBeVisible();
  await expect(page.getByTestId("result-count")).toHaveText("48 of 48 activities");
  await expect(page.getByText("Saved on this device only")).toBeVisible();

  // Destination.
  await page.getByLabel("Destination").selectOption({ label: "Bali" });
  await expect(page.getByTestId("result-count")).toHaveText("8 of 48 activities");
  await expect(page.getByTestId("destination-banner")).toContainText("Photo by Niklas Weiss");
  await expect(page).toHaveURL(/destination=bali/);

  // A group of 6 is above the private driver's maximum of 5, so it disappears.
  const driver = "Private driver to waterfalls and rice terraces";
  await expect(card(page, driver)).toBeVisible();
  await page.getByLabel("Group size").fill("6");
  await expect(card(page, driver)).toHaveCount(0);
  await expect(page.getByTestId("result-count")).toHaveText("7 of 48 activities");
  await page.getByLabel("Group size").fill("5");
  await expect(card(page, driver)).toBeVisible();
  await page.getByLabel("Group size").fill("");

  // Free only.
  await page.getByLabel("Free only").check();
  await expect(page.getByTestId("result-count")).toHaveText("2 of 48 activities");
  for (const price of await page.getByTestId("activity-price").allTextContents()) expect(price).toBe("Free");
  await page.getByLabel("Free only").uncheck();

  // Sort by price, cheapest first: free ones lead and the private driver, priced per group, is last for one person.
  await page.getByLabel("Sort by").selectOption({ label: "Price, low to high" });
  const prices = await page.getByTestId("activity-price").allTextContents();
  expect(prices.slice(0, 2)).toEqual(["Free", "Free"]);
  expect(prices[prices.length - 1]).toBe("$650 for the group");

  // Nothing sample is dressed up as a quote, rating or booking.
  const body = await page.locator("main").innerText();
  expect(body).toContain("Sample estimate, not a quote");
  expect(body).not.toMatch(/book now|rating|stars|reviews/i);

  // Save one, reload, still saved.
  const walk = "Temple visit with a local guide";
  const save = page.getByRole("button", { name: `Save: ${walk}` });
  await expect(save).toHaveAttribute("aria-pressed", "false");
  await save.click();
  await expect(page.getByRole("button", { name: `Saved: ${walk}` })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: `Saved: ${walk}` })).toHaveAttribute("aria-pressed", "true");
  // The filters survived in the URL too.
  await expect(page.getByLabel("Destination")).toHaveValue("bali");

  // Saved only shows just that one; clearing brings the rest back.
  await page.getByLabel("Saved only").check();
  await expect(page.getByTestId("result-count")).toHaveText("1 of 48 activities");
  await expect(card(page, walk)).toBeVisible();
  await page.getByLabel("Destination").selectOption({ label: "Tokyo" });
  await expect(page.getByTestId("empty-state")).toContainText("No activities match these filters.");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByTestId("result-count")).toHaveText("48 of 48 activities");

  // Nothing about saving left the device.
  const localKey = await page.evaluate(() => localStorage.getItem("travella.saved-activities.v1"));
  expect(JSON.parse(localKey!)).toEqual(["bali-temple-guide"]);
  await ctx.close();
});

test("in a trip, members suggest and the organizer adds to the budget and itinerary", async ({ browser }) => {
  const org = await createTripAs(browser, "Explorer weekend", "Maya"); // group of 4
  const friend = await joinAs(browser, org.inviteUrl, "Leo");
  await lockMay3to4(org.page);

  // The organizer opens Explore from the trip's Activities tab.
  await openTab(org.page, "Activities");
  await org.page.getByRole("link", { name: "Find activities" }).click();
  await expect(org.page).toHaveURL(/\/explore\?trip=/);
  await expect(org.page.getByTestId("trip-mode-note")).toContainText("add it straight to the trip");
  await org.page.getByLabel("Destination").selectOption({ label: "Lisbon" });

  // The friend opens it too: they can suggest but not add.
  await openTab(friend.page, "Activities");
  await friend.page.getByRole("link", { name: "Find activities" }).click();
  await expect(friend.page.getByTestId("trip-mode-note")).toContainText("The organizer can add it to the trip");
  await friend.page.getByLabel("Destination").selectOption({ label: "Lisbon" });
  const tile = "Tile museum visit";
  await expect(friend.page.getByRole("button", { name: `Add to trip: ${tile}` })).toHaveCount(0);
  await friend.page.getByRole("button", { name: `Suggest to the group: ${tile}` }).click();
  await expect(card(friend.page, tile)).toContainText("Suggested to the group.");
  await expect(friend.page.getByRole("button", { name: `Already suggested: ${tile}` })).toBeDisabled();

  // It is a normal proposal in Places for both, with its sample price line.
  await friend.page.getByRole("link", { name: "Back to the trip" }).click();
  await org.page.getByRole("link", { name: "Back to the trip" }).click();
  await openTab(friend.page, "Activities");
  await openTab(org.page, "Activities");
  for (const p of [friend.page, org.page]) {
    const proposal = p.getByTestId("proposal").filter({ hasText: tile });
    await expect(proposal).toBeVisible();
    await expect(proposal.getByTestId("proposal-catalog-line")).toHaveText("$10 per person · 1 h 30 min · Sample estimate, not a quote");
  }
  await org.page.getByRole("link", { name: "Find activities" }).click();
  await org.page.getByLabel("Destination").selectOption({ label: "Lisbon" });
  await expect(org.page.getByRole("button", { name: `Already suggested: ${tile}` })).toBeDisabled();

  // The organizer adds a per-person activity on a day: the budget line is price x 4.
  const pastry = "Custard tart tasting walk";
  await org.page.getByRole("button", { name: `Add to trip: ${pastry}` }).click();
  const form = org.page.getByRole("form", { name: `Add ${pastry} to the trip` });
  await expect(form).toContainText("Adds $140 to the budget for 4 people (sample estimate).");
  await form.getByLabel(/^Day/).selectOption({ label: "May 3, 2027" });
  await form.getByLabel("Start time").fill("10:30");
  await form.getByRole("button", { name: "Add to trip" }).click();
  await expect(card(org.page, pastry)).toContainText("Added to the budget and to May 3, 2027.");
  await expect(card(org.page, pastry).getByTestId("in-trip-chip")).toHaveText("Already in this trip");

  // A per-group activity: the line equals its price whatever the group size.
  const taxiDay = "Scenic drive to the cape";
  await org.page.getByLabel("Destination").selectOption({ label: "Cape Town" });
  await org.page.getByRole("button", { name: `Add to trip: ${taxiDay}` }).click();
  await org.page.getByRole("form", { name: `Add ${taxiDay} to the trip` }).getByRole("button", { name: "Add to trip" }).click();
  await expect(card(org.page, taxiDay)).toContainText("Added to the budget as a sample estimate.");

  // A second add of the same activity is refused with a friendly message (here from a stale form).
  await org.page.getByRole("button", { name: `Add to trip: ${taxiDay}` }).click();
  await org.page.getByRole("form", { name: `Add ${taxiDay} to the trip` }).getByRole("button", { name: "Add to trip" }).click();
  await expect(card(org.page, taxiDay).getByRole("alert")).toHaveText("That activity is already in this trip.");

  // A free activity adds no budget line, only the itinerary item.
  await org.page.getByLabel("Destination").selectOption({ label: "Lisbon" });
  const picnic = "Riverside park picnic";
  await org.page.getByRole("button", { name: `Add to trip: ${picnic}` }).click();
  const picnicForm = org.page.getByRole("form", { name: `Add ${picnic} to the trip` });
  await expect(picnicForm).toContainText("It's free, so nothing is added to the budget.");
  await expect(picnicForm.getByRole("button", { name: "Add to trip" })).toBeDisabled();
  await picnicForm.getByLabel(/^Day/).selectOption({ label: "May 4, 2027" });
  await picnicForm.getByRole("button", { name: "Add to trip" }).click();
  await expect(card(org.page, picnic)).toContainText("It's free, so there is no budget line.");

  // Back in the trip: budget and itinerary reflect exactly that.
  await org.page.getByRole("link", { name: "Back to the trip" }).click();
  await openTab(org.page, "Budget");
  const budget = org.page.getByRole("region", { name: "Budget", exact: true });
  const lines = budget.getByTestId("budget-item");
  await expect(lines).toHaveCount(2);
  const pastryLine = lines.filter({ hasText: `Activity: ${pastry}` });
  await expect(pastryLine).toContainText("$35.00 per person × 4");
  await expect(pastryLine).toContainText("$140.00");
  await expect(pastryLine).toContainText("Sample estimate from Explore");
  const driveLine = lines.filter({ hasText: `Activity: ${taxiDay}` });
  await expect(driveLine).toContainText("$900.00 per group");
  await expect(lines.filter({ hasText: picnic })).toHaveCount(0);
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Planned\s*\$1,040\.00/);
  await openTab(org.page, "Itinerary");
  await expect(org.page.getByRole("region", { name: /Mon, May 3/ }).getByTestId("itinerary-item").filter({ hasText: pastry })).toContainText("10:30 am");
  await expect(org.page.getByRole("region", { name: /Tue, May 4/ }).getByTestId("itinerary-item").filter({ hasText: picnic })).toBeVisible();

  // The friend sees the same budget live.
  await openTab(friend.page, "Budget");
  await expect(friend.page.getByRole("region", { name: "Budget", exact: true }).getByTestId("budget-item")).toHaveCount(2);

  await org.ctx.close();
  await friend.ctx.close();
});

test("outside a trip the explorer is plain and says so", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/explore?trip=2d3e8f4a-1b2c-4d5e-8f60-123456789abc");
  await expect(page.getByTestId("activity-card").first()).toBeVisible();
  await expect(page.getByText(/browsing activities only/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Suggest to the group/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Add to trip/ })).toHaveCount(0);
  await ctx.close();
});
