import { expect, test } from "@playwright/test";
import { createTripAs, openTab, openAddForm } from "./helpers";

test("an over-budget trip shows what could be skipped, and removes it only when asked", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Savings trip", "Maya");
  await openTab(page, "Budget");
  const budget = page.getByRole("region", { name: "Budget", exact: true });
  await budget.getByLabel("Budget amount").fill("1000");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await expect(budget.getByTestId("budget-summary")).toContainText("$1,000.00");

  const add = async (title: string, category: string, amount: string) => {
    await openAddForm(budget, "cost");
    const form = budget.getByRole("form", { name: "Add planned cost" });
    await form.getByLabel("What is the cost for?").fill(title);
    await form.getByLabel(/^Category/).selectOption({ label: category });
    await form.getByLabel(/^Amount/).fill(amount);
    await form.getByLabel("Price is").selectOption({ label: "Per group" });
    await form.getByRole("button", { name: "Add planned cost" }).click();
    await expect(budget.getByTestId("budget-item").filter({ hasText: title })).toBeVisible();
  };
  const savings = budget.getByRole("region", { name: "Ways to get back under budget" });

  await add("Stay", "Accommodation", "900");
  await expect(savings).toHaveCount(0);
  await add("Boat tour", "Activities", "200");
  await add("Tram passes", "Transport", "50");

  await expect(savings.getByTestId("saving")).toHaveCount(2);
  await expect(savings).not.toContainText("Stay");
  await savings.getByRole("checkbox", { name: /Tram passes/ }).check();
  await expect(savings.getByRole("status")).toContainText("Saves $50.00. You would still be $100.00 over.");
  await savings.getByRole("checkbox", { name: /Boat tour/ }).check();
  await expect(savings.getByRole("status")).toContainText("You would be $100.00 under budget.");
  await savings.getByRole("checkbox", { name: /Tram passes/ }).uncheck();
  await savings.getByRole("button", { name: "Remove from budget" }).click();
  await expect(budget.getByTestId("budget-item")).toHaveCount(3);
  await savings.getByRole("button", { name: "Yes, remove" }).click();
  await expect(budget.getByTestId("budget-item")).toHaveCount(2);
  await expect(savings).toHaveCount(0);
  await ctx.close();
});
