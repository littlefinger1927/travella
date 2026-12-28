import { expect, test } from "@playwright/test";
import { buildAiPlan, parseDraft } from "../src/lib/ai/ideas";
import type { PlannerInput } from "../src/lib/planner";
import { openTab } from "./helpers";

// Gemini is faked in the browser, so this never spends anything and always says the same thing.
const idea = { name: "Porto", country: "Portugal", why: "Great food by the river." };
const day = [{ title: "Walk the river", priceUsd: 0, timeOfDay: "afternoon" }];

test("ideas from Gemini can be drafted and turned into a trip", async ({ page }) => {
  await page.route("**/api/ai/interpret", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/ai/ideas", (route) =>
    route.fulfill({ json: { ideas: [idea, { ...idea, name: "Lyon", country: "France" }, { ...idea, name: "Oaxaca", country: "Mexico" }] } }),
  );
  await page.route("**/api/ai/plan", async (route) => {
    const { input } = route.request().postDataJSON() as { input: PlannerInput };
    const draft = parseDraft(
      { flight: { low: 500, high: 700 }, lodging: { low: 90, high: 130 }, food: { low: 40, high: 60 }, transport: { low: 10, high: 10 }, days: Array.from({ length: input.nights + 1 }, () => day) },
      input,
    )!;
    await route.fulfill({ json: { plan: buildAiPlan(input, idea, draft) } });
  });

  await page.goto("/plan");
  const form = page.getByRole("form", { name: "Trip builder" });
  const next = page.getByRole("button", { name: "Next", exact: true });
  await form.getByLabel("Budget amount", { exact: true }).fill("9000");
  await form.getByLabel("How many people?").fill("4");
  await next.click();
  await form.getByLabel("Departure city").fill("Chicago");
  await form.getByLabel("Departure region").selectOption({ label: "North America" });
  await form.getByLabel("Nights", { exact: true }).fill("2");
  await next.click();
  await next.click();
  await page.getByRole("button", { name: "Show my plans" }).click();

  await page.getByRole("button", { name: "Get ideas from Gemini" }).click();
  await expect(page.getByTestId("ai-idea")).toHaveCount(3);
  await page.getByRole("button", { name: "Plan Porto" }).click();
  const plan = page.getByTestId("ai-plan");
  await expect(plan).toContainText("AI estimate, not checked");
  await plan.getByLabel("Name to start this trip with").fill("Maya");
  await plan.getByRole("button", { name: "Turn into a trip" }).click();

  await expect(page).toHaveURL(/\/trips\//);
  await openTab(page, "Itinerary");
  await expect(page.getByTestId("plan-proposal")).toContainText("AI estimate, not checked");
  await page.getByTestId("plan-proposal").getByRole("button", { name: /Apply .* to trip/ }).click();
  await expect(page.getByTestId("plan-proposal")).toContainText("labelled as AI estimates");
});
