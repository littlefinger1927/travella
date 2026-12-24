/**
 * Pure, deterministic day edits for the itinerary controls (no randomness, no clock, no network).
 *
 * Every function takes the day as it is now (DayContext) and returns a DayChange: what stays, what is
 * removed, what is added, and what it does to the group's activities cost. Nothing here writes
 * anything: the screen shows the change side by side and only a click on "Apply this change" sends
 * exactly this change to the database.
 *
 * Rules (pinned by dayEdit.test.ts):
 * - Only items marked adjustable and not confirmed are ever removed. Hand-added and confirmed items
 *   always stay ("keep").
 * - Suggestions come only from the sample catalog for the same destination, never repeat an activity
 *   already in the trip (usedActivityIds, plus this day's own items), and skip activities outside the
 *   group's min/max. Access filters (step-free, low walking) are used for the suggestion only.
 * - A swap keeps the old item's start time and part of the day. When nothing qualifies the slot
 *   becomes an explicit free-time block, with a note saying so.
 * - Money is integer cents. Per person prices are multiplied by the group size, per group prices count
 *   once; deltaMinor is always exactly after minus before.
 */
import { isActivityEligible, activityCost } from "./cost";
import { activitiesFor, getDestination } from "./sampleData";
import type { Activity, Interest, PricingUnit, TimeOfDay } from "./types";

/** The activity id every free-time block carries (the database wants an id on every added item). */
export const FREE_TIME_ACTIVITY_ID = "free-time";
export const NOTHING_TO_CHANGE = "Nothing to change here";

export type DayItem = {
  id: string;
  title: string;
  /** "HH:MM" or null. */
  startTime: string | null;
  activityId: string | null;
  /** From a saved plan and not by hand. Only the organizer's controls act on these. */
  adjustable: boolean;
  confirmed: boolean;
};

export type DayContext = {
  destinationId: string;
  people: number;
  /** ISO day. */
  day: string;
  dayIndex?: number;
  items: DayItem[];
  /** Every activity id already in the trip's itinerary (the whole trip, not only this day). */
  usedActivityIds: string[];
  /** Access choices made for this suggestion only. Never stored or sent. */
  filters: { stepFree: boolean; limitedWalking: boolean };
};

export type SuggestedItem = {
  title: string;
  startTime: string | null;
  activityId: string;
  kind: "activity" | "free_time";
  /** The sample price in cents, per person or for the group (see pricingUnit). */
  priceMinor: number;
  pricingUnit: PricingUnit;
  /** What it costs the whole group, in cents. */
  costMinor: number;
  /** Shown in the preview only. Never sent to the server. */
  note: string | null;
};

export type DayChange = {
  keep: DayItem[];
  remove: DayItem[];
  add: SuggestedItem[];
  activitiesCostBeforeMinor: number;
  activitiesCostAfterMinor: number;
  deltaMinor: number;
  notes: string[];
};

type AfterItem = DayItem | Pick<SuggestedItem, "title" | "startTime" | "activityId">;

const SLOT_LABEL: Record<TimeOfDay, string> = { morning: "morning", afternoon: "afternoon", evening: "evening" };

function slotOfTime(t: string | null): TimeOfDay | null {
  if (!t) return null;
  const hour = Number(t.slice(0, 2));
  if (!Number.isInteger(hour)) return null;
  return hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
}

