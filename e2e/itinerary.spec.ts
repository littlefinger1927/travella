import { expect, test } from "@playwright/test";
import { createTripAs, joinAs, lockMay3to4, openTab } from "./helpers";

const LOCKED_NOTE = "The itinerary opens once the dates are locked.";

test("the itinerary stays closed until the dates are locked", async ({ browser }) => {
  const org = await createTripAs(browser, "Early bird", "Maya");
  const friend = await joinAs(browser, org.inviteUrl, "Leo");

  await openTab(org.page, "Itinerary");
  await openTab(friend.page, "Itinerary");
  await expect(org.page.getByRole("heading", { name: "Itinerary" })).toBeVisible();
  await expect(org.page.getByText(LOCKED_NOTE)).toBeVisible();
  await expect(org.page.getByRole("button", { name: /^Add an item on/ })).toHaveCount(0);
  await expect(friend.page.getByText(LOCKED_NOTE)).toBeVisible();

  // Locking makes it appear live for a member who is already looking at the page.
  await lockMay3to4(org.page);
  await expect(friend.page.getByText(LOCKED_NOTE)).toHaveCount(0, { timeout: 15000 });
  await expect(friend.page.getByRole("heading", { name: "Mon, May 3" })).toBeVisible();
  await expect(friend.page.getByRole("heading", { name: "Tue, May 4" })).toBeVisible();

  await org.ctx.close();
  await friend.ctx.close();
});

test("a group builds a schedule together, in order, live", async ({ browser }) => {
  const org = await createTripAs(browser, "Lisbon weekend", "Maya");
  const friend = await joinAs(browser, org.inviteUrl, "Leo");
  await lockMay3to4(org.page);
  await openTab(org.page, "Itinerary");
  await openTab(friend.page, "Itinerary");
  await expect(friend.page.getByRole("heading", { name: "Mon, May 3" })).toBeVisible();

  // The organizer adds an untimed item first, then a timed one: the timed one is listed first.
  const orgPlan = org.page.getByRole("region", { name: "Itinerary", exact: true });
  await org.page.getByRole("button", { name: "Add an item on Mon, May 3" }).click();
  await orgPlan.getByLabel("Title").fill("Walk");
  await org.page.getByRole("button", { name: "Add to day" }).click();
  await expect(org.page.getByTestId("itinerary-item").filter({ hasText: "Walk" })).toBeVisible();
  await expect(org.page.getByRole("button", { name: "Add to day" })).toHaveCount(0);

  await org.page.getByRole("button", { name: "Add an item on Mon, May 3" }).click();
  await expect(orgPlan.getByLabel("Title")).toHaveValue("");
  await orgPlan.getByLabel("Title").fill("Dinner");
  await orgPlan.getByLabel("Time (optional)").fill("20:00");
  await orgPlan.getByLabel("Note (optional)").fill("Booked for four");
  await orgPlan.getByLabel("Link (optional)").fill("https://example.com/dinner");
  await org.page.getByRole("button", { name: "Add to day" }).click();

  const day1 = org.page.getByRole("region", { name: /Mon, May 3/ });
  const items = day1.getByTestId("itinerary-item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Dinner");
  await expect(items.nth(0)).toContainText("8:00 pm");
  await expect(items.nth(0)).toContainText("Booked for four");
  await expect(items.nth(0)).toContainText("Added by Maya");
  await expect(items.nth(0).getByRole("link", { name: "Open link" })).toHaveAttribute("href", "https://example.com/dinner");
  await expect(items.nth(1)).toContainText("Walk");
  await expect(items.nth(1)).toContainText("Anytime");

  // The friend sees both without reloading.
  const friendDay1 = friend.page.getByRole("region", { name: /Mon, May 3/ });
  await expect(friendDay1.getByTestId("itinerary-item")).toHaveCount(2);
  await expect(friendDay1.getByTestId("itinerary-item").nth(0)).toContainText("Dinner");

  // The friend cannot change the organizer's items.
  await expect(friend.page.getByRole("button", { name: "Edit Dinner" })).toHaveCount(0);
  await expect(friend.page.getByRole("button", { name: "Remove Dinner" })).toHaveCount(0);

  // The friend adds an item on day 2 and edits it.
  await friend.page.getByRole("button", { name: "Add an item on Tue, May 4" }).click();
  await friend.page.getByLabel("Title").fill("Souvenirs");
  await friend.page.getByRole("button", { name: "Add to day" }).click();
  const org2 = org.page.getByRole("region", { name: /Tue, May 4/ });
  await expect(org2.getByTestId("itinerary-item")).toContainText("Souvenirs");

  await friend.page.getByRole("button", { name: "Edit Souvenirs" }).click();
  await friend.page.getByLabel("Title").fill("Souvenir shopping");
  await friend.page.getByLabel("Time (optional)").fill("10:15");
  await friend.page.getByRole("button", { name: "Save changes" }).click();
  await expect(friend.page.getByRole("button", { name: "Edit Souvenir shopping" })).toBeVisible();
  await expect(org2.getByTestId("itinerary-item")).toContainText("Souvenir shopping");
  await expect(org2.getByTestId("itinerary-item")).toContainText("10:15 am");

  // The organizer removes the friend's item after a cancelled attempt; the friend sees it vanish.
  await org.page.getByRole("button", { name: "Remove Souvenir shopping" }).click();
  await org.page.getByRole("button", { name: "Cancel removing Souvenir shopping" }).click();
  await expect(org.page.getByRole("button", { name: "Remove Souvenir shopping" })).toBeVisible();
  await org.page.getByRole("button", { name: "Remove Souvenir shopping" }).click();
  await org.page.getByRole("button", { name: "Confirm removing Souvenir shopping" }).click();
  await expect(org.page.getByText("Souvenir shopping")).toHaveCount(0);
  await expect(friend.page.getByText("Souvenir shopping")).toHaveCount(0);

  await org.ctx.close();
  await friend.ctx.close();
});

