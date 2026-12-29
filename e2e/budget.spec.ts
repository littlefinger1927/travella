import { expect, test, type Locator } from "@playwright/test";
import { createTripAs, joinAs, openTab, openAddForm } from "./helpers";

const addForm = (budget: Locator) => budget.getByRole("form", { name: "Add planned cost" });

async function addCost(
  budget: Locator,
  c: { title: string; category: string; amount: string; unit: "Per person" | "Per group"; forWho?: string },
) {
  await openAddForm(budget, "cost");
  const form = addForm(budget);
  await form.getByLabel("What is the cost for?").fill(c.title);
  await form.getByLabel(/^Category/).selectOption({ label: c.category });
  await form.getByLabel(/^Amount/).fill(c.amount);
  await form.getByLabel("Price is").selectOption({ label: c.unit });
  await form.getByLabel(/^For/).selectOption({ label: c.forWho ?? "Everyone" });
  await form.getByRole("button", { name: "Add planned cost" }).click();
  await expect(budget.getByTestId("budget-item").filter({ hasText: c.title })).toBeVisible();
}

test("a group plans a budget, keeps limits private, settles an estimate without double counting", async ({ browser }) => {
  const org = await createTripAs(browser, "Budget weekend", "Maya");
  const friend = await joinAs(browser, org.inviteUrl, "Leo");
  await expect(org.page.getByTestId("members")).toContainText("Leo");
  await openTab(org.page, "Budget");
  await openTab(friend.page, "Budget");
  const orgBudget = org.page.getByRole("region", { name: "Budget", exact: true });
  const friendBudget = friend.page.getByRole("region", { name: "Budget", exact: true });
  const orgDash = orgBudget.getByTestId("budget-dashboard");
  const friendDash = friendBudget.getByTestId("budget-dashboard");

  // Nothing set yet: the organizer gets the form, the friend a plain note.
  await expect(friendBudget.getByTestId("budget-summary")).toContainText("The organizer hasn't set a budget yet.");
  await expect(friendBudget.getByLabel("Budget amount")).toHaveCount(0);
  await expect(friendBudget.getByRole("button", { name: "Save budget" })).toHaveCount(0);

  // The organizer sets a total budget of 2,000.
  await orgBudget.getByLabel("Budget amount").fill("2000");
  await orgBudget.getByRole("button", { name: "Save budget" }).click();
  await expect(orgBudget.getByTestId("budget-summary")).toContainText("$2,000.00");
  await expect(friendBudget.getByTestId("budget-summary")).toContainText("$2,000.00");

  // A shared per-person flight (4 people x 300) and a per-group stay (400).
  await addCost(orgBudget, { title: "Flights", category: "Flights", amount: "300", unit: "Per person" });
  await addCost(orgBudget, { title: "Stay", category: "Accommodation", amount: "400", unit: "Per group" });
  await expect(orgDash).toContainText(/Planned\s*\$1,600\.00/);
  await expect(orgDash).toContainText(/Remaining\s*\$400\.00/);
  await expect(orgDash).toContainText(/Per person\s*\$400\.00/);
  await expect(orgDash).toContainText(/Daily average\s*Lock dates to see this/);
  await expect(orgBudget.getByTestId("budget-category-flights")).toContainText("$1,200.00");
  await expect(orgBudget.getByTestId("budget-category-accommodation")).toContainText("$400.00");
  // Categories with nothing in them are left out.
  await expect(orgBudget.getByTestId("budget-category-reserve")).toHaveCount(0);

  // Leo sees it live, but cannot change Maya's items.
  await expect(friendBudget.getByTestId("budget-item")).toHaveCount(2);
  await expect(friendDash).toContainText(/Planned\s*\$1,600\.00/);
  await expect(friend.page.getByRole("button", { name: "Edit Flights" })).toHaveCount(0);
  await expect(friend.page.getByRole("button", { name: "Remove Stay" })).toHaveCount(0);
  await expect(org.page.getByRole("button", { name: "Edit Flights" })).toBeVisible();

  // Leo sets a private limit. Maya never sees the amount and still waits for a range.
  await friendBudget.getByLabel("Your comfortable amount").fill("517.25");
  await friendBudget.getByRole("button", { name: "Save limit" }).click();
  await expect(friendBudget.getByLabel("Your comfortable amount")).toHaveValue("517.25");
  await expect(friendBudget.getByTestId("budget-guidance")).toContainText("Waiting for more people before showing a range.");
  await org.page.reload();
  await expect(orgBudget.getByTestId("budget-guidance")).toContainText("Waiting for more people before showing a range.");
  await expect(orgBudget.getByTestId("budget-guidance")).toContainText("1 of 4 people have set a limit");
  await expect(orgBudget.getByLabel("Your comfortable amount")).toHaveValue("");
  const orgText = (await org.page.locator("body").innerText()) + (await org.page.content());
  expect(orgText).not.toContain("517.25");
  expect(orgText).not.toContain("51725");

  // Expense in the same category: counted twice until the estimate is marked as spent.
  const orgExp = org.page.getByRole("region", { name: "Expenses", exact: true });
  await openAddForm(orgExp, "expense");
  await orgExp.getByLabel("What was it for?").fill("Hotel deposit");
  await orgExp.getByLabel("Amount").fill("400");
  await orgExp.getByLabel("Category").selectOption({ label: "Accommodation" });
  await orgExp.getByRole("button", { name: "Add expense" }).click();
  await expect(orgExp.getByTestId("expense").filter({ hasText: "Hotel deposit" })).toContainText("Accommodation");
  await expect(orgDash).toContainText(/Confirmed\s*\$400\.00/);
  await expect(orgDash).toContainText(/Planned\s*\$2,000\.00/);

  await org.page.getByRole("button", { name: "Mark Stay as spent" }).click();
  await org.page.getByRole("button", { name: "Link expense" }).click();
  const stay = orgBudget.getByTestId("budget-item").filter({ hasText: "Stay" });
  await expect(stay).toContainText("Settled by expense");
  // Planned drops back to 1,600: the estimate no longer counts, the expense does.
  await expect(orgDash).toContainText(/Planned\s*\$1,600\.00/);
  await expect(orgDash).toContainText(/Confirmed\s*\$400\.00/);
  await expect(orgDash).toContainText(/Remaining\s*\$400\.00/);
  await expect(friendDash).toContainText(/Planned\s*\$1,600\.00/);
  await expect(friendBudget.getByTestId("budget-item").filter({ hasText: "Stay" })).toContainText("Settled by expense");

  // Undo puts the estimate back; link it again.
  await org.page.getByRole("button", { name: "Undo Stay as spent" }).click();
  await expect(orgDash).toContainText(/Planned\s*\$2,000\.00/);
  await org.page.getByRole("button", { name: "Mark Stay as spent" }).click();
  await org.page.getByRole("button", { name: "Link expense" }).click();
  await expect(orgDash).toContainText(/Planned\s*\$1,600\.00/);

  // Go over budget: 700 more makes 2,300 planned against 2,000.
  await addCost(orgBudget, { title: "Extras", category: "Other", amount: "700", unit: "Per group" });
  await expect(orgBudget.getByTestId("budget-over")).toContainText("Over budget by $300.00");
  await expect(friendBudget.getByTestId("budget-over")).toContainText("Over budget by $300.00");
  await expect(orgDash).toContainText(/Over budget\s*▲\s*\$300\.00/);

  // An individual cost counts once, for that person.
  await addCost(orgBudget, { title: "Spa day", category: "Activities", amount: "90", unit: "Per person", forWho: "Leo" });
  await expect(orgBudget.getByTestId("budget-item").filter({ hasText: "Spa day" })).toContainText("For Leo");
  await expect(orgBudget.getByTestId("budget-category-activities")).toContainText("$90.00");

  // Removing takes two steps; cancelling keeps it.
  await org.page.getByRole("button", { name: "Remove Extras" }).click();
  await org.page.getByRole("button", { name: "Cancel removing Extras" }).click();
  await expect(org.page.getByRole("button", { name: "Remove Extras" })).toBeVisible();
  await org.page.getByRole("button", { name: "Remove Extras" }).click();
  await org.page.getByRole("button", { name: "Confirm removing Extras" }).click();
  await expect(orgBudget.getByTestId("budget-item").filter({ hasText: "Extras" })).toHaveCount(0);
  await expect(friendBudget.getByTestId("budget-item").filter({ hasText: "Extras" })).toHaveCount(0);
  await expect(orgBudget.getByTestId("budget-over")).toHaveCount(0);

  // The currency is now fixed for the organizer.
  await expect(org.page.getByRole("region", { name: "Expenses", exact: true }).getByLabel("Currency")).toBeDisabled();

  await org.ctx.close();
  await friend.ctx.close();
});

