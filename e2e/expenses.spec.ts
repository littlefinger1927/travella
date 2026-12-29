import { expect, test } from "@playwright/test";
import { createTripAs, joinAs, openTab, openAddForm } from "./helpers";

test("a group records expenses and settles up, live", async ({ browser }) => {
  const org = await createTripAs(browser, "Lisbon weekend", "Maya");
  const friend = await joinAs(browser, org.inviteUrl, "Leo");
  await expect(org.page.getByTestId("members")).toContainText("Leo");
  await openTab(org.page, "Budget");
  await openTab(friend.page, "Budget");
  const orgExp = org.page.getByRole("region", { name: "Expenses", exact: true });
  const friendExp = friend.page.getByRole("region", { name: "Expenses", exact: true });

  await expect(orgExp.getByText("Add an expense to see who owes whom.")).toBeVisible();
  await openAddForm(friendExp, "expense");
  await expect(friendExp.getByLabel("What was it for?")).toBeVisible();

  // Maya paid 90.00 for dinner, split between both of them.
  await openAddForm(orgExp, "expense");
  await orgExp.getByLabel("What was it for?").fill("Dinner");
  await orgExp.getByLabel("Amount").fill("90.00");
  await expect(orgExp.getByLabel("Paid by")).toHaveValue(/.+/);
  await expect(orgExp.getByRole("checkbox", { name: "Maya" })).toBeChecked();
  await expect(orgExp.getByRole("checkbox", { name: "Leo" })).toBeChecked();
  await orgExp.getByRole("button", { name: "Add expense" }).click();

  const dinner = orgExp.getByTestId("expense").filter({ hasText: "Dinner" });
  await expect(dinner).toBeVisible();
  await expect(dinner).toContainText("$90.00");
  await expect(dinner).toContainText("Paid by Maya");
  await expect(dinner).toContainText("Split between Maya, Leo");
  // The form comes back empty.
  await expect(orgExp.getByLabel("What was it for?")).toHaveValue("");

  // Words, not just colour, say who owes and who is owed.
  const balance = (who: string) => orgExp.getByTestId("balance").filter({ hasText: who });
  await expect(balance("Leo")).toContainText("owes $45.00");
  await expect(balance("Maya")).toContainText("is owed $45.00");
  await expect(orgExp.getByTestId("transfer")).toHaveCount(1);
  await expect(orgExp.getByTestId("transfer")).toContainText("Leo pays Maya $45.00");

  // Leo sees it live, without reloading.
  await expect(friendExp.getByTestId("expense").filter({ hasText: "Dinner" })).toContainText("$90.00");
  await expect(friendExp.getByTestId("transfer")).toContainText("Leo pays Maya $45.00");

  // Leo cannot change Maya's expense; Maya can.
  await expect(friend.page.getByRole("button", { name: "Edit Dinner" })).toHaveCount(0);
  await expect(friend.page.getByRole("button", { name: "Remove Dinner" })).toHaveCount(0);
  await expect(org.page.getByRole("button", { name: "Edit Dinner" })).toBeVisible();

  // The currency is organizer-only, and fixed once there is an expense.
  await expect(orgExp.getByLabel("Currency")).toBeDisabled();
  await expect(friendExp.getByLabel("Currency")).toHaveCount(0);

  // Leo records the payment: the form is prefilled from the suggestion.
  await friend.page.getByRole("button", { name: "Record payment Leo to Maya" }).click();
  await expect(friendExp.getByLabel("Payment amount")).toHaveValue("45.00");
  await friendExp.getByRole("button", { name: "Save payment" }).click();
  await expect(friendExp.getByText("All settled up.")).toBeVisible();
  await expect(orgExp.getByText("All settled up.")).toBeVisible();
  await expect(orgExp.getByTestId("transfer")).toHaveCount(0);
  await expect(orgExp.getByTestId("payment")).toContainText("Leo paid Maya $45.00");
  await expect(balance("Leo")).toContainText("is settled up");

  // Leo paid 10.01 for snacks, split two ways: the odd cent goes to the first member (Maya).
  await openAddForm(friendExp, "expense");
  await friendExp.getByLabel("What was it for?").fill("Snacks");
  await friendExp.getByLabel("Amount").fill("10.01");
  await friendExp.getByLabel("Paid by").selectOption({ label: "Leo" });
  await friendExp.getByRole("button", { name: "Add expense" }).click();
  await expect(friendExp.getByTestId("transfer")).toContainText("Maya pays Leo $5.01");
  await expect(orgExp.getByTestId("transfer")).toContainText("Maya pays Leo $5.01");

  // Leo edits his expense: now only Leo shares it, so nobody owes anyone for it.
  await friend.page.getByRole("button", { name: "Edit Snacks" }).click();
  const editForm = friendExp.getByRole("form", { name: "Edit Snacks" });
  await editForm.getByRole("checkbox", { name: "Maya" }).uncheck();
  await editForm.getByRole("button", { name: "Save changes" }).click();
  await expect(friendExp.getByTestId("expense").filter({ hasText: "Snacks" })).toContainText("Just one person");
  await expect(friendExp.getByText("All settled up.")).toBeVisible();
  await expect(orgExp.getByText("All settled up.")).toBeVisible();

  // Maya removes the dinner after a cancelled attempt; Leo sees it vanish and the payment now
  // leaves Leo owed.
  await org.page.getByRole("button", { name: "Remove Dinner" }).click();
  await org.page.getByRole("button", { name: "Cancel removing Dinner" }).click();
  await expect(org.page.getByRole("button", { name: "Remove Dinner" })).toBeVisible();
  await org.page.getByRole("button", { name: "Remove Dinner" }).click();
  await org.page.getByRole("button", { name: "Confirm removing Dinner" }).click();
  await expect(orgExp.getByTestId("expense").filter({ hasText: "Dinner" })).toHaveCount(0);
  await expect(friendExp.getByTestId("expense").filter({ hasText: "Dinner" })).toHaveCount(0);
  await expect(friendExp.getByTestId("transfer")).toContainText("Maya pays Leo $45.00");

  await org.ctx.close();
  await friend.ctx.close();
});

