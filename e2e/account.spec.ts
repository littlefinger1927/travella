import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createTripAs, joinAs } from "./helpers";
import { psql } from "../tests/helpers/db";
import { clearMail, uniqueEmail, waitForCode } from "../tests/helpers/mail";

async function signIn(page: Page, email: string) {
  await clearMail(email);
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(await waitForCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("account-email")).toHaveText(email);
}

test("a guest keeps their trip, signs out, and gets it back", async ({ browser }) => {
  const email = uniqueEmail("e2e");
  const { ctx, page } = await createTripAs(browser, "Kept trip", "Maya");
  await signIn(page, email);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Account" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-empty")).toBeVisible();
  await page.waitForTimeout(1100); // one email per address per second
  await signIn(page, email);
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-list")).toContainText("Kept trip");
  await ctx.close();
});

test("guest trips on a second device move into the account", async ({ browser }) => {
  const email = uniqueEmail("e2e-two");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  await signIn(laptop.page, email);
  const phone = await createTripAs(browser, "Phone trip", "Maya");
  await phone.page.waitForTimeout(1100);
  await signIn(phone.page, email);
  // The signed-in view waits for the move, so leaving the page now cannot cut it off.
  await expect(phone.page.getByText("Anything from this browser's trips is now in your account.")).toBeVisible();
  for (const p of [phone.page, laptop.page]) {
    await p.goto("/trips");
    await expect(p.getByTestId("my-trips-list")).toContainText("Laptop trip");
    await expect(p.getByTestId("my-trips-list")).toContainText("Phone trip");
  }
  await laptop.ctx.close();
  await phone.ctx.close();
});

test("a move that failed is retried after a reload", async ({ browser }) => {
  const email = uniqueEmail("e2e-retry");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  await signIn(laptop.page, email);
  const phone = await createTripAs(browser, "Phone trip", "Maya");
  let claims = 0;
  await phone.page.route("**/rest/v1/rpc/claim_guest_transfer", (route) =>
    ++claims === 1 ? route.fulfill({ status: 500, json: { message: "boom" } }) : route.continue(),
  );
  await phone.page.waitForTimeout(1100); // one email per address per second
  await signIn(phone.page, email);
  await expect(phone.page.getByText("Your earlier trips haven't moved over yet.")).toBeVisible();
  await expect(phone.page.getByRole("button", { name: "Try again" })).toBeVisible();
  await phone.page.reload();
  await expect(phone.page.getByText("Anything from this browser's trips is now in your account.")).toBeVisible();
  expect(claims).toBe(2);
  await phone.page.goto("/trips");
  await expect(phone.page.getByTestId("my-trips-list")).toContainText("Phone trip");
  await expect(phone.page.getByTestId("my-trips-list")).toContainText("Laptop trip");
  await laptop.ctx.close();
  await phone.ctx.close();
});

test("a wrong code shows a plain message", async ({ page }) => {
  const email = uniqueEmail("e2e-wrong");
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  const real = await waitForCode(email);
  await page.getByLabel("6-digit code").fill(real === "000000" ? "111111" : "000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "wrong or has expired" })).toBeVisible();
});

/** Ask for a code on /account and return it. */
async function sendCode(page: Page, email: string) {
  await clearMail(email);
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  return waitForCode(email);
}
async function enterCode(page: Page, code: string) {
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
}
const ticket = (page: Page) => page.evaluate(() => localStorage.getItem("travella:guest-transfer"));
const nav = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name });

