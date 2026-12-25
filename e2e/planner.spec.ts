import { expect, test, type Page } from "@playwright/test";
import { generatePlans } from "../src/lib/planner";
import { joinAs, lockMay3to4, openTab } from "./helpers";

const DIET = /vegetarian|vegan|halal|kosher|gluten|allerg/i;

/** The honest numbers the planner will produce for Lisbon, 4 nights, 4 people, so the test never guesses. */
function lisbon(budgetDollars: number) {
  return generatePlans({
    budgetMinor: budgetDollars * 100,
    budgetMode: "total",
    people: 4,
    departureCity: "Chicago",
    departureRegion: "north_america",
    destinationMode: "known",
    destinationId: "lisbon",
    nights: 4,
    startDate: null,
    interests: ["food", "culture"],
    style: "balanced",
    accommodation: "no_preference",
    includeFlights: true,
    dietary: [],
    accessibility: [],
  }).plans;
}

type Answers = { budget: string; dietary?: string[]; includeReminders?: boolean };

/** Walks the four steps with Lisbon, 4 nights, 4 people, food and culture. */
async function fillPlanner(page: Page, a: Answers) {
  const form = page.getByRole("form", { name: "Trip builder" });
  await form.getByLabel("Budget amount", { exact: true }).fill(a.budget);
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
  for (const d of a.dietary ?? []) await form.getByLabel(d, { exact: true }).check();
  if (a.includeReminders) await form.getByLabel("Include these reminders in the plan I save").check();
  await page.getByRole("button", { name: "Show my plans" }).click();
  await expect(page.getByTestId("plan-card")).toHaveCount(3);
}

test("the home page and the header both lead to the trip builder", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Plan a trip with ideas" }).click();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByRole("heading", { name: "Plan a trip", level: 1 })).toBeVisible();
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plan a trip", exact: true }).click();
  await expect(page).toHaveURL(/\/plan$/);
});

test("steps validate, Back keeps answers, and pick-for-us gives three labelled sample plans", async ({ page }) => {
  await page.goto("/plan");
  const steps = page.getByRole("list", { name: "Steps" });
  const form = page.getByRole("form", { name: "Trip builder" });
  await expect(steps.getByRole("listitem").filter({ hasText: "Budget and group" })).toHaveAttribute("aria-current", "step");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("Enter your budget");
  await expect(form.getByRole("alert")).toContainText("Group size");
  await form.getByLabel("Budget amount", { exact: true }).fill("6000");
  await form.getByLabel("How many people?").fill("4");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(steps.getByRole("listitem").filter({ hasText: "Where and when" })).toHaveAttribute("aria-current", "step");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("city you are leaving from");
  await form.getByLabel("Departure city").fill("Chicago");
  await form.getByLabel("Departure region").selectOption({ label: "North America" });
  await form.getByLabel("Nights", { exact: true }).fill("4");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(form.getByLabel("Budget amount", { exact: true })).toHaveValue("6000");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(form.getByLabel("Departure city")).toHaveValue("Chicago");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  // The Needs step explains plainly what is saved, and the reminders box starts off.
  await expect(page.getByText("which everyone in the trip can see")).toBeVisible();
  await expect(form.getByLabel("Include these reminders in the plan I save")).not.toBeChecked();
  await page.getByRole("button", { name: "Show my plans" }).click();
  const cards = page.getByTestId("plan-card");
  await expect(cards).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await expect(cards.nth(i)).toContainText("Sample estimate, not a quote.");
    await expect(cards.nth(i).getByTestId("plan-line-other")).toContainText("$0.00");
  }
  const html = await page.content();
  expect(html).not.toMatch(/href="https?:/);
  expect(html).not.toMatch(/verified|rating|★/i);
  // No plan is saved anywhere until a trip is started.
  await page.getByRole("button", { name: "Change my answers" }).first().click();
  await expect(steps.getByRole("listitem").filter({ hasText: "Budget and group" })).toHaveAttribute("aria-current", "step");
});

