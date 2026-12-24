import { expect, test, type Page } from "@playwright/test";

// Fixture-shaped data returned by a stubbed route. Not real provider data.
const act = (over: Record<string, unknown>) => ({
  provider: "viator", externalId: "900001P1", title: "FIXTURE sunset boat tour", summary: "FIXTURE summary.", destinationId: "lisbon", category: null,
  durationMinutes: 180, price: { minor: 5990, currency: "EUR", unit: "unknown" }, rating: { value: 4.5, count: 12 }, imageUrl: null, imageCredit: null,
  bookingUrl: "https://www.viator.com/tours/Lisbon/fixture/d538-900001P1", freeCancellation: true, fetchedAt: "2026-12-24T10:00:00.000Z", ...over,
});
const status = (configured: boolean) => ({ providers: [{ id: "getyourguide", label: "GetYourGuide", configured }, { id: "viator", label: "Viator", configured }] });
async function stub(page: Page, searchBody: unknown, searchStatus = 200) {
  await page.route("**/api/providers/status", (r) => r.fulfill({ json: status(true) }));
  await page.route("**/api/providers/search**", (r) => r.fulfill({ status: searchStatus, json: searchBody }));
}

test("with no partners connected Explore says so, keeps the samples and never calls the search route", async ({ page }) => {
  const searches: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/providers/search")) searches.push(r.url());
  });
  await page.goto("/explore?destination=lisbon");
  await expect(page.getByTestId("no-partners")).toHaveText("No booking partners are connected, so you are seeing sample activities only.");
  await expect(page.getByTestId("result-count")).toHaveText("8 of 48 activities");
  await expect(page.getByTestId("provider-card")).toHaveCount(0);
  await page.waitForTimeout(600);
  expect(searches).toEqual([]);
});

test("stubbed partners: cards carry attribution, a from-price label and a safe link", async ({ page }) => {
  await stub(page, {
    providers: [{ id: "getyourguide", label: "GetYourGuide", status: "ok", count: 1 }, { id: "viator", label: "Viator", status: "ok", count: 1 }],
    activities: [act({}), act({ provider: "getyourguide", externalId: "100001", title: "FIXTURE guided walk", price: { minor: 2550, currency: "USD", unit: "per_person" }, bookingUrl: "https://www.getyourguide.com/x-t100001/", freeCancellation: null })],
  });
  await page.goto("/explore?destination=lisbon");
  const cards = page.getByTestId("provider-card");
  await expect(cards).toHaveCount(2);
  const viator = cards.filter({ hasText: "FIXTURE sunset boat tour" });
  await expect(viator.getByTestId("provider-name")).toHaveText("Viator");
  await expect(viator.getByTestId("provider-price")).toHaveText("from €59.90 EUR");
  await expect(viator.getByTestId("provider-price-label")).toHaveText(/^Price from Viator, as of /);
  const link = viator.getByRole("link", { name: /View on Viator/ });
  await expect(link).toHaveAttribute("href", "https://www.viator.com/tours/Lisbon/fixture/d538-900001P1");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer sponsored");
  await expect(cards.filter({ hasText: "FIXTURE guided walk" }).getByTestId("provider-price")).toHaveText("from $25.50 USD per person");
  await expect(page.getByTestId("provider-section").getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("activity-card").first()).toContainText("Sample estimate, not a quote");
  await expect(page.getByTestId("result-count")).toHaveText("8 of 48 activities");
});

test("stubbed partners: one failing partner is named and the other's activities still show", async ({ page }) => {
  await stub(page, {
    providers: [{ id: "getyourguide", label: "GetYourGuide", status: "ok", count: 1 }, { id: "viator", label: "Viator", status: "unavailable", count: 0 }],
    activities: [act({ provider: "getyourguide", externalId: "100001", title: "FIXTURE guided walk" })],
  });
  await page.goto("/explore?destination=lisbon");
  await expect(page.getByTestId("provider-card")).toHaveCount(1);
  await expect(page.getByTestId("partner-problem")).toHaveText("Some booking partners could not be reached, so this list may be missing activities.");
  await expect(page.getByText("Viator didn't answer in time, so its activities are left out.")).toBeVisible();
});

test("stubbed partners: hostile fields never become links or markup, and a failed route leaves the samples alone", async ({ page }) => {
  await stub(page, {
    providers: [{ id: "viator", label: "Viator", status: "ok", count: 2 }],
    activities: [act({ title: "FIXTURE with <img src=x onerror=alert(1)>" }), act({ externalId: "2", title: "FIXTURE bad link", bookingUrl: "javascript:alert(1)" })],
  });
  await page.goto("/explore?destination=lisbon");
  await expect(page.getByTestId("provider-card")).toHaveCount(1);
  await expect(page.getByTestId("provider-card")).toContainText("FIXTURE bad link");
  await expect(page.getByTestId("provider-card").getByRole("link")).toHaveCount(0);
  await expect(page.getByText("didn't return a link for this one")).toBeVisible();

  const failing = await page.context().newPage();
  await failing.route("**/api/providers/status", (r) => r.fulfill({ json: status(true) }));
  await failing.route("**/api/providers/search**", (r) => r.fulfill({ status: 500, body: "nope" }));
  await failing.goto("/explore?destination=lisbon");
  await expect(failing.getByText("We couldn't get activities from booking partners right now.")).toBeVisible();
  await expect(failing.getByTestId("result-count")).toHaveText("8 of 48 activities");
});

test("no destination asks for one without calling the search route", async ({ page }) => {
  const searches: string[] = [];
  await stub(page, { providers: [], activities: [] });
  page.on("request", (r) => r.url().includes("/api/providers/search") && searches.push(r.url()));
  await page.goto("/explore");
  await expect(page.getByText("Choose a destination above to see activities from booking partners.")).toBeVisible();
  expect(searches).toEqual([]);
});
