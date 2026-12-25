import { expect, test } from "@playwright/test";
import { psql } from "../tests/helpers/db";
import { createTripAs, joinAs, openTab } from "./helpers";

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
