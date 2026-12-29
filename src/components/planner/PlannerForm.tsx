"use client";

import type { ReactNode } from "react";
import {
  DESTINATIONS,
  REGIONS,
  REGION_LABELS,
  STEP_TITLES,
  type Accessibility,
  type Accommodation,
  type Dietary,
  type FormState,
  type Interest,
  type Style,
} from "@/lib/planner";

type Props = {
  form: FormState;
  setForm: (next: FormState) => void;
  step: number;
  errors: string[];
  onBack: () => void;
  onNext: () => void;
  onSubmit: () => void;
};

export const INTEREST_OPTIONS: [Interest, string][] = [
  ["food", "Food"],
  ["culture", "Culture"],
  ["nature", "Nature"],
  ["adventure", "Adventure"],
  ["nightlife", "Nightlife"],
  ["relaxing", "Relaxing"],
  ["shopping", "Shopping"],
  ["family", "Family"],
];
export const STYLE_OPTIONS: [Style, string, string][] = [
  ["budget", "Budget", "Simple places and local food. Keeps costs low."],
  ["balanced", "Balanced", "Comfortable stays and a mix of treats."],
  ["premium", "Premium", "Nicer stays and more time saved."],
];
const STAY_OPTIONS: [Accommodation, string][] = [
  ["no_preference", "No preference"],
  ["hotel", "Hotel"],
  ["apartment", "Apartment"],
  ["hostel", "Hostel"],
];
const DIETARY_OPTIONS: [Dietary, string][] = [
  ["vegetarian", "Vegetarian"],
  ["vegan", "Vegan"],
  ["halal", "Halal"],
  ["kosher", "Kosher"],
  ["gluten_free", "Gluten-free"],
  ["allergies", "Allergies"],
];
export const ACCESS_OPTIONS: [Accessibility, string][] = [
  ["step_free", "Step-free access"],
  ["limited_walking", "Limited walking"],
  ["visual", "Visual needs"],
  ["hearing", "Hearing needs"],
];

export const tick = "inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border-[1.5px] border-line bg-paper px-3.5 font-semibold has-[:checked]:border-cobalt has-[:checked]:bg-cobalt-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cobalt";