test("the organizer can pick the currency before any money is recorded", async ({ browser }) => {
  const org = await createTripAs(browser, "Tokyo trip", "Maya");
  const friend = await joinAs(browser, org.inviteUrl, "Leo");
  await expect(org.page.getByTestId("members")).toContainText("Leo");
  await openTab(org.page, "Budget");
  await openTab(friend.page, "Budget");
  const exp = org.page.getByRole("region", { name: "Expenses", exact: true });
  const friendExp = friend.page.getByRole("region", { name: "Expenses", exact: true });

  await exp.getByLabel("Currency").selectOption("JPY");
  await expect(exp.getByLabel("Currency")).toHaveValue("JPY");
  // Leo sees the currency as text and the form follows it live.
  await expect(friendExp.getByText("JPY", { exact: true }).first()).toBeVisible();

  // Yen have no fraction digits.
  await openAddForm(exp, "expense");
  await exp.getByLabel("What was it for?").fill("Ramen");
  await exp.getByLabel("Amount").fill("1500.50");
  await exp.getByRole("button", { name: "Add expense" }).click();
  await expect(exp.getByRole("alert")).toContainText("whole number");

  await exp.getByLabel("Amount").fill("1,500");
  await exp.getByRole("button", { name: "Add expense" }).click();
  await expect(exp.getByTestId("expense").filter({ hasText: "Ramen" })).toContainText("¥1,500");
  await expect(exp.getByTestId("transfer")).toContainText("Leo pays Maya ¥750");
  await expect(exp.getByLabel("Currency")).toBeDisabled();

  await org.ctx.close();
  await friend.ctx.close();
});

test("the form explains what is wrong before sending anything", async ({ browser }) => {
  const org = await createTripAs(browser, "Checks trip", "Maya");
  await openTab(org.page, "Budget");
  const exp = org.page.getByRole("region", { name: "Expenses", exact: true });
  await openAddForm(exp, "expense");
  const add = exp.getByRole("button", { name: "Add expense" });

  await add.click();
  await expect(exp.getByRole("alert")).toContainText("Say what it was for");
  await exp.getByLabel("What was it for?").fill("Taxi");
  await exp.getByLabel("Amount").fill("0");
  await add.click();
  await expect(exp.getByRole("alert")).toContainText("Enter the amount");
  await exp.getByLabel("Amount").fill("12.345");
  await add.click();
  await expect(exp.getByRole("alert")).toContainText("Enter the amount");
  await exp.getByLabel("Amount").fill("12.50");
  await exp.getByRole("checkbox", { name: "Maya" }).uncheck();
  await add.click();
  await expect(exp.getByRole("alert")).toContainText("at least one person");
  await expect(exp.getByTestId("expense")).toHaveCount(0);

  await exp.getByRole("checkbox", { name: "Maya" }).check();
  await add.click();
  await expect(exp.getByTestId("expense")).toContainText("$12.50");
  // Alone, nobody owes anybody: it is already settled.
  await expect(exp.getByText("All settled up.")).toBeVisible();

  await org.ctx.close();
});

test("an outsider with a trip link sees no expense data", async ({ browser }) => {
  const org = await createTripAs(browser, "Private money", "Maya");
  await openTab(org.page, "Budget");
  const exp = org.page.getByRole("region", { name: "Expenses", exact: true });
  await openAddForm(exp, "expense");
  await exp.getByLabel("What was it for?").fill("Secret dinner");
  await exp.getByLabel("Amount").fill("42");
  await exp.getByRole("button", { name: "Add expense" }).click();
  await expect(exp.getByTestId("expense")).toContainText("Secret dinner");

  const outsiderCtx = await browser.newContext();
  const outsider = await outsiderCtx.newPage();
  await outsider.goto(org.page.url());
  await expect(outsider.getByText("You are not a member of this trip.")).toBeVisible();
  await expect(outsider.getByRole("heading", { name: "Expenses" })).toHaveCount(0);
  await expect(outsider.getByText("Secret dinner")).toHaveCount(0);
  await outsiderCtx.close();
  await org.ctx.close();
});