test("a visitor starts a trip from a plan with reminders off; nothing about their needs is saved; the organizer applies it safely", async ({ browser }) => {
  const [lean, balanced] = lisbon(10000);
  const budget = String(Math.ceil(lean.totalMinor / 100)); // only the lean plan fits
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/plan");
  await fillPlanner(page, { budget, dietary: ["Vegetarian"] });

  await expect(page.getByTestId("plan-fit").filter({ hasText: "Fits your budget" })).toHaveCount(1);
  await expect(page.getByTestId("plan-fit").filter({ hasText: "Over budget by" })).toHaveCount(2);
  const over = balanced.totalMinor - Number(budget) * 100;
  await expect(page.getByTestId("plan-card").filter({ hasText: "Lisbon: Balanced" }).getByTestId("plan-fit")).toContainText(`Over budget by $${(over / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`);
  await expect(page.getByTestId("plan-sharing-note")).toContainText("They will not be saved to the trip");

  // The plan SHOWN keeps the full detail, including the food reminder.
  const card = page.getByTestId("plan-card").filter({ hasText: "Lisbon: Balanced" });
  await card.getByText("Day-by-day itinerary").click();
  await expect(card.getByTestId("plan-day")).toHaveCount(5);
  await expect(card.getByTestId("plan-day").first()).toContainText("Arrive in Lisbon");
  await expect(card.getByTestId("plan-day").nth(1)).toContainText(/Food: look for vegetarian options/);

  // Starting a trip needs a name.
  await card.getByRole("button", { name: /^Start a trip with / }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("Add your name");
  await page.getByLabel("Your name (for the trip)").fill("Maya");
  const saveRequest = page.waitForRequest((r) => r.url().includes("/rpc/save_plan_proposals"));
  await card.getByRole("button", { name: /^Start a trip with / }).click();
  const sent = (await saveRequest).postData() ?? "";
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  // What was SENT carries no dietary wording, no meal reminders and no departure city.
  expect(sent).toContain("Lisbon: Balanced");
  expect(sent).not.toMatch(DIET);
  expect(sent).not.toContain("meal_note");
  expect(sent).not.toContain("Chicago");
  await expect(page.getByTestId("trip-name")).toHaveText("Lisbon: Balanced");
  const inviteUrl = await page.getByTestId("invite-link").inputValue();

  await openTab(page, "Itinerary");
  const plans = page.getByRole("region", { name: "Plans", exact: true });
  const proposal = plans.getByTestId("plan-proposal");
  await expect(proposal).toHaveCount(1);
  await expect(proposal).toContainText("Sample estimate");
  await expect(proposal.getByTestId("plan-status")).toContainText("Proposed");
  await proposal.getByText("Day-by-day itinerary").click();
  await expect(proposal.getByTestId("plan-written-note")).toContainText('From the plan "Lisbon: Balanced" saved by Maya (sample estimate)');
  await expect(proposal.getByTestId("plan-day")).toHaveCount(5);
  // The saved plan has no dietary wording anywhere on the page, and what the database returns has none either.
  await proposal.getByText("Costs and assumptions").click();
  await expect(plans).not.toContainText(DIET);
  await expect(plans).not.toContainText("Food: look for");
  await expect(plans).not.toContainText("check each place before you go");
  const bodies: string[] = [];
  await page.route("**/rest/v1/plan_proposals*", async (route) => {
    const res = await route.fetch();
    bodies.push(await res.text());
    await route.fulfill({ response: res });
  });
  await page.reload();
  await expect(page.getByRole("region", { name: "Plans", exact: true }).getByTestId("plan-proposal")).toHaveCount(1);
  const body = bodies.join("\n");
  expect(body).toContain("Lisbon: Balanced");
  expect(body).not.toMatch(DIET);
  expect(body).not.toContain("meal_note");
  await page.unroute("**/rest/v1/plan_proposals*");

  // A friend sees it, with no way to apply or dismiss it, and no dietary wording either.
  const friend = await joinAs(browser, inviteUrl, "Leo");
  await openTab(friend.page, "Itinerary");
  const friendPlans = friend.page.getByRole("region", { name: "Plans", exact: true });
  await expect(friendPlans.getByTestId("plan-proposal")).toContainText("Lisbon: Balanced");
  await expect(friendPlans.getByRole("button", { name: /^Apply / })).toHaveCount(0);
  await expect(friendPlans.getByRole("button", { name: /^Dismiss / })).toHaveCount(0);
  await expect(friendPlans.getByRole("button", { name: /Clear dismissed/ })).toHaveCount(0);
  await expect(friendPlans).not.toContainText(DIET);

  // Locked dates, then apply. The budget is set only because the organizer ticked the box and sees the amount.
  const orgPlans = page.getByRole("region", { name: "Plans", exact: true });
  await lockMay3to4(page);
  await openTab(page, "Itinerary");
  await orgPlans.getByRole("button", { name: "Apply Lisbon: Balanced to trip" }).click();
  const panel = orgPlans.getByRole("group", { name: "Apply Lisbon: Balanced?" });
  await expect(panel).toContainText("budget estimates");
  await expect(panel).toContainText("Nothing you already entered is changed or removed");
  await expect(panel).toContainText("outside them will be left out");
  await panel.getByLabel("Also set the trip budget").check();
  await expect(panel.getByLabel("Trip budget amount (USD)")).toHaveValue(`${Number(budget).toLocaleString("en-US", { minimumFractionDigits: 2, useGrouping: false })}`);
  await expect(panel.getByLabel("Trip budget is")).toHaveValue("total");
  await panel.getByRole("button", { name: "Confirm applying Lisbon: Balanced" }).click();
  await expect(orgPlans.getByTestId("plan-applied-notice")).toContainText("Applied:");
  await expect(orgPlans.getByTestId("plan-status")).toContainText("Applied");

  // Budget: planner estimates are labelled as estimates. Itinerary: items carry the server's fixed note.
  await openTab(page, "Budget");
  const orgBudget = page.getByRole("region", { name: "Budget", exact: true });
  await expect(orgBudget.getByTestId("budget-summary")).toContainText(`$${Number(budget).toLocaleString("en-US")}.00`);
  const flights = orgBudget.getByTestId("budget-item").filter({ hasText: "Planner estimate: Flights" });
  await expect(flights).toBeVisible();
  await expect(flights).toContainText("Sample estimate from a plan");
  await openTab(page, "Itinerary");
  const itinerary = page.getByRole("region", { name: "Itinerary", exact: true });
  expect(await itinerary.getByTestId("itinerary-item").count()).toBeGreaterThan(0);
  await expect(itinerary.getByText('From the plan "Lisbon: Balanced" saved by Maya (sample estimate)').first()).toBeVisible();
  await expect(itinerary).not.toContainText(DIET);

  // Applying again is impossible, and the friend sees it applied live.
  await expect(orgPlans.getByRole("button", { name: /^Apply / })).toHaveCount(0);
  await expect(friendPlans.getByTestId("plan-status")).toContainText("Applied", { timeout: 15000 });
  await openTab(friend.page, "Budget");
  await expect(friend.page.getByRole("region", { name: "Budget", exact: true }).getByTestId("budget-item").filter({ hasText: "Planner estimate: Flights" })).toBeVisible();

  await ctx.close();
  await friend.ctx.close();
});

test("with the reminders box ticked, the food reminder is saved in the plan", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/plan");
  await fillPlanner(page, { budget: "6000", dietary: ["Vegetarian"], includeReminders: true });
  await expect(page.getByTestId("plan-sharing-note")).toContainText("everyone in the trip can see");
  const card = page.getByTestId("plan-card").filter({ hasText: "Lisbon: Balanced" });
  await page.getByLabel("Your name (for the trip)").fill("Maya");
  const saveRequest = page.waitForRequest((r) => r.url().includes("/rpc/save_plan_proposals"));
  await card.getByRole("button", { name: /^Start a trip with / }).click();
  const sent = (await saveRequest).postData() ?? "";
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await openTab(page, "Itinerary");
  expect(sent).toMatch(/vegetarian options/);
  // Even then the saved answers (preferences) carry no dietary values.
  expect(sent).not.toMatch(/"dietary"/);
  const proposal = page.getByRole("region", { name: "Plans", exact: true }).getByTestId("plan-proposal");
  await proposal.getByText("Day-by-day itinerary").click();
  await expect(proposal.getByTestId("plan-day").nth(1)).toContainText("Food: look for vegetarian options");
  await expect(proposal.getByTestId("plan-day").nth(1)).toContainText("(plan only)");
  await ctx.close();
});

test("the organizer can dismiss a plan and clear dismissed plans", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/plan");
  await fillPlanner(page, { budget: "6000" });
  await page.getByLabel("Your name (for the trip)").fill("Maya");
  await page.getByTestId("plan-card").filter({ hasText: "Lisbon: Lean" }).getByRole("button", { name: /^Start a trip with / }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await openTab(page, "Itinerary");
  const plans = page.getByRole("region", { name: "Plans", exact: true });
  await expect(plans.getByRole("button", { name: /Clear dismissed/ })).toHaveCount(0);
  await plans.getByRole("button", { name: "Dismiss Lisbon: Lean", exact: true }).click();
  await plans.getByRole("button", { name: "Confirm dismissing Lisbon: Lean" }).click();
  await expect(plans.getByTestId("plan-proposal")).toHaveCount(0);
  await expect(plans.getByText("No plans yet")).toBeVisible();
  await plans.getByRole("button", { name: "Clear dismissed plans (1)" }).click();
  await plans.getByRole("button", { name: "Confirm clearing dismissed plans" }).click();
  await expect(plans.getByRole("button", { name: /Clear dismissed/ })).toHaveCount(0);
  await ctx.close();
});