export function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export function Group({ legend, hint, children }: { legend: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-[0.925rem] font-semibold">{legend}</legend>
      {hint && <p className="mt-0.5 text-sm text-ink-soft">{hint}</p>}
      <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

export function PlannerForm({ form, setForm, step, errors, onBack, onNext, onSubmit }: Props) {
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm({ ...form, [key]: value });
  const last = step === STEP_TITLES.length - 1;

  return (
    <form
      aria-label="Trip builder"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (last) onSubmit();
        else onNext();
      }}
      className="flex flex-col gap-6"
    >
      <ol aria-label="Steps" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {STEP_TITLES.map((title, i) => (
          <li key={title} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-2 ${i === step ? "font-semibold text-ink" : "text-ink-soft"}`}>
            <span
              aria-hidden
              className={`tnum inline-flex size-6 items-center justify-center rounded-full border-[1.5px] text-xs ${i === step ? "border-ink bg-ink text-white" : i < step ? "border-cobalt bg-cobalt-soft" : "border-line"}`}
            >
              {i < step ? "✓" : i + 1}
            </span>
            {title}
            {i === step && <span className="sr-only"> (current step)</span>}
          </li>
        ))}
      </ol>

      <div className="panel flex flex-col gap-5">
        <h2 className="display text-2xl">{STEP_TITLES[step]}</h2>

        {step === 0 && (
          <>
            <p className="text-sm text-ink-soft">Estimates are in US dollars.</p>
            <div className="flex flex-col gap-5 sm:flex-row">
              <label className="lbl min-w-0 flex-1">
                Budget amount
                <input value={form.budget} onChange={(e) => set("budget", e.target.value)} inputMode="decimal" className="field" placeholder="e.g. 2500" autoComplete="off" />
              </label>
              <label className="lbl min-w-0 flex-1">
                Budget is
                <select value={form.budgetMode} onChange={(e) => set("budgetMode", e.target.value === "per_person" ? "per_person" : "total")} className="field">
                  <option value="total">Total for the group</option>
                  <option value="per_person">Per person</option>
                </select>
              </label>
            </div>
            <label className="lbl sm:max-w-[16rem]">
              How many people?
              <input value={form.people} onChange={(e) => set("people", e.target.value)} inputMode="numeric" className="field" placeholder="e.g. 4" autoComplete="off" />
            </label>
          </>
        )}

        {step === 1 && (
          <>
            <div className="flex flex-col gap-5 sm:flex-row">
              <label className="lbl min-w-0 flex-1">
                Departure city
                <input value={form.departureCity} onChange={(e) => set("departureCity", e.target.value)} maxLength={80} className="field" placeholder="e.g. Chicago" autoComplete="off" />
              </label>
              <label className="lbl min-w-0 flex-1">
                Departure region
                <select value={form.departureRegion} onChange={(e) => set("departureRegion", e.target.value as FormState["departureRegion"])} className="field">
                  <option value="">Choose a region</option>
                  {REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {REGION_LABELS[r]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="-mt-3 text-sm text-ink-soft">The city is just for your reference. Flight costs use a general band for the region.</p>
            <Group legend="Destination">
              <label className={tick}>
                <input type="radio" name="destinationMode" checked={form.destinationMode === "pick_for_us"} onChange={() => set("destinationMode", "pick_for_us")} className="size-4 accent-cobalt" />
                Pick for us
              </label>
              <label className={tick}>
                <input type="radio" name="destinationMode" checked={form.destinationMode === "known"} onChange={() => set("destinationMode", "known")} className="size-4 accent-cobalt" />
                I know where
              </label>
            </Group>
            {form.destinationMode === "known" && (
              <label className="lbl sm:max-w-[20rem]">
                Destination
                <select value={form.destinationId} onChange={(e) => set("destinationId", e.target.value)} className="field">
                  <option value="">Choose a destination</option>
                  {DESTINATIONS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}, {d.country}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="lbl sm:max-w-[16rem]">
              Nights
              <input value={form.nights} onChange={(e) => set("nights", e.target.value)} inputMode="numeric" className="field" placeholder="e.g. 4" autoComplete="off" />
            </label>
            <Group legend="When">
              <label className={tick}>
                <input type="radio" name="dates" checked={form.flexibleDates} onChange={() => set("flexibleDates", true)} className="size-4 accent-cobalt" />
                Flexible
              </label>
              <label className={tick}>
                <input type="radio" name="dates" checked={!form.flexibleDates} onChange={() => set("flexibleDates", false)} className="size-4 accent-cobalt" />
                I have a start date
              </label>
            </Group>
            {!form.flexibleDates && (
              <label className="lbl sm:max-w-[16rem]">
                Start date
                <input type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} className="field min-w-0" />
              </label>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <Group legend="Interests" hint="Pick any that fit. Leave them all off if you are open to anything.">
              {INTEREST_OPTIONS.map(([id, label]) => (
                <label key={id} className={tick}>
                  <input type="checkbox" checked={form.interests.includes(id)} onChange={() => set("interests", toggle(form.interests, id))} className="size-4 accent-cobalt" />
                  {label}
                </label>
              ))}
            </Group>
            <fieldset className="min-w-0">
              <legend className="text-[0.925rem] font-semibold">Travel style</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {STYLE_OPTIONS.map(([id, label, line]) => (
                  <label key={id} className="flex cursor-pointer items-start gap-3 rounded-xl border-[1.5px] border-line bg-paper p-3.5 has-[:checked]:border-cobalt has-[:checked]:bg-cobalt-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-cobalt">
                    <input type="radio" name="style" checked={form.style === id} onChange={() => set("style", id)} className="mt-1 size-4 accent-cobalt" />
                    <span>
                      <span className="block font-semibold">{label}</span>
                      <span className="block text-sm text-ink-soft">{line}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="lbl sm:max-w-[16rem]">
              Where to stay
              <select value={form.accommodation} onChange={(e) => set("accommodation", e.target.value as Accommodation)} className="field">
                {STAY_OPTIONS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className={`${tick} self-start`}>
              <input type="checkbox" checked={form.includeFlights} onChange={(e) => set("includeFlights", e.target.checked)} className="size-4 accent-cobalt" />
              Include flights
            </label>
          </>
        )}

        {step === 3 && (
          <>
            <p className="note">
              These answers shape your plans. If you start a trip, any reminders we add (for example &quot;look for vegetarian options&quot;) are saved in the plan, which everyone in the trip can see.
            </p>
            <p className="text-sm text-ink-soft">We use them to filter sample activities and add reminders. Always check each place yourself. Activity choices can reflect your answers even when reminders are left out.</p>
            <Group legend="Dietary needs">
              {DIETARY_OPTIONS.map(([id, label]) => (
                <label key={id} className={tick}>
                  <input type="checkbox" checked={form.dietary.includes(id)} onChange={() => set("dietary", toggle(form.dietary, id))} className="size-4 accent-cobalt" />
                  {label}
                </label>
              ))}
            </Group>
            <Group legend="Access needs">
              {ACCESS_OPTIONS.map(([id, label]) => (
                <label key={id} className={tick}>
                  <input type="checkbox" checked={form.accessibility.includes(id)} onChange={() => set("accessibility", toggle(form.accessibility, id))} className="size-4 accent-cobalt" />
                  {label}
                </label>
              ))}
            </Group>
            <label className={`${tick} self-start`}>
              <input type="checkbox" checked={form.includeReminders} onChange={(e) => set("includeReminders", e.target.checked)} className="size-4 accent-cobalt" />
              Include these reminders in the plan I save
            </label>
          </>
        )}

        {errors.length > 0 && (
          <ul role="alert" className="alert list-disc pl-8">
            {errors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap gap-3 border-t border-line pt-4">
          {step > 0 && (
            <button type="button" onClick={onBack} className="btn btn-quiet">
              Back
            </button>
          )}
          <button type="submit" className="btn btn-primary ml-auto" style={{ minHeight: "3rem" }}>
            {last ? "Show my plans" : "Next"}
          </button>
        </div>
      </div>
    </form>
  );
}
