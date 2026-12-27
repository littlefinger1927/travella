import { expect, test, type Page } from "@playwright/test";
import { cheapestReachable, describeReach, generatePlans, suggestSavings, type PlannerInput } from "../src/lib/planner";
import { formatMoney } from "../src/lib/money";
import { openTab } from "./helpers";

test.use({ actionTimeout: 10_000 });

const usd = (minor: number) => formatMoney(minor, "USD");

/** Walks the four steps of the trip builder with pick-for-us, leaving from North America. */
async function planPickForUs(page: Page, a: { budget: string; people: string; nights: string }) {
  await page.goto("/plan");
  const form = page.getByRole("form", { name: "Trip builder" });
  await form.getByLabel("Budget amount", { exact: true }).fill(a.budget);
  await form.getByLabel("How many people?").fill(a.people);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await form.getByLabel("Departure city").fill("Chicago");
  await form.getByLabel("Departure region").selectOption({ label: "North America" });
  await form.getByLabel("Nights", { exact: true }).fill(a.nights);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Show my plans" }).click();
  await expect(page.getByTestId("plan-card")).toHaveCount(3);
}

const noPageOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("the finder lists the sample destinations and opens the planner prefilled with plain answers only", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Find a destination" }).click();
  await expect(page).toHaveURL(/\/destinations$/);
  const form = page.getByRole("form", { name: "Destination finder" });
  await form.getByRole("button", { name: "Find destinations" }).click();
  await expect(form.getByRole("alert")).toContainText("Enter your budget");

  await form.getByLabel("Budget amount", { exact: true }).fill("6000");
  await form.getByLabel("How many people?").fill("4");
  await form.getByLabel("Nights", { exact: true }).fill("4");
  await form.getByLabel("Departure region").selectOption({ label: "North America" });
  await form.getByText("More about what you like").click();
  await form.getByLabel("Month (optional)").selectOption({ label: "July" });
  await form.getByLabel("Food", { exact: true }).check();
  await form.getByLabel("Culture", { exact: true }).check();
  await form.getByLabel("Step-free access").check();
  await form.getByRole("button", { name: "Find destinations" }).click();

  const rows = page.getByTestId("finder-row");
  await expect(rows.filter({ visible: true }).first()).toBeVisible();
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThanOrEqual(6);
  await expect(page.getByTestId("finder-preliminary")).toHaveText("Preliminary, based on sample data");
  await expect(page.getByRole("main")).toContainText("only have 6 sample destinations");
  await expect(page.getByRole("main")).toContainText("General guidance from usual best months, not a forecast");
  // Every row says its fit in words and carries both cost numbers.
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i);
    await expect(row.getByTestId("finder-fit")).toContainText(/Strong fit|Possible fit|A stretch|Out of reach/);
    await expect(row.getByTestId("finder-travel")).toContainText("$");
    await expect(row.getByTestId("finder-onsite")).toContainText("$");
    await expect(row).toContainText("Sample estimate");
  }
  // July is in Bali's usual best months and not in Lisbon's.
  await expect(rows.filter({ hasText: "Bali" }).getByTestId("finder-season")).toHaveText("Good time");
  await expect(rows.filter({ hasText: "Lisbon" }).getByTestId("finder-season")).toHaveText("Off-peak");

  // The link carries plain answers only, never the access filter, and nothing is stored.
  const link = rows.filter({ hasText: "Lisbon" }).getByRole("link", { name: "Plan this destination: Lisbon" });
  const href = (await link.getAttribute("href"))!;
  expect(href).toContain("dest=lisbon");
  expect(href).not.toMatch(/access|step|walking|diet|vegan/i);
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  expect(stored).not.toMatch(/step_free|Step-free|limited_walking/);
  await link.click();

  await expect(page).toHaveURL(/\/plan\?/);
  expect(new URL(page.url()).search).not.toMatch(/access|step|walking|diet|vegan/i);
  await expect(page.getByTestId("plan-prefilled")).toBeVisible();
  const planForm = page.getByRole("form", { name: "Trip builder" });
  await expect(planForm.getByLabel("Budget amount", { exact: true })).toHaveValue("6000.00");
  await expect(planForm.getByLabel("How many people?")).toHaveValue("4");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(planForm.getByLabel("Departure region")).toHaveValue("north_america");
  await expect(planForm.getByRole("radio", { name: "I know where" })).toBeChecked();
  await expect(planForm.getByLabel("Nights", { exact: true })).toHaveValue("4");
  await planForm.getByLabel("Departure city").fill("Chicago");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(planForm.getByLabel("Food", { exact: true })).toBeChecked();
  await expect(planForm.getByLabel("Culture", { exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  // Access needs were not carried over.
  await expect(planForm.getByLabel("Step-free access")).not.toBeChecked();
  await page.getByRole("button", { name: "Show my plans" }).click();
  await expect(page.getByTestId("plan-card")).toHaveCount(3);
  await expect(page.getByTestId("plan-card").first()).toContainText("Lisbon");
});

test("two or three plans can be ticked and compared in a table; comparing applies nothing", async ({ page }) => {
  await planPickForUs(page, { budget: "6000", people: "4", nights: "4" });
  const cards = page.getByTestId("plan-card");
  await expect(page.getByTestId("compare-bar")).toHaveCount(0);
  await cards.nth(0).getByRole("checkbox", { name: /^Compare / }).check();
  await expect(page.getByTestId("compare-bar")).toHaveCount(0); // needs two
  await cards.nth(1).getByRole("checkbox", { name: /^Compare / }).check();
  const bar = page.getByTestId("compare-bar");
  await expect(bar).toContainText("Compare 2 plans");
  await bar.getByRole("button", { name: "Compare 2 plans" }).click();

  const table = page.getByTestId("compare-table");
  await expect(table).toBeVisible();
  await expect(table.getByRole("columnheader")).toHaveCount(3); // the corner plus two plans
  await expect(table.getByRole("rowheader", { name: /^Cost per person/ })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: /^Accommodation/ })).toBeVisible();
  await expect(page.getByTestId("compare-row-total")).toContainText("Lowest");
  await expect(page.getByTestId("compare-differences").getByRole("listitem")).not.toHaveCount(0);
  expect(await page.getByTestId("compare-differences").getByRole("listitem").count()).toBeLessThanOrEqual(4);
  await expect(page.getByTestId("plan-compare")).toContainText("Sample estimate, not a quote.");
  // The region that holds the table can be reached by keyboard.
  await page.getByRole("region", { name: /Plan comparison table/ }).focus();
  await expect(page.getByRole("region", { name: /Plan comparison table/ })).toBeFocused();

  await cards.nth(2).getByRole("checkbox", { name: /^Compare / }).check();
  await expect(table.getByRole("columnheader")).toHaveCount(4);
  await expect(bar).toContainText("Compare 3 plans");
  // Nothing was applied: the page is still the results, no trip was started.
  await expect(page).toHaveURL(/\/plan$/);
  await page.getByRole("button", { name: "Close comparison" }).click();
  await expect(page.getByTestId("plan-compare")).toHaveCount(0);
});

