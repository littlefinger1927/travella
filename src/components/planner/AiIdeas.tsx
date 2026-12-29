"use client";

import { useEffect, useState } from "react";
import type { Idea } from "@/lib/ai/ideas";
import { formatMoney } from "@/lib/money";
import type { PlannerInput, TripPlan } from "@/lib/planner";
import { FitStatus, PlanAssumptions, PlanBreakdown, PlanItinerary } from "./PlanParts";

const usd = (minor: number) => formatMoney(minor, "USD");
const BUSY = "Gemini is busy. Try again in a minute. Your sample plans are still here.";
const TOO_MANY = "You've asked a few times in a row. Wait a minute and try again.";

type Props = {
  input: PlannerInput;
  name: string;
  onName: (v: string) => void;
  startingId: string | null;
  error: string | null;
  tripLink: string | null;
  onStart: (plan: TripPlan, input: PlannerInput) => void;
};

/** Ask a route that answers with one named field. Throws the message to show. */
async function ask<T>(url: string, body: unknown, field: string): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const value = response?.ok ? ((await response.json().catch(() => null)) as Record<string, unknown> | null)?.[field] : null;
  if (!value) throw new Error(response?.status === 429 ? TOO_MANY : BUSY);
  return value as T;
}

/** Places and a day-by-day draft from Gemini. Shown only when the site has AI turned on. */
export function AiIdeas({ input, name, onName, startingId, error, tripLink, onStart }: Props) {
  const [on, setOn] = useState(false);
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [plan, setPlan] = useState<TripPlan | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/ai/interpret")
      .then((r) => r.json())
      .then((b) => live && setOn(b.enabled === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!on) return null;

  async function run(waiting: string, action: () => Promise<void>) {
    setProblem("");
    setBusy(waiting);
    try {
      await action();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : BUSY);
    }
    setBusy("");
  }

  const getIdeas = () =>
    run("Gemini is thinking of places...", async () => {
      setPlan(null);
      setIdeas(await ask<Idea[]>("/api/ai/ideas", { input }, "ideas"));
    });
  const draft = (idea: Idea) =>
    run(`Gemini is drafting ${idea.name}. This can take half a minute...`, async () => {
      setPlan(null);
      setPlan(await ask<TripPlan>("/api/ai/plan", { input, idea }, "plan"));
    });
  const unmentioned = input.dietary.length > 0 || input.accessibility.length > 0;

  return (
    <section aria-labelledby="ai-heading" className="panel mb-10 flex flex-col gap-4">
      <div>
        <h2 id="ai-heading" className="display text-3xl">
          Ideas from Gemini
        </h2>
        <p className="mt-1 text-sm text-ink-soft">
          Places anywhere in the world. This sends your trip answers, including your departure city, to Google&apos;s Gemini. Never your name, food needs or access needs.
        </p>
      </div>
      <button type="button" onClick={() => void getIdeas()} disabled={busy !== ""} className="btn btn-primary self-start">
        {ideas ? "Get different ideas" : "Get ideas from Gemini"}
      </button>
      <p role="status" className="text-sm font-semibold empty:hidden">
        {busy}
      </p>
      {problem && (
        <p role="alert" className="alert">
          {problem}
        </p>
      )}
      {ideas && (
        <ul className="grid gap-4 md:grid-cols-3">
          {ideas.map((idea) => (
            <li key={`${idea.name}-${idea.country}`} data-testid="ai-idea" className="flex flex-col gap-2 border-t-2 border-ink pt-3">
              <h3 className="display text-2xl">{idea.name}</h3>
              <p className="text-sm text-ink-soft">{idea.country}</p>
              <p className="text-sm">{idea.why}</p>
              <button type="button" onClick={() => void draft(idea)} disabled={busy !== ""} aria-label={`Plan ${idea.name}`} className="btn btn-quiet btn-small mt-auto self-start">
                Plan this trip
              </button>
            </li>
          ))}
        </ul>
      )}
      {plan && (
        <article data-testid="ai-plan" aria-labelledby="ai-plan-title" className="flex flex-col gap-4 border-t-2 border-ink pt-4">
          <div>
            <h3 id="ai-plan-title" className="display text-3xl">
              {plan.title}
            </h3>
            <p className="text-sm text-ink-soft">{plan.destination}</p>
          </div>
          <div>
            <p className="display tnum text-4xl">
              {usd(plan.perPersonMinor)} <span className="text-base font-semibold text-ink-soft">per person</span>
            </p>
            <p className="tnum text-ink-soft">{usd(plan.totalMinor)} in total</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <FitStatus plan={plan} />
              <span className="chip">AI estimate, not checked</span>
            </div>
          </div>
          {plan.notes.slice(1).map((n) => (
            <p key={n} className="note text-sm">
              {n}
            </p>
          ))}
          {unmentioned && <p className="note text-sm">Gemini wasn&apos;t told your food or access needs. Check each activity.</p>}
          <div className="grid gap-5 sm:grid-cols-2">
            <PlanBreakdown plan={plan} />
            <PlanAssumptions plan={plan} />
          </div>
          <PlanItinerary plan={plan} />
          <label className="lbl sm:max-w-[20rem]">
            Name to start this trip with
            <input value={name} onChange={(e) => onName(e.target.value)} maxLength={40} className="field" placeholder="e.g. Maya" autoComplete="nickname" />
          </label>
          {error && (
            <div role="alert" className="alert">
              {error}{" "}
              {tripLink && (
                <a href={tripLink} className="underline underline-offset-2">
                  Open the trip
                </a>
              )}
            </div>
          )}
          <button type="button" disabled={startingId !== null} onClick={() => onStart(plan, input)} className="btn btn-primary self-start">
            {startingId === plan.id ? "Starting..." : "Turn into a trip"}
          </button>
        </article>
      )}
    </section>
  );
}
