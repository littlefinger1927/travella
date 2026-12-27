import { describe, expect, it } from "vitest";
import { interpretWithGemini } from "./gemini";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const done = (text: string) => ({ status: "completed", steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text }] }] });

describe("interpretWithGemini (fixture responses, never the live API)", () => {
  const options = { apiKey: "k", model: "m" };

  it("sends a stateless structured request and returns only checked values", async () => {
    let sent: { url: string; init: RequestInit } | undefined;
    const fake = (async (url: string, init: RequestInit) => {
      sent = { url, init };
      return reply(done('{"people":4,"nights":200,"interests":["food","lava"]}'));
    }) as unknown as typeof fetch;
    expect(await interpretWithGemini("four of us", { ...options, fetch: fake })).toEqual({ people: "4", interests: ["food"] });
    expect(sent!.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect((sent!.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
    const body = JSON.parse(sent!.init.body as string);
    expect(body).toMatchObject({ model: "m", store: false, response_format: { type: "text", mime_type: "application/json" } });
  });

  it("gives null on an error status, an unfinished reply, bad JSON or a network failure", async () => {
    const cases: (() => Promise<Response>)[] = [
      async () => reply({}, 429),
      async () => reply({ status: "failed", steps: [] }),
      async () => reply(done("not json")),
      async () => {
        throw new Error("offline");
      },
    ];
    for (const c of cases) expect(await interpretWithGemini("x", { ...options, fetch: c as unknown as typeof fetch })).toBeNull();
  });
});