test("on a phone the table scrolls inside its own region and the page never scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await planPickForUs(page, { budget: "6000", people: "4", nights: "4" });
  expect(await noPageOverflow(page)).toBe(true);
  const cards = page.getByTestId("plan-card");
  for (let i = 0; i < 3; i++) await cards.nth(i).getByRole("checkbox", { name: /^Compare / }).check();
  await page.getByTestId("compare-bar").getByRole("button", { name: "Compare 3 plans" }).click();
  await expect(page.getByTestId("compare-table")).toBeVisible();
  expect(await noPageOverflow(page)).toBe(true);
  const region = page.getByRole("region", { name: /Plan comparison table/ });
  const scrolls = await region.evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(scrolls).toBe(true);

  await page.goto("/destinations");
  expect(await noPageOverflow(page)).toBe(true);
  const form = page.getByRole("form", { name: "Destination finder" });
  await form.getByLabel("Budget amount", { exact: true }).fill("6000");
  await form.getByLabel("How many people?").fill("4");
  await form.getByLabel("Nights", { exact: true }).fill("4");
  await form.getByLabel("Departure region").selectOption({ label: "Europe" });
  await form.getByRole("button", { name: "Find destinations" }).click();
  await expect(page.getByTestId("finder-row").first()).toBeVisible();
  expect(await noPageOverflow(page)).toBe(true);
});

