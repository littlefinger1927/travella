import { expect, test } from "@playwright/test";

test("organizer creates a trip and a friend joins with the invite link", async ({ browser }) => {
  // Organizer
  const orgCtx = await browser.newContext();
  const org = await orgCtx.newPage();
  await org.goto("/trips/new");
  await org.getByLabel("Trip name").fill("Lisbon weekend");
  await org.getByLabel("Where to (rough idea is fine)").fill("Lisbon");
  await org.getByLabel("From", { exact: true }).fill("2027-05-01");
  await org.getByLabel("To", { exact: true }).fill("2027-05-04");
  await org.getByLabel("How many people?").fill("6");
  await org.getByLabel("Your name").fill("Maya");
  await org.getByRole("button", { name: "Create trip" }).click();

  await expect(org.getByTestId("trip-name")).toHaveText("Lisbon weekend");
  const inviteUrl = await org.getByTestId("invite-link").inputValue();
  expect(inviteUrl).toContain("/join/");

  // Friend, in a separate browser context (a different device)
  const friendCtx = await browser.newContext();
  const friend = await friendCtx.newPage();
  await friend.goto(inviteUrl);
  await expect(friend.getByRole("heading", { name: "Lisbon weekend" })).toBeVisible();
  await friend.getByLabel("Your name").fill("Leo");
  await friend.getByRole("button", { name: "Join trip" }).click();

  await expect(friend.getByTestId("trip-name")).toHaveText("Lisbon weekend");
  await expect(friend.getByTestId("members")).toContainText("Maya");
  await expect(friend.getByTestId("members")).toContainText("Leo");
  // Friends cannot reset the invite link
  await expect(friend.getByRole("button", { name: "Reset invite link" })).toHaveCount(0);

  // The friend re-opens the invite link: no rename form, original name kept
  await friend.goto(inviteUrl);
  await expect(friend.getByText("You're already in this trip")).toBeVisible();
  await expect(friend.getByLabel("Your name")).toHaveCount(0);
  await friend.getByRole("link", { name: "Open trip" }).click();
  await expect(friend.getByTestId("members")).toContainText("Leo");

  // Organizer resets the link; the old one stops working
  await org.getByRole("button", { name: "Reset invite link" }).click();
  await expect(org.getByTestId("invite-link")).not.toHaveValue(inviteUrl);
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(inviteUrl);
  await expect(stranger.getByText("This invite link is not valid any more")).toBeVisible();

  await orgCtx.close();
  await friendCtx.close();
});