test("a confirmed proposal can be added to the itinerary in one click", async ({ browser }) => {
  const org = await createTripAs(browser, "Porto trip", "Maya");
  await lockMay3to4(org.page);

  await openTab(org.page, "Activities");
  await org.page.getByLabel("What is it?").fill("Livraria Lello");
  await org.page.getByLabel("Link (optional)").fill("https://example.com/lello");
  await org.page.getByRole("button", { name: "Propose" }).click();
  await expect(org.page.getByRole("button", { name: "Add to itinerary: Livraria Lello" })).toHaveCount(0);
  await org.page.getByRole("region", { name: "Places and activities" }).getByRole("button", { name: "Confirm Livraria Lello" }).click();
  await org.page.getByRole("button", { name: "Add to itinerary: Livraria Lello" }).click();

  const plan = org.page.getByRole("region", { name: "Itinerary", exact: true });
  await expect(plan.getByLabel("Title")).toHaveValue("Livraria Lello");
  await expect(plan.getByLabel("Link (optional)")).toHaveValue("https://example.com/lello");
  await org.page.getByRole("button", { name: "Add to day" }).click();
  await expect(
    org.page.getByRole("region", { name: /Mon, May 3/ }).getByTestId("itinerary-item"),
  ).toContainText("Livraria Lello");

  await org.ctx.close();
});

test("an outsider with a trip link sees no itinerary", async ({ browser }) => {
  const org = await createTripAs(browser, "Private itinerary", "Maya");
  await lockMay3to4(org.page);
  const outsiderCtx = await browser.newContext();
  const outsider = await outsiderCtx.newPage();
  await outsider.goto(org.page.url());
  await expect(outsider.getByText("You are not a member of this trip.")).toBeVisible();
  await expect(outsider.getByRole("heading", { name: "Itinerary" })).toHaveCount(0);
  await outsiderCtx.close();
  await org.ctx.close();
});
