import { expect, test } from "@playwright/test";
import { createTripAs, lockMay3to4, openTab } from "./helpers";

test("on a phone, a new trip has its tabs in one row and shows the next step, with dates above the member list", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Polish trip", "Maya");
  await page.setViewportSize({ width: 390, height: 844 });
  const rows = new Set<number>();
  for (const name of ["Overview", "Itinerary", "Activities", "Votes", "Budget", "Bookings"]) {
    rows.add(Math.round((await page.getByRole("tab", { name: new RegExp(`^${name}`) }).boundingBox())!.y));
  }
  expect(rows.size).toBe(1);
  // The last tab is off to the side until it is chosen, then it is brought into view.
  await openTab(page, "Bookings");
  await expect(page.getByRole("tab", { name: /^Bookings/ })).toBeInViewport({ ratio: 0.99 });
  await openTab(page, "Overview");
  await expect(page.getByTestId("next-step")).toContainText("Next: invite your friends, then pick the dates");
  await expect(page.getByRole("link", { name: "Go to the invite link" })).toHaveAttribute("href", "#invite");
  const dates = await page.getByRole("heading", { name: "Dates", exact: true }).boundingBox();
  const members = await page.getByTestId("members").boundingBox();
  expect(dates!.y).toBeLessThan(members!.y);
  await ctx.close();
});

test("My Trips with a trip in it has a button to start another", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Polish trip two", "Maya");
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-list")).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Start a trip" })).toBeVisible();
  await ctx.close();
});

test("the empty My Trips box shows a suitcase that answers the pointer", async ({ page }) => {
  await page.goto("/trips");
  const figure = page.getByTestId("my-trips-empty").locator('[data-hairline="suitcase"]');
  await expect(figure.locator("svg path").first()).toBeAttached();
  const lid = figure.locator("svg path.sil").first();
  const before = await lid.getAttribute("d");
  const box = (await figure.boundingBox())!;
  await page.mouse.move(box.x + (box.width * 235) / 400, box.y + (box.height * 90) / 320);
  await expect.poll(() => lid.getAttribute("d")).not.toBe(before);
});

test("trip screens lead with content and drop finished controls", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Content trip", "Maya");
  await lockMay3to4(page);
  await expect(page.getByRole("button", { name: /^Lock dates/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Go to Activities" }).click();
  await expect(page.getByRole("tab", { name: /^Activities/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /^Activities/ })).toBeFocused();

  await page.getByLabel("What is it?").fill("Alfama walking tour");
  await page.getByRole("button", { name: "Propose" }).click();
  await expect(page.getByTestId("proposal")).toContainText("No votes yet");
  await page.reload();
  await openTab(page, "Activities");
  await expect(page.getByTestId("proposal")).toBeVisible();
  await expect(page.getByLabel("What is it?")).toBeHidden();
  await page.getByRole("button", { name: "Add an idea" }).click();
  await expect(page.getByLabel("What is it?")).toBeVisible();

  await openTab(page, "Budget");
  const budget = page.getByRole("region", { name: "Budget", exact: true });
  await budget.getByLabel("Budget amount").fill("2000");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByLabel("Budget amount")).toBeHidden();
  await expect(budget.getByTestId("budget-category-flights")).toHaveCount(0);
  await budget.getByRole("button", { name: "Edit budget" }).click();
  await expect(budget.getByLabel("Budget amount")).toHaveValue("2000.00");

  await openTab(page, "Bookings");
  await expect(page.getByTestId("bookings-empty").getByRole("link", { name: "Find activities" })).toHaveClass(/btn/);
  await ctx.close();
});

test("on a phone, Explore shows results first and keeps filters behind a button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/explore");
  // Wait for the page itself; until then the filters are "hidden" only because nothing is there yet.
  await expect(page.getByTestId("activity-card").first()).toBeVisible();
  await expect(page.locator("label", { hasText: /^Price/ })).toBeHidden();
  const first = (await page.getByTestId("activity-card").first().boundingBox())!;
  expect(first.y).toBeLessThan(844);
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.locator("label", { hasText: /^Price/ })).toBeVisible();
});

test("an expired invite offers a way onward", async ({ page }) => {
  await page.goto("/join/not-a-real-code");
  await expect(page.getByRole("main").getByRole("link", { name: "Start a trip" })).toBeVisible();
});

