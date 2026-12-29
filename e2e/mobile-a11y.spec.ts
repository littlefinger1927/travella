import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createTripAs, joinAs, lockMay3to4, openTab, type TripTabName, openAddForm } from "./helpers";

test.use({ actionTimeout: 10_000 });

const TABS: TripTabName[] = ["Overview", "Itinerary", "Activities", "Votes", "Budget", "Bookings"];
const STATIC_ROUTES = ["/", "/plan", "/destinations", "/explore", "/credits", "/trips", "/trips/new", "/account", "/join/not-a-real-code", "/no-such-page"];

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${label}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

/** A trip with dates locked, a proposal, a budget and an expense, so the tabs hold real content. */
async function richTrip(browser: import("@playwright/test").Browser) {
  const org = await createTripAs(browser, "Checks trip", "Maya");
  const friend = await joinAs(browser, org.inviteUrl, "Leo");
  await lockMay3to4(org.page);
  await openTab(org.page, "Activities");
  await org.page.getByLabel("What is it?").fill("Alfama walking tour");
  await org.page.getByRole("button", { name: "Propose" }).click();
  await expect(org.page.getByTestId("proposal")).toContainText("Alfama walking tour");
  await openTab(org.page, "Budget");
  const budget = org.page.getByRole("region", { name: "Budget", exact: true });
  await budget.getByLabel("Budget amount").fill("2000");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByTestId("budget-summary")).toContainText("$2,000.00");
  const exp = org.page.getByRole("region", { name: "Expenses", exact: true });
  await openAddForm(exp, "expense");
  await exp.getByLabel("What was it for?").fill("Dinner");
  await exp.getByLabel("Amount").fill("90");
  await exp.getByRole("button", { name: "Add expense" }).click();
  await expect(exp.getByTestId("expense")).toContainText("Dinner");
  await openTab(org.page, "Overview");
  return { org, friend };
}

test.describe("phone width (390px)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("every route and every trip tab fits the screen, and nav and tabs work", async ({ browser, page }) => {
    test.setTimeout(240_000);
    for (const path of STATIC_ROUTES) {
      await page.goto(path);
      await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
      expect(await noOverflow(page), `${path} scrolls sideways`).toBe(true);
    }

    // The nav: three links, each at least 44px tall, current page marked.
    await page.goto("/trips");
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const name of ["My Trips", "Plan a trip", "Explore", "Sign in"]) {
      const box = await nav.getByRole("link", { name }).boundingBox();
      expect(box!.height, name).toBeGreaterThanOrEqual(44);
    }
    await expect(nav.getByRole("link", { name: "My Trips" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Explore" }).click();
    await expect(page).toHaveURL(/\/explore/);
    await expect(nav.getByRole("link", { name: "Explore" })).toHaveAttribute("aria-current", "page");

    const { org, friend } = await richTrip(browser);
    for (const p of [org.page, friend.page]) {
      await p.setViewportSize({ width: 390, height: 844 });
      for (const name of TABS) {
        await openTab(p, name);
        expect(await noOverflow(p), `${name} tab scrolls sideways`).toBe(true);
        // The selected tab is inside the strip and on screen.
        const box = await p.getByRole("tab", { name: new RegExp(`^${name}`) }).boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(391);
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
    }
    // Keyboard: arrows move the selection, Home and End jump.
    await org.page.getByRole("tab", { name: /^Bookings/ }).focus();
    await org.page.keyboard.press("ArrowRight");
    await expect(org.page.getByRole("tab", { name: /^Overview/ })).toHaveAttribute("aria-selected", "true");
    await org.page.keyboard.press("End");
    await expect(org.page.getByRole("tab", { name: /^Bookings/ })).toHaveAttribute("aria-selected", "true");
    await org.page.keyboard.press("Home");
    await expect(org.page.getByRole("tab", { name: /^Overview/ })).toHaveAttribute("aria-selected", "true");
    await org.ctx.close();
    await friend.ctx.close();
  });
});

test("axe finds no serious or critical problems on any route or trip tab", async ({ browser, page }) => {
  test.setTimeout(240_000);
  for (const path of STATIC_ROUTES) {
    await page.goto(path);
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    // Judge the settled page: the home calendar fades in, and half-faded text fails contrast.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    await scan(page, path);
  }
  const { org, friend } = await richTrip(browser);
  for (const [who, p] of [["organizer", org.page], ["member", friend.page]] as const) {
    for (const name of TABS) {
      await openTab(p, name);
      await scan(p, `${who} ${name}`);
    }
  }
  await org.ctx.close();
  await friend.ctx.close();
});
