import { expect, test } from "@playwright/test";
import { createTripAs, openTab, openAddForm } from "./helpers";

test("recording a booking replaces its planned cost in the budget, without counting twice", async ({ browser }) => {
  const { ctx, page } = await createTripAs(browser, "Booking trip", "Maya");

  await openTab(page, "Budget");
  const budget = page.getByRole("region", { name: "Budget", exact: true });
  await budget.getByLabel("Budget amount").fill("5000");
  await budget.getByRole("button", { name: "Save budget" }).click();
  await openAddForm(budget, "cost");
  await budget.getByLabel("What is the cost for?").fill("Hotel");
  await budget.getByLabel(/^Amount/).fill("1400");
  await budget.getByLabel("Category").selectOption({ label: "Accommodation" });
  await budget.getByLabel("Price is").selectOption({ label: "Per group" });
  await budget.getByRole("button", { name: "Add planned cost" }).click();
  await expect(budget.getByTestId("budget-item")).toHaveCount(1);

  await openTab(page, "Bookings");
  const records = page.getByRole("region", { name: "Booking records" });
  await records.getByRole("button", { name: "Record a booking" }).click();
  await expect(records.getByLabel("What is booked?")).toBeFocused();
  await records.getByLabel("What is booked?").fill("Casa do Sol");
  await records.getByLabel("Total amount").fill("abc");
  await records.getByRole("button", { name: "Save booking" }).click();
  await expect(records.getByRole("alert")).toContainText("Enter the total");
  await records.getByLabel("Total amount").fill("1500");
  await records.getByLabel("Status").selectOption({ label: "Booking pending" });
  await records.getByLabel("Replaces planned cost").selectOption({ label: "Hotel" });
  await records.getByText("Reference, link, dates and notes").click();
  await records.getByLabel("Reference number").fill("AB12");
  await records.getByRole("button", { name: "Save booking" }).click();
  const record = records.getByTestId("booking-record");
  await expect(record).toContainText("Booking pending");
  await expect(record).toContainText("AB12");
  await expect(records.getByRole("button", { name: "Record a booking" })).toBeFocused();

  // Pending does not count.
  await openTab(page, "Budget");
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Planned\s*\$1,400\.00/);
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Confirmed\s*\$0\.00/);

  await openTab(page, "Bookings");
  await records.getByRole("button", { name: "Edit Casa do Sol" }).click();
  await records.getByLabel("Status").selectOption({ label: "Booked" });
  await records.getByRole("button", { name: "Save booking" }).click();
  await expect(record).toContainText("Booked");

  await page.reload();
  await openTab(page, "Budget");
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Planned\s*\$1,500\.00/);
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Confirmed\s*\$1,500\.00/);
  await expect(budget.getByTestId("budget-item")).toContainText("Booked: Casa do Sol");

  await openTab(page, "Bookings");
  await records.getByRole("button", { name: "Remove Casa do Sol" }).click();
  await records.getByRole("button", { name: "Confirm removing Casa do Sol" }).click();
  await expect(record).toHaveCount(0);
  await openTab(page, "Budget");
  await expect(budget.getByTestId("budget-dashboard")).toContainText(/Planned\s*\$1,400\.00/);
  await ctx.close();
});

test("describing a trip fills in the planner without any AI key", async ({ page }) => {
  await page.goto("/plan");
  await page.getByLabel("Describe your trip (optional)").fill("We are four friends traveling from London for five days. Our total budget is $5,000. Beaches and great food.");
  await page.getByRole("button", { name: "Fill in the steps" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Filled in" })).toContainText("4 people, 4 nights, $5,000.00 total, leaving from London");
  await expect(page.getByLabel("Budget amount", { exact: true })).toHaveValue("5000");
  await expect(page.getByLabel("How many people?")).toHaveValue("4");
});