test("opened forms take focus, can be closed, and locked dates say how to change them", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Fixes trip", "Maya");
  await lockMay3to4(page);
  await expect(page.getByText("To change them, use Edit trip.")).toBeVisible();

  await openTab(page, "Activities");
  await page.getByLabel("What is it?").fill("Alfama walking tour");
  await page.getByRole("button", { name: "Propose" }).click();
  await expect(page.getByTestId("proposal")).toBeVisible();
  await page.reload();
  await openTab(page, "Activities");
  await page.getByRole("button", { name: "Add an idea" }).click();
  await expect(page.getByLabel("What is it?")).toBeFocused();

  await openTab(page, "Budget");
  const budget = page.getByRole("region", { name: "Budget", exact: true });
  await budget.getByLabel("Budget amount").fill("2000");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByRole("button", { name: "Edit budget" })).toBeFocused();
  await budget.getByRole("button", { name: "Edit budget" }).click();
  await expect(budget.getByLabel("Budget amount")).toBeFocused();
  await budget.getByLabel("Budget amount").fill("9");
  await budget.getByRole("button", { name: "Cancel" }).click();
  await expect(budget.getByLabel("Budget amount")).toBeHidden();
  await expect(budget.getByRole("button", { name: "Edit budget" })).toBeFocused();
  await expect(budget.getByTestId("budget-summary")).toContainText("$2,000.00");

  await openTab(page, "Itinerary");
  const plans = page.getByRole("region", { name: "Plans", exact: true });
  await expect(plans.getByRole("link", { name: "Get plan ideas" })).toHaveCount(0);
  await expect(plans.getByRole("link", { name: "Plan a separate trip" })).toBeVisible();
  await ctx.close();
});

test("on a phone, Explore says how many filters are on and can clear them", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/explore?destination=lisbon");
  await expect(page.getByRole("button", { name: "Filters (1)" })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
  await expect(page.getByTestId("result-count")).toContainText("48 of 48");
  await expect(page.getByTestId("result-count")).toBeFocused();
});

test("the destination form keeps optional questions folded away", async ({ page }) => {
  await page.goto("/destinations");
  const form = page.getByRole("form", { name: "Destination finder" });
  await expect(form.getByLabel("Departure region")).toBeVisible();
  await expect(form.getByLabel("Month (optional)")).toBeHidden();
  await form.getByText("More about what you like").click();
  await form.getByLabel("Food", { exact: true }).check();
  await form.getByText("More about what you like").click();
  await expect(form.getByText("More about what you like")).toContainText("1 chosen");
});

test("a new trip shows no rows of zeros", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Quiet trip", "Maya");
  await openTab(page, "Budget");
  const main = page.getByRole("main");
  const budget = page.getByRole("region", { name: "Budget", exact: true });
  await expect(budget.getByTestId("budget-dashboard")).toContainText("Totals appear here");
  await expect(main.getByText("$0.00")).toHaveCount(0);
  await expect(main.getByText("is settled up")).toHaveCount(0);
  await budget.getByLabel("Budget amount").fill("2000");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Remaining\s*\$2,000\.00/);
  await expect(main.getByText("$0.00")).toHaveCount(0);
  await ctx.close();
});

test("the empty destination results show a signpost that answers the pointer, then give way to results", async ({ page }) => {
  await page.goto("/destinations");
  const sign = page.locator('[data-hairline="signpost"]');
  await expect(sign.locator("svg path.hi")).toHaveCount(1);
  await expect(sign).toHaveAttribute("aria-hidden", "true");
  const before = await sign.locator("svg").innerHTML();
  await sign.scrollIntoViewIfNeeded();
  const box = (await sign.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6);
  await expect.poll(() => sign.locator("svg").innerHTML()).not.toBe(before);
  const form = page.getByRole("form", { name: "Destination finder" });
  await form.getByLabel("Budget amount", { exact: true }).fill("6000");
  await form.getByLabel("How many people?").fill("4");
  await form.getByLabel("Nights", { exact: true }).fill("4");
  await form.getByLabel("Departure region").selectOption({ label: "Europe" });
  await form.getByRole("button", { name: "Find destinations" }).click();
  await expect(page.getByTestId("finder-row").first()).toBeVisible();
  await expect(sign).toHaveCount(0);
});