test("when every plan is over budget the optimizer is shown first, nothing changes until chosen, and the choice can be undone", async ({ page }) => {
  await planPickForUs(page, { budget: "3000", people: "4", nights: "5" });
  const answers: PlannerInput = {
    budgetMinor: 300000,
    budgetMode: "total",
    people: 4,
    departureCity: "Chicago",
    departureRegion: "north_america",
    destinationMode: "pick_for_us",
    destinationId: null,
    nights: 5,
    startDate: null,
    interests: [],
    style: "balanced",
    accommodation: "no_preference",
    includeFlights: true,
    dietary: [],
    accessibility: [],
  };
  const plans = generatePlans(answers).plans;
  expect(plans.every((p) => !p.fitsBudget)).toBe(true);

  const banner = page.getByTestId("all-over-budget");
  await expect(banner).toBeVisible();
  const reaches = plans.map((p) => ({ p, r: cheapestReachable(answers, p) }));
  const best = reaches.reduce((a, b) => (b.r.totalMinor < a.r.totalMinor ? b : a));
  await expect(banner).toContainText(usd(best.r.totalMinor));
  await expect(banner).toContainText(describeReach(best.r, best.p.budgetTotalMinor));
  // The optimizer is open on every card without a click.
  await expect(page.getByTestId("optimizer")).toHaveCount(3);
  await expect(page.getByTestId("optimizer-reach").first()).toBeVisible();

  const first = plans[0];
  const card = page.getByTestId("plan-card").first();
  await expect(card.getByTestId("plan-total")).toHaveText(`${usd(first.totalMinor)} in total`);
  const list = suggestSavings(answers, first);
  const night = list.find((s) => s.id === "one-fewer-night")!;
  const style = list.find((s) => s.id === "style-down")!;
  const tick = (id: string) => card.getByTestId(`suggestion-${id}`);

  // Choosing shows before and after; the card itself has not changed yet.
  await expect(card.getByTestId("optimizer-effect")).toContainText("Tick one or more cuts");
  await tick("one-fewer-night").check();
  await expect(card.getByTestId("optimizer-after")).toContainText(usd(night.newTotalMinor));
  await expect(card.getByTestId("plan-total")).toHaveText(`${usd(first.totalMinor)} in total`);
  await tick("style-down").check();
  const { applySuggestions } = await import("../src/lib/planner");
  const combined = applySuggestions(answers, first, [night, style])!;
  expect(combined.savingsMinor).toBeLessThan(night.savingsMinor + style.savingsMinor);
  await expect(card.getByTestId("optimizer-after")).toContainText(usd(combined.afterTotalMinor));
  await expect(card.getByTestId("optimizer-effect")).toContainText("not added up");

  // Using the plan replaces the card's content, and Undo restores the original.
  await card.getByRole("button", { name: "Use this plan" }).click();
  await expect(card.getByTestId("optimizer-applied")).toBeVisible();
  await expect(card.getByTestId("plan-total")).toHaveText(`${usd(combined.afterTotalMinor)} in total`);
  await expect(page.getByTestId("plan-card").nth(1).getByTestId("plan-total")).toHaveText(`${usd(plans[1].totalMinor)} in total`);
  await card.getByRole("button", { name: "Undo and go back to the original" }).click();
  await expect(card.getByTestId("plan-total")).toHaveText(`${usd(first.totalMinor)} in total`);
  await expect(card.getByTestId("optimizer-applied")).toHaveCount(0);
});

test("the no-flights suggestion says plainly that flights are then on the group", async ({ page }) => {
  await planPickForUs(page, { budget: "3000", people: "4", nights: "5" });
  const card = page.getByTestId("plan-card").first();
  await card.getByTestId("suggestion-no-flights").check();
  await expect(card.getByTestId("optimizer-effect")).toContainText("Flights are not included in this plan. Your group books and pays for them.");
  await expect(card.getByTestId("plan-line-flights")).not.toContainText("$0.00"); // not applied yet
});

test("a plan that already fits shows no optimizer", async ({ page }) => {
  await planPickForUs(page, { budget: "100000", people: "2", nights: "3" });
  await expect(page.getByTestId("optimizer")).toHaveCount(0);
  await expect(page.getByTestId("all-over-budget")).toHaveCount(0);
});

