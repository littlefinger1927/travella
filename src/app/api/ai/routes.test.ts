import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as ideasRoute } from "./ideas/route";
import { POST as planRoute } from "./plan/route";

const input = {
  budgetMinor: 500_000,
  budgetMode: "total",
  people: 2,
  departureCity: "Chicago",
  departureRegion: "north_america",
  destinationMode: "pick_for_us",
  destinationId: null,
  nights: 1,
  startDate: null,
  interests: ["food"],
  style: "balanced",
  accommodation: "hotel",
  includeFlights: false,
  dietary: ["halal"],
  accessibility: [],
};
const idea = { name: "Porto", country: "Portugal", why: "Food." };
const gemini = (output: unknown) =>
  vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(output) }] }] })));
const post = (route: (r: Request) => Promise<Response>, body: unknown) => route(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }));
const day = [{ title: "Walk", priceUsd: 0, timeOfDay: "morning" }];
const draft = { flight: { low: 0, high: 0 }, lodging: { low: 100, high: 100 }, food: { low: 40, high: 40 }, transport: { low: 10, high: 10 }, days: [day, day] };

describe("AI idea and plan routes (fake Gemini, never the live API)", () => {
  beforeEach(() => {
    vi.stubEnv("AI_PLANNING_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is off without the switch", async () => {
    vi.stubEnv("AI_PLANNING_ENABLED", "false");
    expect((await post(ideasRoute, { input })).status).toBe(503);
    expect((await post(planRoute, { input, idea })).status).toBe(503);
  });

  it("returns three ideas and sends no food or access needs", async () => {
    const fake = gemini({ ideas: [idea, { ...idea, name: "Lyon", country: "France" }, { ...idea, name: "Bologna", country: "Italy" }] });
    vi.stubGlobal("fetch", fake);
    const response = await post(ideasRoute, { input });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { ideas: unknown[] }).ideas).toHaveLength(3);
    expect(String(fake.mock.calls[0][1].body)).not.toContain("halal");
  });

  it("returns a finished plan, and nothing at all for an incomplete reply", async () => {
    vi.stubGlobal("fetch", gemini({ ...draft, lodging: undefined }));
    expect((await post(planRoute, { input, idea })).status).toBe(502);
    vi.stubGlobal("fetch", gemini(draft));
    const response = await post(planRoute, { input, idea });
    expect(((await response.json()) as { plan: { priceConfidence: string; destination: string } }).plan).toMatchObject({ priceConfidence: "ai", destination: "Porto, Portugal" });
  });

  it("refuses bad answers before calling Gemini", async () => {
    const fake = gemini({});
    vi.stubGlobal("fetch", fake);
    expect((await post(ideasRoute, { input: { ...input, people: 0 } })).status).toBe(400);
    expect((await post(planRoute, { input, idea: { name: "" } })).status).toBe(400);
    expect(fake).not.toHaveBeenCalled();
  });
});
