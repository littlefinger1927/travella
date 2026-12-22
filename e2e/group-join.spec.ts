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
  await org.getByRole("button", { name: "Cancel" }).click();
  await expect(org.getByTestId("invite-link")).toHaveValue(inviteUrl);
  await org.getByRole("button", { name: "Reset invite link" }).click();
  await expect(org.getByText("Everyone with the old link will be locked out")).toBeVisible();
  await org.getByRole("button", { name: "Confirm" }).click();
  await expect(org.getByTestId("invite-link")).not.toHaveValue(inviteUrl);
  const strangerCtx = await browser.newContext();
  const stranger = await strangerCtx.newPage();
  await stranger.goto(inviteUrl);
  await expect(stranger.getByText("This invite link is not valid any more")).toBeVisible();

  await orgCtx.close();
  await friendCtx.close();
  await strangerCtx.close();
});

test("someone with no session cannot open a trip page and is not given an account", async ({ browser }) => {
  const orgCtx = await browser.newContext();
  const org = await orgCtx.newPage();
  await org.goto("/trips/new");
  await org.getByLabel("Trip name").fill("Private trip");
  await org.getByLabel("Your name").fill("Maya");
  await org.getByRole("button", { name: "Create trip" }).click();
  await expect(org.getByTestId("trip-name")).toHaveText("Private trip");
  const tripId = new URL(org.url()).pathname.split("/").pop()!;

  const outsiderCtx = await browser.newContext();
  const outsider = await outsiderCtx.newPage();
  const problems: string[] = [];
  outsider.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  outsider.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  const requests: string[] = [];
  outsider.on("request", (r) => requests.push(r.url()));

  await outsider.goto(`/trips/${tripId}`);
  await expect(outsider.getByText("You are not a member of this trip")).toBeVisible();
  await outsider.waitForTimeout(500);
  expect(problems).toEqual([]);
  expect(requests.filter((u) => u.includes("/auth/v1/signup"))).toEqual([]);

  await orgCtx.close();
  await outsiderCtx.close();
});

test("only the organizer is told when more people joined than the group size", async ({ browser }) => {
  const orgCtx = await browser.newContext();
  const org = await orgCtx.newPage();
  await org.goto("/trips/new");
  await org.getByLabel("Trip name").fill("Tiny trip");
  await org.getByLabel("How many people?").fill("1");
  await org.getByLabel("Your name").fill("Maya");
  await org.getByRole("button", { name: "Create trip" }).click();
  await expect(org.getByTestId("trip-name")).toHaveText("Tiny trip");
  const notice = "More people have joined than the group size you set (1).";
  await expect(org.getByText(notice)).toHaveCount(0);
  const inviteUrl = await org.getByTestId("invite-link").inputValue();

  const friendCtx = await browser.newContext();
  const friend = await friendCtx.newPage();
  await friend.goto(inviteUrl);
  await friend.getByLabel("Your name").fill("Leo");
  await friend.getByRole("button", { name: "Join trip" }).click();
  await expect(friend.getByTestId("members")).toContainText("Leo");
  await expect(friend.getByText(notice)).toHaveCount(0);

  await org.reload();
  await expect(org.getByRole("status").filter({ hasText: notice })).toBeVisible();
  await expect(org.getByRole("status").filter({ hasText: "Update it if the plan has changed." })).toBeVisible();

  await orgCtx.close();
  await friendCtx.close();
});