const byTimeThenId = (a: DayItem, b: DayItem) => {
  const ta = a.startTime ?? "99:99";
  const tb = b.startTime ?? "99:99";
  return ta < tb ? -1 : ta > tb ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** What the day costs the group today: only items that point at a real sample activity count. */
function dayCost(ctx: DayContext, items: readonly { activityId: string | null }[]): number {
  const catalog = new Map(activitiesFor(ctx.destinationId).map((a) => [a.id, a]));
  let sum = 0;
  for (const i of items) {
    const a = i.activityId ? catalog.get(i.activityId) : undefined;
    if (a) sum += activityCost(a, ctx.people);
  }
  return sum;
}

/** What one activity costs the whole group in cents; 0 for free time, an unknown id or a group it does not take. */
export function costOfActivity(destinationId: string, people: number, activityId: string | null): number {
  const a = activityId ? activitiesFor(destinationId).find((x) => x.id === activityId) : undefined;
  return a ? activityCost(a, people) : 0;
}

/**
 * Sorts the day into what stays, what goes and what is new. An "after" item that carries the id of a
 * "before" item stays; a before item missing from "after" is removed; anything else is added.
 */
export function diffDay(before: readonly DayItem[], after: readonly AfterItem[]) {
  const afterIds = new Set(after.flatMap((a) => ("id" in a ? [a.id] : [])));
  const beforeIds = new Set(before.map((b) => b.id));
  return {
    keep: before.filter((b) => afterIds.has(b.id)),
    remove: before.filter((b) => !afterIds.has(b.id)),
    add: after.filter((a): a is Pick<SuggestedItem, "title" | "startTime" | "activityId"> => !("id" in a) || !beforeIds.has(a.id)),
  };
}

function finish(ctx: DayContext, removeIds: ReadonlySet<string>, add: SuggestedItem[], notes: string[]): DayChange {
  const remove = ctx.items.filter((i) => removeIds.has(i.id));
  const keep = ctx.items.filter((i) => !removeIds.has(i.id));
  const before = dayCost(ctx, ctx.items);
  const after = dayCost(ctx, keep) + add.reduce((s, a) => s + a.costMinor, 0);
  const empty = remove.length === 0 && add.length === 0;
  return {
    keep,
    remove,
    add,
    activitiesCostBeforeMinor: before,
    activitiesCostAfterMinor: after,
    deltaMinor: after - before,
    notes: empty ? [NOTHING_TO_CHANGE] : notes,
  };
}

const emptyChange = (ctx: DayContext) => finish(ctx, new Set(), [], []);

/** Items the controls may change and that point at a real sample activity of this destination. */
function adjustableActivities(ctx: DayContext) {
  const catalog = new Map(activitiesFor(ctx.destinationId).map((a) => [a.id, a]));
  const out: { item: DayItem; activity: Activity; cost: number }[] = [];
  for (const item of ctx.items) {
    if (!item.adjustable || item.confirmed || !item.activityId) continue;
    const activity = catalog.get(item.activityId);
    if (activity) out.push({ item, activity, cost: activityCost(activity, ctx.people) });
  }
  return out.sort((a, b) => byTimeThenId(a.item, b.item));
}

function interestWeight(ctx: DayContext, category: Interest): number {
  return getDestination(ctx.destinationId)?.interests[category] ?? 0;
}

/** Best first: the destination's strongest interests, then id. */
function ranked(ctx: DayContext, list: readonly Activity[]): Activity[] {
  return [...list].sort((a, b) => interestWeight(ctx, b.category) - interestWeight(ctx, a.category) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Unused sample activities this group can do and that meet the access choices. */
function pool(ctx: DayContext, taken: ReadonlySet<string>): Activity[] {
  const used = new Set([...ctx.usedActivityIds, ...ctx.items.map((i) => i.activityId).filter((x): x is string => !!x), ...taken]);
  return activitiesFor(ctx.destinationId).filter(
    (a) =>
      !used.has(a.id) &&
      isActivityEligible(a, ctx.people) &&
      (!ctx.filters.stepFree || a.accessibility.stepFree) &&
      (!ctx.filters.limitedWalking || a.accessibility.limitedWalking),
  );
}

function activityItem(ctx: DayContext, a: Activity, startTime: string | null): SuggestedItem {
  return {
    title: a.title,
    startTime,
    activityId: a.id,
    kind: "activity",
    priceMinor: a.priceMinor,
    pricingUnit: a.pricingUnit,
    costMinor: activityCost(a, ctx.people),
    note: null,
  };
}

function freeTimeItem(startTime: string | null, note: string): SuggestedItem {
  return { title: "Free time", startTime, activityId: FREE_TIME_ACTIVITY_ID, kind: "free_time", priceMinor: 0, pricingUnit: "per_person", costMinor: 0, note };
}

function filterNote(ctx: DayContext): string | null {
  const parts = [ctx.filters.stepFree ? "step-free" : null, ctx.filters.limitedWalking ? "low-walking" : null].filter((x): x is string => !!x);
  return parts.length === 0 ? null : `Only ${parts.join(" and ")} sample activities were suggested. Check each place yourself.`;
}

function noFitNote(old: Activity, slot: TimeOfDay | null, ctx: DayContext): string {
  const when = slot ? `the ${SLOT_LABEL[slot]}` : "that time";
  const why = filterNote(ctx) ? " that meets your choices" : "";
  return `No other unused sample activity fits ${when}${why}, so ${old.title} becomes free time.`;
}

/** Replaces one adjustable activity: same category and time of day first, then the same time of day, else free time. */
function swap(ctx: DayContext, target: { item: DayItem; activity: Activity }, taken: Set<string>, notes: string[], add: SuggestedItem[]) {
  const slot = slotOfTime(target.item.startTime) ?? target.activity.timeOfDay;
  const candidates = ranked(ctx, pool(ctx, taken).filter((a) => a.timeOfDay === slot));
  const next = candidates.find((a) => a.category === target.activity.category) ?? candidates[0];
  if (!next) {
    add.push(freeTimeItem(target.item.startTime, "Nothing is booked. Rest, wander or change plans."));
    notes.push(noFitNote(target.activity, slot, ctx));
    return;
  }
  taken.add(next.id);
  add.push(activityItem(ctx, next, target.item.startTime));
  notes.push(`${target.activity.title} becomes ${next.title}.`);
}

/** A whole new day: every adjustable activity swapped for the best unused one of its part of the day. */
export function suggestNewDay(ctx: DayContext): DayChange {
  const targets = adjustableActivities(ctx);
  if (targets.length === 0) return emptyChange(ctx);
  const taken = new Set<string>();
  const add: SuggestedItem[] = [];
  const notes: string[] = [];
  for (const t of targets) {
    const slot = slotOfTime(t.item.startTime) ?? t.activity.timeOfDay;
    const next = ranked(ctx, pool(ctx, taken).filter((a) => a.timeOfDay === slot))[0];
    if (!next) {
      add.push(freeTimeItem(t.item.startTime, "Nothing is booked. Rest, wander or change plans."));
      notes.push(noFitNote(t.activity, slot, ctx));
      continue;
    }
    taken.add(next.id);
    add.push(activityItem(ctx, next, t.item.startTime));
    notes.push(`${t.activity.title} becomes ${next.title}.`);
  }
  const fn = filterNote(ctx);
  if (fn) notes.push(fn);
  return finish(ctx, new Set(targets.map((t) => t.item.id)), add, notes);
}

/** Replaces one adjustable activity. Anything confirmed, hand-added or unknown gives an empty change. */
export function replaceItem(ctx: DayContext, itemId: string): DayChange {
  const target = adjustableActivities(ctx).find((t) => t.item.id === itemId);
  if (!target) return emptyChange(ctx);
  const add: SuggestedItem[] = [];
  const notes: string[] = [];
  swap(ctx, target, new Set(), notes, add);
  const fn = filterNote(ctx);
  if (fn) notes.push(fn);
  return finish(ctx, new Set([target.item.id]), add, notes);
}

/** Swaps each paid adjustable activity for a strictly cheaper unused one of the same part of the day, else leaves it. */
export function makeDayCheaper(ctx: DayContext): DayChange {
  const paid = adjustableActivities(ctx)
    .filter((t) => t.cost > 0)
    .sort((a, b) => b.cost - a.cost || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
  const taken = new Set<string>();
  const removeIds = new Set<string>();
  const add: SuggestedItem[] = [];
  const notes: string[] = [];
  for (const t of paid) {
    const slot = slotOfTime(t.item.startTime) ?? t.activity.timeOfDay;
    const cheaper = pool(ctx, taken)
      .filter((a) => a.timeOfDay === slot && activityCost(a, ctx.people) < t.cost)
      .sort(
        (a, b) =>
          activityCost(a, ctx.people) - activityCost(b, ctx.people) ||
          interestWeight(ctx, b.category) - interestWeight(ctx, a.category) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )[0];
    if (!cheaper) continue;
    taken.add(cheaper.id);
    removeIds.add(t.item.id);
    add.push(activityItem(ctx, cheaper, t.item.startTime));
    notes.push(`${t.activity.title} becomes ${cheaper.title}, which costs the group less.`);
  }
  if (removeIds.size === 0) return emptyChange(ctx);
  const fn = filterNote(ctx);
  if (fn) notes.push(fn);
  return finish(ctx, removeIds, add, notes);
}

/** Turns the adjustable paid activity with the lowest score into a free-time block. Removes at most one item. */
export function moreFreeTime(ctx: DayContext): DayChange {
  const paid = adjustableActivities(ctx).filter((t) => t.cost > 0);
  if (paid.length === 0) return emptyChange(ctx);
  const lowest = [...paid].sort(
    (a, b) =>
      interestWeight(ctx, a.activity.category) - interestWeight(ctx, b.activity.category) ||
      b.cost - a.cost ||
      (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0),
  )[0];
  return finish(ctx, new Set([lowest.item.id]), [freeTimeItem(lowest.item.startTime, "Nothing is booked. Rest, wander or change plans.")], [
    `${lowest.activity.title} becomes free time.`,
  ]);
}
