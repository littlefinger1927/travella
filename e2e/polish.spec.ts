import { expect, test } from "@playwright/test";
import { createTripAs } from "./helpers";

test("on a phone, a new trip shows every tab and the next step, with dates above the member list", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Polish trip", "Maya");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["Overview", "Itinerary", "Activities", "Votes", "Budget", "Bookings"]) {
    const box = await page.getByRole("tab", { name: new RegExp(`^${name}`) }).boundingBox();
    expect(box!.x, name).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, name).toBeLessThanOrEqual(391);
  }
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