test("on a trip, up to three proposed plans can be compared with their votes, and a fourth is refused", async ({ browser }) => {
  test.setTimeout(120_000);
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // The variables may already be set.
  }
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/plan");
  const form = page.getByRole("form", { name: "Trip builder" });
  await form.getByLabel("Budget amount", { exact: true }).fill("10000");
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
  await page.getByLabel("Your name (for the trip)").fill("Maya");
  await page.getByTestId("plan-card").filter({ hasText: "Lisbon: Balanced" }).getByRole("button", { name: /^Start a trip with / }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  const inviteUrl = await page.getByTestId("invite-link").inputValue();
  const code = inviteUrl.split("/").pop()!;

  // A second member (a plain API client) saves three more plans to the trip.
  const { guest } = await import("../tests/rls/helpers");
  const friend = await guest();
  expect((await friend.rpc("join_trip", { p_code: code, p_display_name: "Leo" })).error).toBeNull();
  const more = generatePlans({
    budgetMinor: 1_000_000,
    budgetMode: "total",
    people: 4,
    departureCity: "Chicago",
    departureRegion: "north_america",
    destinationMode: "known",
    destinationId: "bali",
    nights: 4,
    startDate: null,
    interests: ["food", "culture"],
    style: "balanced",
    accommodation: "no_preference",
    includeFlights: true,
    dietary: [],
    accessibility: [],
  }).plans;
  const saved = await friend.rpc("save_plan_proposals", { p_trip: page.url().split("/").pop()!, p_preferences: null, p_plans: more });
  expect(saved.error).toBeNull();
  await page.reload();
  await openTab(page, "Itinerary");

  const plans = page.getByRole("region", { name: "Plans", exact: true });
  await expect(plans.getByTestId("plan-proposal")).toHaveCount(4);
  await plans.getByRole("button", { name: "Vote interested on Lisbon: Balanced" }).click();

  const tick = (title: string) => plans.getByRole("checkbox", { name: `Compare ${title}` });
  await tick("Lisbon: Balanced").check();
  await tick("Bali: Lean").check();
  await tick("Bali: Balanced").check();
  await expect(plans.getByTestId("compare-bar")).toContainText("Compare 3 plans");
  // A fourth is refused with a friendly message and stays unticked.
  await tick("Bali: Comfortable").check({ force: true }).catch(() => undefined);
  await expect(tick("Bali: Comfortable")).not.toBeChecked();
  await expect(plans.getByRole("status").filter({ hasText: "up to three plans" })).toBeVisible();

  await plans.getByRole("button", { name: "Compare 3 plans" }).click();
  const table = plans.getByTestId("compare-table");
  await expect(table.getByRole("columnheader")).toHaveCount(4);
  await expect(plans.getByTestId("compare-row-votes")).toContainText("1 interested, 0 maybe, 0 skip");
  await expect(plans.getByTestId("compare-row-votes")).toContainText("No votes yet");
  // Nothing was applied by comparing.
  await expect(plans.getByTestId("plan-status").filter({ hasText: "Applied" })).toHaveCount(0);

  // Unticking one makes room again.
  await tick("Bali: Lean").uncheck();
  await tick("Bali: Comfortable").check();
  await expect(tick("Bali: Comfortable")).toBeChecked();
});

test("a plan adjusted with the optimizer can start a trip, and the trip holds the adjusted plan", async ({ page }) => {
  await planPickForUs(page, { budget: "3000", people: "4", nights: "5" });
  const card = page.getByTestId("plan-card").first();
  await card.getByTestId("suggestion-one-fewer-night").check();
  await card.getByTestId("suggestion-leaner-pace").check();
  const after = await card.getByTestId("optimizer-after").innerText();
  await card.getByRole("button", { name: "Use this plan" }).click();
  const total = (await card.getByTestId("plan-total").innerText()).replace(" in total", "");
  expect(after).toContain(total);
  await page.getByLabel("Your name (for the trip)").fill("Maya");
  await card.getByRole("button", { name: /^Start a trip with / }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  await openTab(page, "Itinerary");
  const proposal = page.getByRole("region", { name: "Plans", exact: true }).getByTestId("plan-proposal");
  await expect(proposal).toHaveCount(1);
  await expect(proposal).toContainText(total);
  await expect(proposal).toContainText("4 nights");
});
