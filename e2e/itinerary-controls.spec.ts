import { expect, test, type Locator, type Page } from "@playwright/test";
import { joinAs, lockMay3to4, openTab } from "./helpers";

const TEMPLATE_NOTE = "Suggested replacement from a saved plan (sample estimate)";

/** Walks the four trip builder steps with Lisbon, 4 nights, 4 people, food and culture. */
async function fillPlanner(page: Page) {
  const form = page.getByRole("form", { name: "Trip builder" });
  await form.getByLabel("Budget amount", { exact: true }).fill("6000");
  await form.getByLabel("How many people?").fill("4");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await form.getByLabel("Departure city").fill("Chicago");
  await form.getByLabel("Departure region").selectOption({ label: "North America" });
  await form.getByRole("radio", { name: "I know where" }).check();
  await form.locator("select").filter({ hasText: "Choose a destination" }).selectOption({ label: "Lisbon, Portugal" });
  await form.getByLabel("Nights", { exact: true }).fill("4");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await form.getByLabel("Food", { exact: true }).check();
  await form.getByLabel("Culture", { exact: true }).check();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Show my plans" }).click();
  await expect(page.getByTestId("plan-card")).toHaveCount(3);
}

/** A trip started from the Lisbon balanced plan, dates locked to May 3 to May 4, and the plan applied. */
async function tripFromPlan(browser: import("@playwright/test").Browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/plan");
  await fillPlanner(page);
  await page.getByLabel("Your name (for the trip)").fill("Maya");
  await page.getByTestId("plan-card").filter({ hasText: "Lisbon: Balanced" }).getByRole("button", { name: /^Start a trip with / }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  const inviteUrl = await page.getByTestId("invite-link").inputValue();
  await lockMay3to4(page);
  await openTab(page, "Itinerary");
  const plans = page.getByRole("region", { name: "Plans", exact: true });
  await plans.getByRole("button", { name: "Apply Lisbon: Balanced to trip" }).click();
  await plans.getByRole("button", { name: "Confirm applying Lisbon: Balanced" }).click();
  await expect(plans.getByTestId("plan-applied-notice")).toContainText("Applied:");
  return { ctx, page, inviteUrl };
}

const cents = (text: string) => Number(text.replace(/[^0-9]/g, ""));

/** The planner activities line in the Budget section, in cents (null when there is none). */
async function activitiesEstimate(page: Page): Promise<number | null> {
  // The Budget tab stays mounted (hidden) while the Itinerary tab is open, so read it without switching tabs.
  const line = page.getByTestId("budget-item").filter({ hasText: "Planner estimate: Activities" });
  if ((await line.count()) === 0) return null;
  const m = /\$([\d,]+\.\d{2}) per group/.exec((await line.textContent()) ?? "");
  return m ? cents(m[1]) : null;
}

/** What the compare panel says the difference is, in signed cents. */
async function previewedDelta(compare: Locator): Promise<{ before: number; after: number; delta: number }> {
  const text = await compare.getByTestId("compare-cost").innerText();
  const m = /\$([\d,]+\.\d{2}) now, \$([\d,]+\.\d{2}) suggested \(a difference of ([+-]?)\$([\d,]+\.\d{2})\)/.exec(text);
  expect(m, text).not.toBeNull();
  const delta = cents(m![4]) * (m![3] === "-" ? -1 : 1);
  expect(delta).toBe(cents(m![2]) - cents(m![1]));
  return { before: cents(m![1]), after: cents(m![2]), delta };
}

const titles = async (list: Locator) => (await list.getByTestId("itinerary-item").locator("p.display").allInnerTexts()).map((t) => t.trim());

test("the organizer previews every control, discards, then applies; the budget moves by exactly the previewed difference", async ({ browser }) => {
  const org = await tripFromPlan(browser);
  const page = org.page;
  const day = page.getByRole("region", { name: /Tue, May 4/ });
  const itinerary = page.getByRole("region", { name: "Itinerary", exact: true });

  // Days from the plan show chips; nothing is confirmed yet.
  await expect(day.getByTestId("itinerary-item").first()).toContainText("From a plan");
  const before = await titles(day);
  expect(before.length).toBeGreaterThanOrEqual(3);
  const estimateBefore = await activitiesEstimate(page);
  expect(estimateBefore).not.toBeNull();

  // The day opens only when asked.
  await expect(day.getByRole("button", { name: "Suggest a new day" })).toHaveCount(0);
  await day.getByRole("button", { name: /^Adjust this day/ }).click();
  await expect(day.getByText("Used for this suggestion only. Not saved.")).toBeVisible();
  await expect(day.getByLabel("Only suggest step-free activities")).not.toBeChecked();
  await expect(day.getByLabel("Only suggest low-walking activities")).not.toBeChecked();

  // Every control shows Now and Suggested side by side with the cost difference, and Discard changes nothing.
  const compare = day.getByTestId("day-compare");
  const controls: [string, string][] = [
    ["Suggest a new day", "new day"],
    ["Make this day cheaper", "cheaper"],
    ["More free time", "free time"],
    ["Replace an activity", "replace"],
  ];
  for (const [button] of controls) {
    await day.getByRole("button", { name: button, exact: true }).click();
    await expect(compare).toBeVisible();
    await expect(compare.getByTestId("compare-now")).toContainText("Now");
    await expect(compare.getByTestId("compare-suggested")).toContainText("Suggested");
    await expect(compare.getByTestId("compare-summary")).toContainText(/Kept: \d+/);
    await expect(compare.getByTestId("compare-summary")).toContainText(/Removed: \d+/);
    await expect(compare.getByTestId("compare-summary")).toContainText(/Added: \d+/);
    await previewedDelta(compare);
    await expect(compare).toContainText("Sample estimates, not quotes.");
    // Nothing has been written.
    expect(await titles(day)).toEqual(before);
    await compare.getByRole("button", { name: "Discard" }).click();
    await expect(compare).toHaveCount(0);
    expect(await titles(day)).toEqual(before);
    expect(await activitiesEstimate(page)).toBe(estimateBefore);
  }

  // Apply "Make this day cheaper": it sends only titles, times and activity ids, never the access choices.
  await day.getByRole("button", { name: "Make this day cheaper" }).click();
  const { delta } = await previewedDelta(compare);
  expect(delta).toBeLessThan(0);
  await expect(compare.getByTestId("compare-summary")).toContainText("Removed: 1");
  const request = page.waitForRequest((r) => r.url().includes("/rpc/apply_itinerary_day_change"));
  await compare.getByRole("button", { name: "Apply this change" }).click();
  const sent = JSON.parse((await request).postData() ?? "{}");
  expect(Object.keys(sent).sort()).toEqual(["p_activities_delta_minor", "p_add", "p_day", "p_remove", "p_trip"]);
  expect(sent.p_activities_delta_minor).toBe(delta);
  expect(sent.p_day).toBe("2027-05-04");
  expect(sent.p_remove).toHaveLength(1);
  for (const a of sent.p_add) expect(Object.keys(a).sort()).toEqual(["activityId", "startTime", "title"]);
  expect(JSON.stringify(sent)).not.toMatch(/step|walking|access/i);

  await expect(compare).toHaveCount(0);
  await expect.poll(() => activitiesEstimate(page)).toBe(estimateBefore! + delta);
  const after = await titles(day);
  expect(after).not.toEqual(before);
  // The server wrote the note itself.
  await expect(day.getByTestId("itinerary-item").filter({ hasText: TEMPLATE_NOTE }).first()).toBeVisible();
  await expect(itinerary).not.toContainText("undefined");

  await org.ctx.close();
});

test("confirmed and hand-added items are kept, the access choices narrow the suggestion, and a friend sees it live with disabled controls", async ({ browser }) => {
  const org = await tripFromPlan(browser);
  const page = org.page;
  const day = page.getByRole("region", { name: /Tue, May 4/ });
  const friend = await joinAs(browser, org.inviteUrl, "Leo");
  await openTab(friend.page, "Itinerary");
  const friendDay = friend.page.getByRole("region", { name: /Tue, May 4/ });

  // A hand-made item on the same day.
  await page.getByRole("button", { name: "Add an item on Tue, May 4" }).click();
  await day.getByLabel("Title").fill("Our own dinner");
  await day.getByLabel("Time (optional)").fill("20:30");
  await page.getByRole("button", { name: "Add to day" }).click();
  const hand = day.getByTestId("itinerary-item").filter({ hasText: "Our own dinner" });
  await expect(hand).toBeVisible();
  await expect(hand).not.toContainText("From a plan");

  // Confirm the first planner activity.
  const planned = day.getByTestId("itinerary-item").filter({ hasText: "From a plan" });
  const firstActivity = (await planned.first().locator("p.display").innerText()).trim();
  await day.getByRole("button", { name: `Mark ${firstActivity} as confirmed` }).click();
  const confirmedItem = day.getByTestId("itinerary-item").filter({ hasText: firstActivity });
  await expect(confirmedItem).toContainText("Confirmed");
  await expect(day.getByRole("button", { name: `Edit ${firstActivity}` })).toBeDisabled();
  await expect(day.getByRole("button", { name: `Remove ${firstActivity}` })).toBeDisabled();
  // The friend sees the chip live, and cannot confirm the organizer's items.
  await expect(friendDay.getByTestId("itinerary-item").filter({ hasText: firstActivity })).toContainText("Confirmed", { timeout: 15000 });
  await expect(friendDay.getByRole("button", { name: /^Mark .* as confirmed$/ })).toHaveCount(0);

  // Suggest a new day: both fixed items are listed as Kept, in the preview and after applying.
  await day.getByRole("button", { name: /^Adjust this day/ }).click();
  await day.getByLabel("Only suggest step-free activities").check();
  await day.getByRole("button", { name: "Suggest a new day" }).click();
  const compare = day.getByTestId("day-compare");
  const suggested = compare.getByTestId("compare-suggested").getByTestId("compare-item");
  await expect(suggested.filter({ hasText: firstActivity })).toContainText("Kept");
  await expect(suggested.filter({ hasText: "Our own dinner" })).toContainText("Kept");
  const nowRow = compare.getByTestId("compare-now").getByTestId("compare-item");
  await expect(nowRow.filter({ hasText: firstActivity })).not.toContainText("Removed");
  await expect(nowRow.filter({ hasText: "Our own dinner" })).not.toContainText("Removed");
  await expect(compare).toContainText("Only step-free sample activities were suggested");
  // Changing a choice re-runs the same control.
  await day.getByLabel("Only suggest low-walking activities").check();
  await expect(compare).toBeVisible();
  const estimateBefore = await activitiesEstimate(page);
  const { delta } = await previewedDelta(compare);
  const handTime = await hand.locator("p.tabular-nums").innerText();
  const request = page.waitForRequest((r) => r.url().includes("/rpc/apply_itinerary_day_change"));
  await compare.getByRole("button", { name: "Apply this change" }).click();
  const sent = (await request).postData() ?? "";
  expect(sent).not.toMatch(/step|walking/i);
  await expect(compare).toHaveCount(0);
  await expect.poll(() => activitiesEstimate(page)).toBe(delta === 0 ? estimateBefore : estimateBefore! + delta);

  // Unchanged: the confirmed item, the hand-made item (same time), and still confirmed.
  await expect(day.getByTestId("itinerary-item").filter({ hasText: firstActivity })).toContainText("Confirmed");
  await expect(day.getByTestId("itinerary-item").filter({ hasText: "Our own dinner" }).locator("p.tabular-nums")).toHaveText(handTime);
  await expect(day.getByTestId("itinerary-item").filter({ hasText: "Our own dinner" })).not.toContainText("From a plan");

  // The friend sees the changed day live, but the controls are disabled with the reason.
  await expect(friendDay.getByTestId("itinerary-item").filter({ hasText: "Our own dinner" })).toBeVisible();
  const adjust = friendDay.getByRole("button", { name: /^Adjust this day/ });
  await expect(adjust).toBeDisabled();
  await expect(friendDay.getByText("Only the organizer can change planner items")).toBeVisible();
  await expect(friendDay.getByRole("button", { name: "Suggest a new day" })).toHaveCount(0);

  // Unconfirming makes it editable again.
  await day.getByRole("button", { name: `Mark ${firstActivity} as not confirmed` }).click();
  await expect(day.getByRole("button", { name: `Edit ${firstActivity}` })).toBeEnabled();

  await org.ctx.close();
  await friend.ctx.close();
});

test("a day made by hand, and a trip without a plan, look exactly as before", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill("No plan trip");
  await page.getByLabel("Where to (rough idea is fine)").fill("Lisbon");
  await page.getByLabel("How many people?").fill("4");
  await page.getByLabel("Your name").fill("Maya");
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page.getByTestId("trip-name")).toHaveText("No plan trip");
  await lockMay3to4(page);
  await openTab(page, "Itinerary");
  await page.getByRole("button", { name: "Add an item on Mon, May 3" }).click();
  await page.getByRole("region", { name: "Itinerary", exact: true }).getByLabel("Title").fill("Walk");
  await page.getByRole("button", { name: "Add to day" }).click();
  const day = page.getByRole("region", { name: /Mon, May 3/ });
  await expect(day.getByTestId("itinerary-item")).toContainText("Walk");
  await expect(day.getByRole("button", { name: /^Adjust this day/ })).toHaveCount(0);
  await expect(day.getByText("From a plan")).toHaveCount(0);
  await ctx.close();
});
