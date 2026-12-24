/**
 * Side-by-side comparison of two or three plans. Pure: no clock, no randomness, no model text. The
 * "main differences" lines come from fixed templates. Never throws: a bad request returns an error value.
 */
import { formatMoney } from "../money";
import { CATEGORIES, type Category, type TripPlan } from "./types";

const usd = (minor: number) => formatMoney(minor, "USD");
const LABELS: Record<Category, string> = {
  flights: "Flights",
  accommodation: "Accommodation",
  food: "Food",
  activities: "Activities",
  transport: "Transport",
  other: "Other",
  reserve: "Reserve",
};

export type CompareVotes = Record<string, { up: number; maybe: number; down: number }>;

export type CompareCell = {
  /** What is shown. */
  display: string;
  /** The number behind a numeric row, else null. */
  value: number | null;
  /** True on the lowest value of a numeric row whose values differ. */
  lowest: boolean;
};

export type CompareRow = {
  key: string;
  label: string;
  /** "money" and "count" rows are numeric (they get Lowest markers and a spread). */
  kind: "money" | "count" | "text";
  cells: CompareCell[];
  /** Highest minus lowest, as shown ("$120.00" or "2"), or null for text rows and rows that are all equal. */
  spread: string | null;
  /** Rows that make up the cost breakdown, shown under their own group. */
  group: "totals" | "categories" | "shape";
};

export type Comparison =
  | {
      ok: true;
      plans: { id: string; title: string; destination: string }[];
      rows: CompareRow[];
      /** At most four plain lines. */
      differences: string[];
    }
  | { ok: false; error: string };

export function paidActivities(plan: TripPlan): number {
  return plan.itinerary.filter((i) => i.kind === "activity" && i.priceMinor > 0).length;
}
export function freeActivities(plan: TripPlan): number {
  return plan.itinerary.filter((i) => i.kind === "activity" && i.priceMinor === 0).length;
}
export function freeTimeDays(plan: TripPlan): number {
  return new Set(plan.itinerary.filter((i) => i.kind === "free_time").map((i) => i.dayIndex)).size;
}
const gapMinor = (p: TripPlan) => p.totalMinor - p.budgetTotalMinor;

function numericRow(key: string, label: string, kind: "money" | "count", group: CompareRow["group"], values: number[], show: (n: number) => string, showSpread: (n: number) => string = show): CompareRow {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const differ = max !== min;
  return {
    key,
    label,
    kind,
    group,
    cells: values.map((v) => ({ display: show(v), value: v, lowest: differ && v === min })),
    spread: differ ? showSpread(max - min) : null,
  };
}

function textRow(key: string, label: string, group: CompareRow["group"], values: string[]): CompareRow {
  return { key, label, kind: "text", group, cells: values.map((display) => ({ display, value: null, lowest: false })), spread: null };
}

const count = (n: number) => String(n);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const gapText = (n: number) => (n > 0 ? `Over by ${usd(n)}` : n < 0 ? `Under by ${usd(-n)}` : "Exactly on budget");

