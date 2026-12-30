"use client";

import { Print } from "@/components/Print";
import { PHOTOS } from "@/lib/photos";
import Link from "next/link";
import { useState } from "react";
import { Group, INTEREST_OPTIONS, STYLE_OPTIONS, ACCESS_OPTIONS, tick, toggle } from "@/components/planner/PlannerForm";
import { formatMoney, parseAmount } from "@/lib/money";
import { EmptySignpost } from "@/components/figures/EmptySignpost";
import {
  FIT_BLURB,
  FIT_ORDER,
  MAX_BUDGET_MINOR,
  REGIONS,
  REGION_LABELS,
  findDestinations,
  finderToQuery,
  type Accessibility,
  type BudgetMode,
  type FinderResult,
  type Fit,
  type Interest,
  type Region,
  type Style,
} from "@/lib/planner";

const usd = (minor: number) => formatMoney(minor, "USD");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const FIT_MARK: Record<Fit, string> = { strong: "✓", possible: "○", stretch: "△", "out of reach": "✕" };
const FIT_TONE: Record<Fit, string> = {
  strong: "bg-cobalt-soft text-cobalt-deep",
  possible: "border border-line bg-paper text-ink",
  stretch: "border border-line bg-paper text-ink",
  "out of reach": "bg-chili-soft text-chili",
};
const FIT_LABEL: Record<Fit, string> = { strong: "Strong fit", possible: "Possible fit", stretch: "A stretch", "out of reach": "Out of reach" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const whole = (t: string): number | null => (/^\d{1,9}$/.test(t.trim()) ? Number(t.trim()) : null);

type Answers = {
  budget: string;
  budgetMode: BudgetMode;
  people: string;
  nights: string;
  region: Region | "";
  interests: Interest[];
  style: Style;
  month: string;
  accessibility: Accessibility[];
};

/** Where the finder's answers end up: nowhere. They stay in this page's memory (not the address bar, not storage). */
export default function DestinationsPage() {
  const [a, setA] = useState<Answers>({ budget: "", budgetMode: "total", people: "", nights: "", region: "", interests: [], style: "balanced", month: "", accessibility: [] });
  const [errors, setErrors] = useState<string[]>([]);
  const [shown, setShown] = useState<{ result: FinderResult; answers: Answers } | null>(null);
  const set = <K extends keyof Answers>(key: K, value: Answers[K]) => setA({ ...a, [key]: value });

  // What is picked among the folded questions, so closing them does not hide that something is set.
  const chosen = a.interests.length + a.accessibility.length + (a.month ? 1 : 0) + (a.style === "balanced" ? 0 : 1);

  function find() {
    const problems: string[] = [];
    const budgetMinor = parseAmount(a.budget, "USD", MAX_BUDGET_MINOR);
    const people = whole(a.people);
    const nights = whole(a.nights);
    if (budgetMinor === null) problems.push("Enter your budget as an amount more than zero, like 2500 or 2,500.50.");
    if (people === null || people < 1 || people > 50) problems.push("Group size must be a whole number from 1 to 50.");
    if (nights === null || nights < 1 || nights > 21) problems.push("Trips can be 1 to 21 nights.");
    if (!a.region) problems.push("Choose the region you are leaving from.");
    if (problems.length > 0 || budgetMinor === null || people === null || nights === null || !a.region) {
      setErrors(problems);
      return;
    }
    const result = findDestinations({
      budgetMinor,
      budgetMode: a.budgetMode,
      people,
      nights,
      departureRegion: a.region,
      interests: a.interests,
      style: a.style,
      month: a.month ? Number(a.month) : null,
      accessibility: a.accessibility,
    });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    setShown({ result, answers: a });
  }

  const rows = shown && shown.result.ok ? shown.result.rows : [];
  const sampleSize = shown && shown.result.ok ? shown.result.sampleSize : 6;
  const asked = shown?.answers;
  const monthWord = asked?.month ? MONTHS[Number(asked.month) - 1] : null;

  return (
    <main className="page flex-1 pb-20">
      <div className="pt-4 lg:grid lg:grid-cols-[1fr_26rem] lg:items-center lg:gap-16 lg:pt-8">
        <div>
        <h1 className="display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1]">Find a destination</h1>
        <p className="mt-4 max-w-[36rem] text-lg text-ink-soft">
          Not sure where to go? Tell us your budget and what you like, and see how our sample destinations compare. No account needed.
        </p>
        </div>
        <Print photo={PHOTOS["cape-town"]} note="Cape Town?" date="02 18" sizes="420px" className="hidden rotate-2 lg:block" />
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
        <form
          aria-label="Destination finder"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            find();
          }}
          className="panel flex min-w-0 flex-col gap-5"
        >
          <h2 className="display text-2xl">Your answers</h2>
          <p className="text-sm text-ink-soft">Estimates are in US dollars. Flights are included.</p>
          <div className="flex flex-col gap-5 sm:flex-row lg:flex-col">
            <label className="lbl min-w-0 flex-1">
              Budget amount
              <input value={a.budget} onChange={(e) => set("budget", e.target.value)} inputMode="decimal" className="field" placeholder="e.g. 2500" autoComplete="off" />
            </label>
            <label className="lbl min-w-0 flex-1">
              Budget is
              <select value={a.budgetMode} onChange={(e) => set("budgetMode", e.target.value === "per_person" ? "per_person" : "total")} className="field">
                <option value="total">Total for the group</option>
                <option value="per_person">Per person</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 items-end gap-3">
            <label className="lbl min-w-0 flex-1">
              How many people?
              <input value={a.people} onChange={(e) => set("people", e.target.value)} inputMode="numeric" className="field" placeholder="e.g. 4" autoComplete="off" />
            </label>
            <label className="lbl min-w-0 flex-1">
              Nights
              <input value={a.nights} onChange={(e) => set("nights", e.target.value)} inputMode="numeric" className="field" placeholder="e.g. 4" autoComplete="off" />
            </label>
          </div>
          <label className="lbl">
            Departure region
            <select value={a.region} onChange={(e) => set("region", e.target.value as Answers["region"])} className="field">
              <option value="">Choose a region</option>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {REGION_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
          <details className="min-w-0">
            <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-cobalt-deep">
              More about what you like{chosen > 0 && <span className="font-normal text-ink-soft"> ({chosen} chosen)</span>}
            </summary>
            <div className="mt-2 flex flex-col gap-5">
              <label className="lbl">
                Month (optional)
                <select value={a.month} onChange={(e) => set("month", e.target.value)} className="field">
                  <option value="">Open, any month</option>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={String(i + 1)}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <Group legend="Interests" hint="Pick any that fit, or leave them all off.">
                {INTEREST_OPTIONS.map(([id, label]) => (
                  <label key={id} className={tick}>
                    <input type="checkbox" checked={a.interests.includes(id)} onChange={() => set("interests", toggle(a.interests, id))} className="size-4 accent-cobalt" />
                    {label}
                  </label>
                ))}
              </Group>
              <fieldset className="min-w-0">
                <legend className="text-[0.925rem] font-semibold">Travel style</legend>
                <div className="mt-2 flex flex-col gap-2">
                  {STYLE_OPTIONS.map(([id, label, line]) => (
                    <label key={id} className="flex cursor-pointer items-start gap-3 rounded-xl border-[1.5px] border-line bg-paper p-3.5 has-[:checked]:border-cobalt has-[:checked]:bg-cobalt-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cobalt">
                      <input type="radio" name="style" checked={a.style === id} onChange={() => set("style", id)} className="mt-1 size-4 accent-cobalt" />
                      <span>
                        <span className="block font-semibold">{label}</span>
                        <span className="block text-sm text-ink-soft">{line}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <Group legend="Access needs (optional)" hint="Used only to filter sample activities here. They are not saved, not put in a link, and not carried to the planner.">
                {ACCESS_OPTIONS.filter(([id]) => id === "step_free" || id === "limited_walking").map(([id, label]) => (
                  <label key={id} className={tick}>
                    <input type="checkbox" checked={a.accessibility.includes(id)} onChange={() => set("accessibility", toggle(a.accessibility, id))} className="size-4 accent-cobalt" />
                    {label}
                  </label>
                ))}
              </Group>
            </div>
          </details>
          {errors.length > 0 && (
            <ul role="alert" className="alert list-disc pl-8">
              {errors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
          <button type="submit" className="btn btn-primary" style={{ minHeight: "3rem" }}>
            Find destinations
          </button>
        </form>

        <section aria-labelledby="finder-results-heading" className="min-w-0" aria-live="polite">
          {!shown || !asked ? (
            <div>
              <h2 id="finder-results-heading" className="display text-2xl">
                Results
              </h2>
              <p className="mt-2 text-ink-soft">Answer the questions and your destinations will show here. We have {sampleSize} sample destinations, so the list is short.</p>
              <EmptySignpost className="mx-auto mt-4 aspect-[5/4] w-full max-w-xs" />
            </div>
          ) : (
            <div>
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b-2 border-ink pb-3">
                <div>
                  <h2 id="finder-results-heading" className="display text-3xl">
                    Destinations for you
                  </h2>
                  <p className="mt-1 text-sm text-ink-soft">Sample estimate, not a quote. All prices are in US dollars for the whole group.</p>
                </div>
                <span className="chip" data-testid="finder-preliminary">
                  Preliminary, based on sample data
                </span>
              </div>
              <p className="mt-3 text-sm text-ink-soft">
                We only have {sampleSize} sample destinations, so this is a short list, not a search of the world. Each row is a default plan: {asked.nights} {asked.nights === "1" ? "night" : "nights"}, {cap(asked.style)} style, flights from {asked.region ? REGION_LABELS[asked.region] : ""} included.
              </p>
              {monthWord && <p className="mt-1 text-sm text-ink-soft">For {monthWord}. General guidance from usual best months, not a forecast.</p>}
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-semibold text-cobalt-deep underline-offset-2 hover:underline">What the fit words mean</summary>
                <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
                  {FIT_ORDER.map((f) => (
                    <div key={f} className="contents">
                      <dt className="font-semibold">{FIT_LABEL[f]}</dt>
                      <dd className="text-ink-soft">{FIT_BLURB[f]}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              <ol className="mt-2 flex flex-col" aria-label="Destinations, best fit first">
                {rows.map((r) => {
                  const link = `/plan?${finderToQuery({
                    destinationId: r.destinationId,
                    nights: Number(asked.nights),
                    people: Number(asked.people),
                    budgetMinor: parseAmount(asked.budget, "USD", MAX_BUDGET_MINOR) ?? 0,
                    budgetMode: asked.budgetMode,
                    interests: asked.interests,
                    style: asked.style,
                    region: asked.region as Region,
                  })}`;
                  const m = r.interestMatch;
                  return (
                    <li key={r.destinationId} data-testid="finder-row" className="border-t border-line py-5 first:border-t-0">
                      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                        <div className="min-w-0">
                          <h3 className="display text-2xl">{r.name}</h3>
                          <p className="text-sm text-ink-soft">{r.country}</p>
                          <p className="mt-1 text-sm">{r.blurb}</p>
                        </div>
                        <div className="text-right">
                          <p className="display tnum text-3xl" data-testid="finder-total">
                            {usd(r.totalMinor)}
                          </p>
                          <p className="tnum text-sm text-ink-soft">{usd(r.perPersonMinor)} per person</p>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <span className={`chip ${FIT_TONE[r.fit]}`} data-testid="finder-fit">
                          <span aria-hidden>{FIT_MARK[r.fit]}</span> {FIT_LABEL[r.fit]}
                        </span>
                        {r.season && (
                          <span className="chip" data-testid="finder-season">
                            {cap(r.season)}
                          </span>
                        )}
                        <span className="chip">Preliminary</span>
                        <span className="chip">Sample estimate</span>
                      </div>
                      <dl className="tnum mt-3 grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
                        <dt>Getting there (flights)</dt>
                        <dd className="text-right font-semibold" data-testid="finder-travel">
                          {usd(r.travelMinor)}
                        </dd>
                        <dt>On the ground (stay, food, activities, transport, reserve)</dt>
                        <dd className="text-right font-semibold" data-testid="finder-onsite">
                          {usd(r.onSiteMinor)}
                        </dd>
                      </dl>
                      {asked.interests.length > 0 && (
                        <p className="mt-2 text-sm" data-testid="finder-match">
                          {m.strong.length > 0 && <span>Strong for {m.strong.join(", ")}. </span>}
                          {m.light.length > 0 && <span>Lighter for {m.light.join(", ")}. </span>}
                          {m.none.length > 0 && <span>Not a focus for {m.none.join(", ")}.</span>}
                        </p>
                      )}
                      {r.reason && (
                        <p className="mt-2 text-sm font-semibold" data-testid="finder-reason">
                          {r.reason}
                        </p>
                      )}
                      {r.eligible && (
                        <Link href={link} className="btn btn-primary btn-small mt-3" aria-label={`Plan this destination: ${r.name}`}>
                          Plan this destination
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </section>
      </div>
      <p className="mt-12 flex flex-wrap items-center gap-x-6 text-sm">
        <Link href="/plan" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Already know where? Plan a trip
        </Link>
        <Link href="/explore" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Explore activities
        </Link>
      </p>
    </main>
  );
}
