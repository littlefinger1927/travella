import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { psql } from "../tests/helpers/db";
import { createTripAs, joinAs, lockMay3to4, openTab, openAddForm } from "./helpers";

/** Marks someone departed directly: what leaving does to the row, without the screen for it. */
const depart = (tripId: string, name: string) =>
  psql(`update public.members set left_at = now() where trip_id = '${tripId}' and display_name = '${name}'`);

test("someone who left is labelled, not counted and not offered for anything new", async ({ browser }) => {
  const org = await createTripAs(browser, "Departed", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  const sam = await joinAs(browser, org.inviteUrl, "Sam");
  const tripId = new URL(org.page.url()).pathname.split("/").pop()!;

  // An expense Leo shares, so Leo still owes money after leaving. Sam owes nothing.
  await openTab(org.page, "Budget");
  await openAddForm(org.page, "expense");
  const add = org.page.getByRole("form", { name: "Add expense" });
  await add.getByLabel("What was it for?").fill("Dinner");
  await add.getByLabel("Amount").fill("90");
  await add.getByRole("checkbox", { name: /Sam/ }).uncheck();
  await add.getByRole("button", { name: "Add expense" }).click();
  await expect(org.page.getByTestId("expense").filter({ hasText: "Dinner" })).toBeVisible();

  depart(tripId, "Leo");
  depart(tripId, "Sam");

  await expect(add.getByRole("checkbox", { name: /Leo/ })).toHaveCount(0, { timeout: 15_000 });
  await expect(add.getByRole("checkbox", { name: /Sam/ })).toHaveCount(0);
  await expect(add.getByLabel("Paid by").locator("option")).toHaveText(["Maya"]);
  await openAddForm(org.page, "cost");
  await expect(org.page.getByRole("form", { name: "Add planned cost" }).getByLabel("For").locator("option")).toHaveText(["Everyone", "Maya"]);

  // Old money stays: Leo is still owing and can be paid back; square-and-gone Sam is not listed.
  await expect(org.page.getByTestId("balance").filter({ hasText: "Leo (left)" })).toContainText("owes $45.00");
  await expect(org.page.getByTestId("balance").filter({ hasText: "Sam" })).toHaveCount(0);
  await org.page.getByRole("button", { name: "Record a payment" }).click();
  await expect(org.page.getByRole("form", { name: "Record a payment" }).getByLabel("Paid to").locator("option")).toContainText(["Maya", "Leo (left)", "Sam (left)"]);
  await org.page.getByRole("button", { name: "Edit Dinner" }).click();
  await expect(org.page.getByRole("form", { name: "Edit Dinner" }).getByRole("checkbox", { name: /Leo \(left\)/ })).toBeChecked();

  await openTab(org.page, "Overview");
  await expect(org.page.getByTestId("members")).toContainText("Leo (left)");
  await expect(org.page.getByRole("heading", { name: "Who's in" })).toHaveText("Who's in 1");
  await expect(org.page.getByText("1 going")).toBeVisible();

  await org.page.goto("/trips");
  await expect(org.page.getByText("1 person · You are the organizer")).toBeVisible();
  await org.ctx.close();
  await leo.ctx.close();
  await sam.ctx.close();
});

async function accessible(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
}

test("the organizer edits the trip and members see it", async ({ browser }) => {
  const org = await createTripAs(browser, "Old name", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  await expect(leo.page.getByRole("button", { name: "Edit trip" })).toHaveCount(0);
  await org.page.getByRole("button", { name: "Edit trip" }).click();
  const form = org.page.getByRole("form", { name: "Trip settings" });
  await form.getByLabel("Trip name").fill("New name");
  await form.getByLabel("Destination").fill("Porto");
  await accessible(org.page);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(org.page.getByTestId("trip-name")).toHaveText("New name");
  await expect(form).toHaveCount(0);
  await expect(leo.page.getByTestId("trip-name")).toHaveText("New name", { timeout: 15_000 });
  await org.ctx.close();
  await leo.ctx.close();
});

test("dates locked while the edit form is open are kept, and cannot then be cleared", async ({ browser }) => {
  const org = await createTripAs(browser, "Locking", "Maya");
  await org.page.getByRole("button", { name: "Edit trip" }).click();
  const form = org.page.getByRole("form", { name: "Trip settings" });
  await lockMay3to4(org.page);
  await expect(form.getByLabel("Start date")).toHaveValue("2027-05-03");
  await expect(form.getByLabel("End date")).toHaveValue("2027-05-04");
  await form.getByLabel("End date").fill("");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert")).toHaveText("The dates are locked, so keep both a start and an end date.");
  await form.getByLabel("End date").fill("2027-05-06");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(org.page.getByTestId("dates-locked")).toHaveText("Dates locked: May 3 to May 6");
  await org.ctx.close();
});

test("a member leaves, drops out of new splits, and can rejoin", async ({ browser }) => {
  const org = await createTripAs(browser, "Leaving", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  // Leo owes half of a dinner: leaving says so and does not block.
  await openTab(org.page, "Budget");
  await openAddForm(org.page, "expense");
  const add = org.page.getByRole("form", { name: "Add expense" });
  await add.getByLabel("What was it for?").fill("Dinner");
  await add.getByLabel("Amount").fill("90");
  await expect(add.getByRole("checkbox", { name: /Leo/ })).toBeChecked({ timeout: 15_000 });
  await add.getByRole("button", { name: "Add expense" }).click();
  await expect(org.page.getByTestId("balance").filter({ hasText: "Leo" })).toContainText("owes $45.00");

  await leo.page.getByRole("button", { name: "Leave trip" }).click();
  await expect(leo.page.getByText("You still owe $45.00.")).toBeVisible();
  await expect(leo.page.getByText("Your votes, free days and spending limit are removed.")).toBeVisible();
  await expect(leo.page.getByText("Expenses, payments, planned costs, itinerary items and suggestions stay")).toBeVisible();
  await accessible(leo.page);
  await leo.page.getByRole("button", { name: "Yes, leave" }).click();
  await expect(leo.page).toHaveURL(/\/trips$/);
  await expect(leo.page.getByTestId("my-trips-empty")).toBeVisible();

  await openTab(org.page, "Overview");
  await expect(org.page.getByTestId("members")).toContainText("Leo (left)", { timeout: 15_000 });
  await openTab(org.page, "Budget");
  await expect(add.getByRole("checkbox", { name: /Leo/ })).toHaveCount(0);

  await leo.page.goto(org.inviteUrl);
  await leo.page.getByLabel("Your name").fill("Leo");
  await leo.page.getByRole("button", { name: "Join trip" }).click();
  await expect(leo.page.getByTestId("members")).toContainText("Leo");
  await expect(leo.page.getByTestId("members")).not.toContainText("(left)");
  await org.ctx.close();
  await leo.ctx.close();
});

test("the organizer deletes the trip by typing its name", async ({ browser }) => {
  const org = await createTripAs(browser, "Doomed", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  await org.page.getByRole("button", { name: "Delete trip" }).click();
  await expect(org.page.getByText("This deletes “Doomed” for you and Leo. It cannot be undone.")).toBeVisible();
  await expect(org.page.getByTestId("trip-contents")).toContainText("0 expenses");
  await expect(org.page.getByTestId("trip-contents")).toContainText("The member list and the invite link");
  const confirm = org.page.getByRole("button", { name: "Delete for everyone" });
  await expect(confirm).toBeDisabled();
  await org.page.getByLabel("Type the trip name to confirm").fill("Doomed");
  await accessible(org.page);
  await confirm.click();
  await expect(org.page).toHaveURL(/\/trips$/);
  await expect(org.page.getByTestId("my-trips-empty")).toBeVisible();
  await expect(leo.page.getByRole("heading", { name: "This trip is private" })).toBeVisible({ timeout: 15_000 });
  await org.ctx.close();
  await leo.ctx.close();
});

test("deleting my data says what will happen and hands the trip over", async ({ browser }) => {
  const org = await createTripAs(browser, "Handed over", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  await org.page.goto("/trips/new");
  await org.page.getByLabel("Trip name").fill("Only mine");
  await org.page.getByLabel("Where to (rough idea is fine)").fill("Porto");
  await org.page.getByLabel("How many people?").fill("2");
  await org.page.getByLabel("Your name").fill("Maya");
  await org.page.getByRole("button", { name: "Create trip" }).click();
  await expect(org.page.getByTestId("trip-name")).toHaveText("Only mine");

  await org.page.goto("/account");
  await org.page.getByRole("button", { name: "Delete my data" }).click();
  const plan = org.page.getByTestId("deletion-plan");
  await expect(plan).toContainText("This browser's guest session is deleted.");
  await expect(plan).toContainText("Deleted for everyone, with everything in them:Only mine");
  await expect(plan).toContainText("Passed to a new organizer:Handed over → Leo");
  const confirm = org.page.getByRole("button", { name: "Delete for good" });
  await expect(confirm).toBeDisabled();
  await org.page.getByLabel('Type "delete" to confirm').fill("delete");
  await accessible(org.page);
  // A deadlock the first time is retried without bothering anyone.
  let calls = 0;
  await org.page.route("**/rest/v1/rpc/delete_my_account", (route) =>
    ++calls === 1 ? route.fulfill({ status: 500, json: { code: "40P01", message: "deadlock detected" } }) : route.continue(),
  );
  await confirm.click();
  await expect(org.page.getByText("Your data has been deleted.")).toBeVisible();
  await expect(org.page.getByRole("button", { name: "Delete my data" })).toHaveCount(0);
  expect(calls).toBe(2);
  await org.page.goto("/trips");
  await expect(org.page.getByTestId("my-trips-empty")).toBeVisible();
  await leo.page.reload();
  await expect(leo.page.getByTestId("members")).toContainText("Former member (left)");
  await expect(leo.page.getByRole("button", { name: "Delete trip" })).toBeVisible();
  await org.ctx.close();
  await leo.ctx.close();
});

test("the privacy page is linked and readable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Privacy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy", level: 1 })).toBeVisible();
  await accessible(page);
});

test("a payer who leaves while the expense form is open stays selected", async ({ browser }) => {
  const org = await createTripAs(browser, "Payer", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  const tripId = new URL(org.page.url()).pathname.split("/").pop()!;
  await openTab(org.page, "Budget");
  await openAddForm(org.page, "expense");
  const add = org.page.getByRole("form", { name: "Add expense" });
  const payer = add.getByLabel("Paid by");
  await expect(payer.locator("option")).toHaveText(["Maya", "Leo"], { timeout: 15_000 });
  await payer.selectOption({ label: "Leo" });
  depart(tripId, "Leo");
  // The page has heard about it once Leo can no longer share the cost.
  await expect(add.getByRole("checkbox", { name: /Leo/ })).toHaveCount(0, { timeout: 15_000 });
  await expect(payer.locator("option:checked")).toHaveText("Leo (left)");
  await org.ctx.close();
  await leo.ctx.close();
});

test("deleting my data stops to show a list that has changed", async ({ browser }) => {
  const org = await createTripAs(browser, "Stale", "Maya");
  const leo = await joinAs(browser, org.inviteUrl, "Leo");
  const tripId = new URL(org.page.url()).pathname.split("/").pop()!;
  await org.page.goto("/account");
  await org.page.getByRole("button", { name: "Delete my data" }).click();
  const plan = org.page.getByTestId("deletion-plan");
  await expect(plan).toContainText("Passed to a new organizer:Stale → Leo");
  const typed = org.page.getByLabel('Type "delete" to confirm');
  await typed.fill("delete");
  depart(tripId, "Leo");
  const confirm = org.page.getByRole("button", { name: "Delete for good" });
  await confirm.click();
  await expect(plan).toContainText("Deleted for everyone, with everything in them:Stale");
  await expect(org.page.locator("main").getByRole("alert")).toContainText("Your trips changed");
  await expect(typed).toHaveValue("");
  await expect(confirm).toBeDisabled();
  expect(psql(`select count(*) from public.trips where id = '${tripId}'`)).toBe("1");
  await typed.fill("delete");
  await confirm.click();
  await expect(org.page.getByText("Your data has been deleted.")).toBeVisible();
  expect(psql(`select count(*) from public.trips where id = '${tripId}'`)).toBe("0");
  await org.ctx.close();
  await leo.ctx.close();
});
