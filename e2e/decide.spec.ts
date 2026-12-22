import { expect, test } from "@playwright/test";
import { createTripAs, joinAs, toggleDays } from "./helpers";

test("a group finds dates, votes on options, locks dates and confirms a proposal", async ({ browser }) => {
  const org = await createTripAs(browser, "Lisbon weekend", "Maya");
  const friend = await joinAs(browser, org.inviteUrl, "Leo");

  // The friend sees that no poll exists yet; the organizer opens one.
  await friend.page.reload();
  await expect(friend.page.getByText("The organizer hasn't started the date poll yet.")).toBeVisible();
  await expect(friend.page.getByRole("button", { name: "Find dates" })).toHaveCount(0);

  await org.page.getByLabel("Window start").fill("2027-05-01");
  await org.page.getByLabel("Window end").fill("2027-05-10");
  await org.page.getByLabel("Trip length (nights)").fill("1");
  await org.page.getByRole("button", { name: "Find dates" }).click();
  await expect(org.page.getByText("Tap the days you're free")).toBeVisible();

  // Both mark days; the only shared stretch of two days is May 4 to May 5.
  await toggleDays(org.page, ["May 3, 2027", "May 4, 2027", "May 5, 2027"]);
  await friend.page.reload();
  await expect(friend.page.getByText("Tap the days you're free")).toBeVisible();
  await toggleDays(friend.page, ["May 4, 2027", "May 5, 2027", "May 6, 2027"]);

  const fit = friend.page.getByRole("listitem").filter({ hasText: /May 4 to May 5.*2 of 2 free/ });
  await expect(fit).toBeVisible();
  await friend.page.getByRole("button", { name: "Add May 4 to May 5 as an option" }).click();

  // The option appears; the friend votes up.
  await expect(friend.page.getByText("Date options")).toBeVisible();
  const friendUp = friend.page.getByRole("button", { name: "Vote up on May 4 to May 5" });
  await friendUp.click();
  await expect(friendUp).toHaveAttribute("aria-pressed", "true");

  // The organizer sees the option and the friend's vote, votes, then locks the dates.
  await org.page.reload();
  await expect(org.page.getByText("Up 1 · Maybe 0 · Down 0")).toBeVisible();
  const orgUp = org.page.getByRole("button", { name: "Vote up on May 4 to May 5" });
  await orgUp.click();
  await expect(orgUp).toHaveAttribute("aria-pressed", "true");
  await expect(org.page.getByText("Up 2 · Maybe 0 · Down 0")).toBeVisible();
  await org.page.getByRole("button", { name: "Lock dates May 4 to May 5" }).first().click();
  await expect(org.page.getByTestId("dates-locked")).toHaveText("Dates locked: May 4 to May 5");

  // The friend cannot lock dates.
  await friend.page.reload();
  await expect(friend.page.getByTestId("dates-locked")).toBeVisible();
  await expect(friend.page.getByRole("button", { name: /Lock dates/ })).toHaveCount(0);

  // Places: the friend proposes, both vote, only the organizer can confirm.
  await friend.page.getByLabel("What is it?").fill("Alfama walking tour");
  await friend.page.getByLabel("Link (optional)").fill("https://example.com/tour");
  await friend.page.getByRole("button", { name: "Propose" }).click();
  await expect(friend.page.getByTestId("proposal")).toContainText("Alfama walking tour");
  await expect(friend.page.getByRole("button", { name: "Confirm Alfama walking tour" })).toHaveCount(0);

  await org.page.reload();
  await expect(org.page.getByTestId("proposal")).toContainText("Proposed");
  await org.page.getByLabel("Reason for Alfama walking tour").fill("Good for the first morning");
  await org.page.getByRole("button", { name: "Vote up on Alfama walking tour" }).click();
  await expect(org.page.getByTestId("proposal")).toContainText("Good for the first morning");
  await org.page.getByRole("button", { name: "Confirm Alfama walking tour" }).click();
  await expect(org.page.getByTestId("proposal")).toContainText("Confirmed");

  await org.ctx.close();
  await friend.ctx.close();
});

test("an outsider with a trip link sees no poll data", async ({ browser }) => {
  const org = await createTripAs(browser, "Private plans", "Maya");
  const tripUrl = org.page.url();
  const outsiderCtx = await browser.newContext();
  const outsider = await outsiderCtx.newPage();
  await outsider.goto(tripUrl);
  await expect(outsider.getByText("You are not a member of this trip.")).toBeVisible();
  await expect(outsider.getByRole("heading", { name: "Dates" })).toHaveCount(0);
  await outsiderCtx.close();
  await org.ctx.close();
});