test("a per-person budget follows the size of the group, and bad input is explained", async ({ browser }) => {
  const org = await createTripAs(browser, "Per person trip", "Maya");
  await openTab(org.page, "Budget");
  const budget = org.page.getByRole("region", { name: "Budget", exact: true });

  await budget.getByLabel("Budget amount").fill("abc");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByRole("alert")).toContainText("Enter the amount");

  // 4 people were planned when the trip was created.
  await budget.getByLabel("Budget amount").fill("500");
  await budget.getByLabel("Budget is").selectOption({ label: "Per person" });
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByTestId("budget-summary")).toContainText("$500.00 per person");
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Remaining\s*\$2,000\.00/);

  // Checks before anything is sent.
  await openAddForm(budget, "cost");
  const add = budget.getByRole("button", { name: "Add planned cost" });
  await add.click();
  await expect(budget.getByRole("alert")).toContainText("Say what the cost is for");
  await addForm(budget).getByLabel("What is the cost for?").fill("Rental car");
  await add.click();
  await expect(budget.getByRole("alert")).toContainText("Enter the amount");
  await expect(budget.getByTestId("budget-item")).toHaveCount(0);

  // Clearing the budget. A saved budget folds its editor away.
  await budget.getByRole("button", { name: "Edit budget" }).click();
  await budget.getByRole("button", { name: "Clear budget" }).click();
  await expect(budget.getByTestId("budget-summary")).toContainText("No budget yet");

  await org.ctx.close();
});

test("an outsider with a trip link sees no budget data", async ({ browser }) => {
  const org = await createTripAs(browser, "Private budget", "Maya");
  await openTab(org.page, "Budget");
  const budget = org.page.getByRole("region", { name: "Budget", exact: true });
  await budget.getByLabel("Budget amount").fill("1234");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByTestId("budget-summary")).toContainText("$1,234.00");
  await addCost(budget, { title: "Secret villa", category: "Accommodation", amount: "999", unit: "Per group" });

  const outsiderCtx = await browser.newContext();
  const outsider = await outsiderCtx.newPage();
  await outsider.goto(org.page.url());
  await expect(outsider.getByText("You are not a member of this trip.")).toBeVisible();
  await expect(outsider.getByRole("heading", { name: "Budget" })).toHaveCount(0);
  await expect(outsider.getByText("Secret villa")).toHaveCount(0);
  await expect(outsider.getByText("$1,234.00")).toHaveCount(0);
  await outsiderCtx.close();
  await org.ctx.close();
});
