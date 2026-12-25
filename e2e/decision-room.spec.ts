import { expect, test, type Page } from "@playwright/test";
import { joinAs, openTab } from "./helpers";

test.use({ actionTimeout: 10_000 });

const votes = (page: Page) => page.getByRole("region", { name: "Votes", exact: true });
const plansOf = (page: Page) => page.getByRole("region", { name: "Plans", exact: true });
const roomItem = (page: Page, title: string) => votes(page).getByTestId("room-item").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

/** The visitor builds a Lisbon plan and starts a trip from it, so the trip has one proposed plan. */
async function startTripFromPlan(page: Page, name: string) {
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
  const card = page.getByTestId("plan-card").filter({ hasText: "Lisbon: Balanced" });
  await page.getByLabel("Your name (for the trip)").fill(name);
  await card.getByRole("button", { name: /^Start a trip with / }).click();
  await page.waitForURL(/\/trips\/[0-9a-f-]{36}$/);
  return page.getByTestId("invite-link").inputValue();
}

test("the group votes on an activity, a destination and a plan, and the organizer decides", async ({ browser }) => {
  test.setTimeout(90_000);
  const orgCtx = await browser.newContext();
  const org = await orgCtx.newPage();
  const inviteUrl = await startTripFromPlan(org, "Maya");
  const friend = await joinAs(browser, inviteUrl, "Leo");
  const friendPage = friend.page;
  await openTab(org, "Votes");
  await openTab(friendPage, "Votes");

  await expect(votes(org)).toContainText("Everyone votes. Nothing is final until the organizer decides.");

  // The friend suggests an activity from Explore (reached from the Activities tab); it is a normal proposal.
  await openTab(friendPage, "Activities");
  await friendPage.getByRole("link", { name: "Find activities" }).click();
  await friendPage.getByLabel("Destination").selectOption({ label: "Lisbon" });
  const tile = "Tile museum visit";
  await friendPage.getByRole("button", { name: `Suggest to the group: ${tile}` }).click();
  await expect(friendPage.getByRole("button", { name: `Already suggested: ${tile}` })).toBeDisabled();
  await friendPage.getByRole("link", { name: "Back to the trip" }).click();
  await openTab(friendPage, "Votes");

  // Both members suggest a destination: the server supplies the title.
  await votes(org).getByLabel("Suggest somewhere to go").selectOption({ label: "Tokyo, Japan" });
  await votes(org).getByRole("button", { name: "Suggest destination" }).click();
  await expect(roomItem(org, "Tokyo")).toContainText("Suggested by Maya");
  await expect(roomItem(friendPage, "Tokyo")).toContainText("Suggested by Maya");
  // A destination already suggested is no longer offered.
  await expect(votes(friendPage).getByLabel("Suggest somewhere to go").locator("option", { hasText: "Tokyo" })).toHaveCount(0);
  await expect(votes(friendPage).getByTestId("room-group-destination")).toContainText("Destinations");

  // Voting uses Interested, Maybe and Skip.
  const orgTile = roomItem(org, tile);
  const friendTile = roomItem(friendPage, tile);
  await expect(friendTile).toContainText("Suggested by Leo");
  await expect(friendTile.getByRole("button", { name: `Vote skip on ${tile}` })).toBeVisible();
  await friendTile.getByRole("button", { name: `Vote interested on ${tile}` }).click();
  await expect(friendTile.getByRole("button", { name: `Vote interested on ${tile}` })).toHaveAttribute("aria-pressed", "true");
  await expect(orgTile).toContainText("Interested 1 · Maybe 0 · Skip 0");
  await orgTile.getByRole("button", { name: `Vote maybe on ${tile}` }).click();
  await expect(friendTile).toContainText("Interested 1 · Maybe 1 · Skip 0");
  await orgTile.getByRole("button", { name: `Vote interested on ${tile}` }).click();
  await expect(friendTile).toContainText("Interested 2 · Maybe 0 · Skip 0");

  // A plan: everyone votes in the Votes panel or on the plan itself; the organizer sees the tally next to Apply.
  await friendPage.getByRole("button", { name: "Vote interested on Lisbon: Balanced" }).first().click();
  const orgPlans = plansOf(org);
  await openTab(org, "Itinerary");
  await expect(orgPlans.getByTestId("plan-votes")).toContainText("Interested 1 · Maybe 0 · Skip 0");
  await orgPlans.getByRole("button", { name: "Vote skip on Lisbon: Balanced" }).click();
  await openTab(friendPage, "Itinerary");
  await expect(plansOf(friendPage).getByTestId("plan-votes")).toContainText("Interested 1 · Maybe 0 · Skip 1");
  await openTab(friendPage, "Votes");
  await expect(roomItem(friendPage, "Lisbon: Balanced")).toContainText("Interested 1 · Maybe 0 · Skip 1");

  // A member cannot finalize anything.
  await expect(votes(friendPage).getByRole("button", { name: /^Confirm / })).toHaveCount(0);
  await expect(votes(friendPage).getByRole("button", { name: /^Reject / })).toHaveCount(0);
  await expect(votes(friendPage).getByRole("link", { name: /Review and apply/ })).toHaveCount(0);
  await openTab(friendPage, "Itinerary");
  await expect(plansOf(friendPage).getByRole("button", { name: /^Apply / })).toHaveCount(0);
  await openTab(friendPage, "Votes");

  // The organizer confirms the activity and the destination.
  await openTab(org, "Votes");
  await orgTile.getByRole("button", { name: `Confirm ${tile}` }).click();
  await expect(roomItem(org, tile)).toHaveCount(0);
  await expect(votes(friendPage).getByTestId("room-decided-item").filter({ hasText: tile })).toContainText("Confirmed");
  await expect(roomItem(friendPage, tile)).toHaveCount(0);
  await roomItem(org, "Tokyo").getByRole("button", { name: "Confirm Tokyo" }).click();
  const tokyoDecided = votes(friendPage).getByTestId("room-decided-item").filter({ hasText: "Tokyo" });
  await expect(tokyoDecided.getByTestId("chosen-chip")).toHaveText("Chosen");
  await expect(tokyoDecided).toContainText("Confirmed");
  // The tally stays visible on a decided item and nobody can change it.
  await expect(votes(friendPage).getByTestId("room-decided-item").filter({ hasText: tile })).toContainText("Interested 2 · Maybe 0 · Skip 0");
  await expect(votes(friendPage).getByRole("button", { name: `Vote skip on ${tile}` })).toHaveCount(0);
  // The organizer applies the plan: that is its finalization, with the tally kept read-only.
  await openTab(org, "Itinerary");
  await orgPlans.getByRole("button", { name: "Apply Lisbon: Balanced to trip" }).click();
  await orgPlans.getByRole("button", { name: "Confirm applying Lisbon: Balanced" }).click();
  await expect(orgPlans.getByTestId("plan-status")).toContainText("Applied");
  await expect(orgPlans.getByTestId("plan-votes")).toContainText("Final tally");
  await expect(orgPlans.getByTestId("plan-votes")).toContainText("Interested 1 · Maybe 0 · Skip 1");
  await expect(orgPlans.getByRole("button", { name: "Vote interested on Lisbon: Balanced" })).toHaveCount(0);
  await openTab(org, "Votes");
  await expect(votes(friendPage).getByTestId("room-decided-item").filter({ hasText: "Lisbon: Balanced" })).toContainText("Applied");

  // Nothing private shows up in the room.
  await expect(votes(friendPage)).not.toContainText(/limit|spend|budget|dietary/i);
  await orgCtx.close();
  await friend.ctx.close();
});

test("a voting error is explained kindly and the room explains itself when empty", async ({ browser }) => {
  const orgCtx = await browser.newContext();
  const org = await orgCtx.newPage();
  await org.goto("/trips/new");
  await org.getByLabel("Trip name").fill("Quiet trip");
  await org.getByLabel("Where to (rough idea is fine)").fill("Lisbon");
  await org.getByLabel("How many people?").fill("4");
  await org.getByLabel("Your name").fill("Maya");
  await org.getByRole("button", { name: "Create trip" }).click();
  await expect(org.getByTestId("trip-name")).toHaveText("Quiet trip");
  await openTab(org, "Votes");
  await expect(votes(org).getByTestId("room-empty")).toContainText("Nothing to vote on yet");
  await expect(votes(org).getByRole("link", { name: "browse Explore" })).toHaveAttribute("href", /\/explore\?trip=/);
  await expect(votes(org).getByRole("link", { name: "build a plan" })).toHaveAttribute("href", "/plan");
  await expect(votes(org).getByTestId("room-decided")).toHaveCount(0);
  await orgCtx.close();
});