test("two devices ask for the same new address and one types the other's code", async ({ browser }) => {
  const email = uniqueEmail("e2e-cross");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  const phone = await createTripAs(browser, "Phone trip", "Maya");
  const laptopCode = await sendCode(laptop.page, email);
  await phone.page.waitForTimeout(1100); // one email per address per second
  const phoneCode = await sendCode(phone.page, email);

  await enterCode(laptop.page, phoneCode);
  await expect(laptop.page.getByTestId("account-email")).toHaveText(email);
  await laptop.page.goto("/trips");
  await expect(laptop.page.getByTestId("my-trips-list")).toContainText("Laptop trip");
  await expect(laptop.page.getByTestId("my-trips-list")).toContainText("Phone trip");

  // The phone's guest became the account without the phone knowing. A new code request notices.
  await enterCode(phone.page, laptopCode);
  await expect(phone.page.getByRole("alert").filter({ hasText: /new (code|one)/ })).toBeVisible();
  await phone.page.getByRole("button", { name: "Resend code" }).click();
  await expect(phone.page.getByTestId("account-email")).toHaveText(email);
  await laptop.ctx.close();
  await phone.ctx.close();
});

test("a lost reply to a good code signs in on the next request", async ({ browser }) => {
  const email = uniqueEmail("e2e-lost");
  const { ctx, page } = await createTripAs(browser, "Kept trip", "Maya");
  const code = await sendCode(page, email);
  await page.route("**/auth/v1/verify*", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await enterCode(page, code);
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Resend code" }).click();
  await expect(page.getByTestId("account-email")).toHaveText(email);
  await page.goto("/trips");
  await expect(page.getByTestId("my-trips-list")).toContainText("Kept trip");
  await ctx.close();
});

test("the code step survives a reload and a failed resend", async ({ page }) => {
  const email = uniqueEmail("e2e-step");
  const code = await sendCode(page, email);
  await page.reload();
  await expect(page.getByText(`We sent a code to ${email}.`)).toBeVisible();

  await page.route("**/auth/v1/user*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 429, json: { code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 42 seconds." } })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Resend code" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Wait a minute" })).toBeVisible();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  await page.unroute("**/auth/v1/user*");

  await page.getByRole("button", { name: "Use another email" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Email")).toBeVisible();

  // The first code was still good; a resend replaces it.
  await page.waitForTimeout(1100);
  const second = await sendCode(page, email);
  expect(second).not.toBe(code);
  await enterCode(page, second);
  await expect(page.getByTestId("account-email")).toHaveText(email);
  await page.reload();
  await expect(page.getByTestId("account-email")).toHaveText(email);
});