export function comparePlans(plans: readonly TripPlan[], options: { votes?: CompareVotes } = {}): Comparison {
  if (!Array.isArray(plans) || plans.length < 2) return { ok: false, error: "Pick two or three plans to compare." };
  if (plans.length > 3) return { ok: false, error: "You can compare up to three plans at a time." };
  if (plans.some((p) => !p || p.currency !== "USD")) return { ok: false, error: "These plans are not all in US dollars, so they can't be compared." };

  const rows: CompareRow[] = [
    numericRow("perPerson", "Cost per person", "money", "totals", plans.map((p) => p.perPersonMinor), usd),
    numericRow("total", "Total cost", "money", "totals", plans.map((p) => p.totalMinor), usd),
    ...CATEGORIES.map((c) => numericRow(`cat-${c}`, LABELS[c], "money", "categories", plans.map((p) => p.budgetBreakdown[c]), usd)),
    textRow("fits", "Fits your budget", "totals", plans.map((p) => (p.fitsBudget ? "✓ Fits" : "▲ Over budget"))),
    numericRow("gap", "Against the budget", "money", "totals", plans.map(gapMinor), gapText, usd),
    textRow("destination", "Destination", "shape", plans.map((p) => p.destination)),
    textRow("style", "Style", "shape", plans.map((p) => p.style.charAt(0).toUpperCase() + p.style.slice(1))),
    numericRow("nights", "Nights", "count", "shape", plans.map((p) => p.nights), count),
    numericRow("paid", "Paid activities", "count", "shape", plans.map(paidActivities), count),
    numericRow("free", "Free activities", "count", "shape", plans.map(freeActivities), count),
    numericRow("freeDays", "Free-time days", "count", "shape", plans.map(freeTimeDays), count),
  ];
  // The gap row's "lowest" means furthest under budget; the cells already say Over or Under in words.
  if (options.votes) {
    const v = options.votes;
    rows.push(
      textRow(
        "votes",
        "Votes",
        "shape",
        plans.map((p) => {
          const t = v[p.id];
          return t && t.up + t.maybe + t.down > 0 ? `${t.up} interested, ${t.maybe} maybe, ${t.down} skip` : "No votes yet";
        }),
      ),
    );
  }
  return { ok: true, plans: plans.map((p) => ({ id: p.id, title: p.title, destination: p.destination })), rows, differences: differencesOf(plans) };
}

/** Up to four template lines about what actually differs, most useful first. */
function differencesOf(plans: readonly TripPlan[]): string[] {
  const lines: string[] = [];
  const byPerson = [...plans].sort((a, b) => a.perPersonMinor - b.perPersonMinor || (a.id < b.id ? -1 : 1));
  const cheapest = byPerson[0];
  const priciest = byPerson[byPerson.length - 1];
  if (priciest.perPersonMinor !== cheapest.perPersonMinor) {
    lines.push(`${cheapest.title} costs the least at ${usd(cheapest.perPersonMinor)} per person. ${priciest.title} is ${usd(priciest.perPersonMinor - cheapest.perPersonMinor)} more per person.`);
  } else {
    lines.push(`All of these cost the same per person (${usd(cheapest.perPersonMinor)}).`);
  }

  const fits = plans.filter((p) => p.fitsBudget);
  if (fits.length === 0) lines.push("None of these fit the budget.");
  else if (fits.length === plans.length) lines.push("All of these fit the budget.");
  else lines.push(`${fits.map((p) => p.title).join(" and ")} ${fits.length === 1 ? "fits" : "fit"} the budget; the others do not.`);

  // The category where the plans differ most (first in the usual order on a tie).
  let top: { c: Category; spread: number; lo: TripPlan; hi: TripPlan } | null = null;
  for (const c of CATEGORIES) {
    const sorted = [...plans].sort((a, b) => a.budgetBreakdown[c] - b.budgetBreakdown[c] || (a.id < b.id ? -1 : 1));
    const lo = sorted[0];
    const hi = sorted[sorted.length - 1];
    const spread = hi.budgetBreakdown[c] - lo.budgetBreakdown[c];
    if (spread > 0 && (!top || spread > top.spread)) top = { c, spread, lo, hi };
  }
  if (top) lines.push(`The biggest gap is ${LABELS[top.c].toLowerCase()}: ${usd(top.lo.budgetBreakdown[top.c])} in ${top.lo.title} against ${usd(top.hi.budgetBreakdown[top.c])} in ${top.hi.title}.`);

  const dests = new Set(plans.map((p) => p.destinationId));
  const nights = new Set(plans.map((p) => p.nights));
  const free = plans.map(freeTimeDays);
  if (dests.size === 1 && nights.size === 1 && new Set(free).size > 1) {
    const most = plans.reduce((a, b) => (freeTimeDays(b) > freeTimeDays(a) ? b : a));
    lines.push(`${most.title} leaves the most free time: ${plural(freeTimeDays(most), "free-time day", "free-time days")}.`);
  } else if (nights.size > 1) {
    lines.push(`The trips run ${[...nights].sort((a, b) => a - b).join(", ")} nights.`);
  } else if (dests.size > 1) {
    lines.push(`They go to ${plans.map((p) => p.destination.split(",")[0]).join(", ")}.`);
  }
  return lines.slice(0, 4);
}