test("signing out with trips still waiting asks first, and works offline", async ({ browser }) => {
  const email = uniqueEmail("e2e-wait");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  await signIn(laptop.page, email);
  const { ctx, page } = await createTripAs(browser, "Phone trip", "Maya");
  await page.route("**/rest/v1/rpc/claim_guest_transfer", (route) => route.fulfill({ status: 500, json: { message: "boom" } }));
  await page.waitForTimeout(1100);
  await signIn(page, email);
  await expect(page.getByText("Your earlier trips haven't moved over yet.")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText(/those trips will be lost/)).toBeVisible();
  await page.getByRole("button", { name: "Stay signed in" }).click();
  await expect(page.getByTestId("account-email")).toHaveText(email);
  expect(await ticket(page)).not.toBeNull();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText(/those trips will be lost/)).toBeVisible();
  await ctx.setOffline(true);
  await page.getByRole("button", { name: "Sign out anyway" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  expect(await ticket(page)).toBeNull();
  await laptop.ctx.close();
  await ctx.close();
});

test("other tabs and kept pages stop showing trips after sign-out, and show them after sign-in", async ({ browser }) => {
  const email = uniqueEmail("e2e-tabs");
  const { ctx, page } = await createTripAs(browser, "Private trip", "Maya");
  await signIn(page, email);
  const tripUrl = await (async () => {
    await nav(page, "My Trips").click();
    await page.getByTestId("my-trip").click();
    await expect(page.getByTestId("trip-name")).toHaveText("Private trip");
    return page.url();
  })();
  const tripId = tripUrl.split("/trips/")[1];

  const [list, trip, explore, home] = [await ctx.newPage(), await ctx.newPage(), await ctx.newPage(), await ctx.newPage()];
  await list.goto("/trips");
  await trip.goto(tripUrl);
  await explore.goto(`/explore?trip=${tripId}`);
  await home.goto("/");
  const shown = async () => {
    await expect(list.getByTestId("my-trips-list")).toContainText("Private trip");
    await expect(trip.getByTestId("trip-name")).toHaveText("Private trip");
    await expect(explore.getByTestId("trip-mode-note")).toBeVisible();
    await expect(home.getByRole("link", { name: "My Trips (1)" })).toBeVisible();
  };
  await shown();

  // `page` keeps My Trips and the trip mounted but hidden while it shows the account page.
  await nav(page, "Account").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(list.getByTestId("my-trips-empty")).toBeVisible();
  await expect(trip.getByText("This trip is private")).toBeVisible();
  await expect(explore.getByText("You're not signed in to that trip on this device")).toBeVisible();
  await expect(home.getByRole("link", { name: "My Trips (1)" })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText("This trip is private")).toBeVisible();
  await expect(page.getByText("Private trip")).toHaveCount(0);

  await page.waitForTimeout(1100);
  await signIn(page, email);
  await shown();
  await ctx.close();
});

test("a guest's open trip stays open in other tabs while it moves into an account", async ({ browser }) => {
  const email = uniqueEmail("e2e-move");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  await signIn(laptop.page, email);
  const { ctx, page: trip } = await createTripAs(browser, "Phone trip", "Maya");
  const page = await ctx.newPage();
  await page.waitForTimeout(1100);
  await signIn(page, email);
  // Both tabs could have claimed the one-time ticket; the tab that signed in must be the one to report it.
  await expect(page.getByText("Anything from this browser's trips is now in your account.")).toBeVisible();
  await expect(trip.getByTestId("trip-name")).toHaveText("Phone trip");
  await trip.waitForTimeout(500);
  await expect(trip.getByTestId("trip-name")).toHaveText("Phone trip");
  await laptop.ctx.close();
  await ctx.close();
});

test("trips a guest had left move into the account too, so deleting my data can reach them", async ({ browser }) => {
  const email = uniqueEmail("e2e-left");
  const laptop = await createTripAs(browser, "Laptop trip", "Maya");
  await signIn(laptop.page, email);
  const host = await createTripAs(browser, "Left trip", "Priya");
  const phone = await joinAs(browser, host.inviteUrl, "Leo");
  const tripId = new URL(host.page.url()).pathname.split("/").pop()!;
  const row = `from public.members where trip_id = '${tripId}' and display_name = 'Leo'`;
  const guestId = psql(`select user_id ${row}`);
  psql(`update public.members set left_at = now() where trip_id = '${tripId}' and display_name = 'Leo'`);
  await phone.page.waitForTimeout(1100); // one email per address per second
  await signIn(phone.page, email);
  const accountId = psql(`select id from auth.users where email = '${email}'`);
  // Otherwise the row stays with a guest nobody can sign in as again, still showing the name.
  expect(psql(`select user_id ${row}`)).toBe(accountId);
  expect(psql(`select count(*) from auth.users where id = '${guestId}'`)).toBe("0");
  await laptop.ctx.close();
  await host.ctx.close();
  await phone.ctx.close();
});

test("an account deletes its data and the email can be used again", async ({ browser }) => {
  const email = uniqueEmail("e2e-delete");
  const { ctx, page } = await createTripAs(browser, "Going", "Maya");
  await signIn(page, email);
  await page.getByRole("button", { name: "Delete my data" }).click();
  await expect(page.getByTestId("deletion-plan")).toContainText(`Your account (${email}) and its sign-in are deleted.`);
  await page.getByLabel('Type "delete" to confirm').fill("delete");
  await page.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByText("Your data has been deleted.")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  expect(psql(`select count(*) from auth.users where email = '${email}'`)).toBe("0");
  await ctx.close();
});
