"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PlanResults } from "@/components/planner/PlanResults";
import { PlannerForm } from "@/components/planner/PlannerForm";
import { addDays } from "@/lib/dateOverlap";
import { friendlyError } from "@/lib/friendlyError";
import { generatePlans, INITIAL_FORM, redactPlanForSharing, STEP_TITLES, stepErrors, toPlannerInput, validatePlannerInput, type FormState, type PlannerInput, type PlannerResult, type TripPlan } from "@/lib/planner";
import { savePlanProposals } from "@/lib/plannerApi";
import { ensureGuestSession, messageOf } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { validateTripInput } from "@/lib/tripInput";

function sharingNote(f: FormState): string | null {
  if (f.dietary.length === 0 && f.accessibility.length === 0) return null;
  return f.includeReminders
    ? "You chose to include your food and access reminders: they will be saved in the plan, which everyone in the trip can see."
    : "Your food and access reminders are shown here only. They will not be saved to the trip.";
}

export default function PlanPage() {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [result, setResult] = useState<{ input: PlannerInput; result: PlannerResult } | null>(null);
  const [name, setName] = useState("");
  const [startingId, setStartingId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [tripLink, setTripLink] = useState<string | null>(null);

  function next() {
    const problems = stepErrors(step, form);
    setErrors(problems);
    if (problems.length === 0) setStep(step + 1);
  }

  function show() {
    // Check every step again (Back never loses data, but an earlier step may have been changed).
    for (let s = 0; s < STEP_TITLES.length; s++) {
      const problems = stepErrors(s, form);
      if (problems.length > 0) {
        setStep(s);
        setErrors(problems);
        return;
      }
    }
    const valid = validatePlannerInput(toPlannerInput(form));
    if (!valid.ok) {
      setErrors(valid.errors);
      return;
    }
    setErrors([]);
    setStartError(null);
    setTripLink(null);
    setResult({ input: valid.value, result: generatePlans(valid.value) });
  }

  async function start(plan: TripPlan) {
    if (!result) return;
    setStartError(null);
    setTripLink(null);
    const input = result.input;
    const trip = validateTripInput({
      name: plan.title.slice(0, 80),
      destination: plan.destination,
      startDate: input.startDate ?? "",
      endDate: input.startDate ? addDays(input.startDate, input.nights) : "",
      groupSize: String(input.people),
      displayName: name,
    });
    if (!trip.ok) {
      setStartError(trip.errors.map((e) => (e === "Your name is required." ? "Add your name so friends know who started the trip." : e)).join(" "));
      return;
    }
    setStartingId(plan.id);
    let tripId: string | null = null;
    try {
      await ensureGuestSession();
      const v = trip.value;
      const { data, error } = await supabase.rpc("create_trip", {
        p_name: v.name,
        p_destination: v.destination,
        p_start: v.startDate,
        p_end: v.endDate,
        p_size: v.groupSize,
        p_display_name: v.displayName,
      });
      if (error) throw error;
      tripId = data.id as string;
      // Only the redacted copy is saved: what goes to the trip is visible to everyone in it.
      await savePlanProposals(tripId, input, [redactPlanForSharing(plan, form.includeReminders)]);
      router.push(`/trips/${tripId}`);
    } catch (err) {
      console.error("Could not start the trip", err);
      if (tripId) {
        setTripLink(`/trips/${tripId}`);
        setStartError(`Your trip was created, but the plan could not be saved to it. ${friendlyError(err, messageOf(err, "Please try again."))}`);
      } else {
        setStartError(friendlyError(err, messageOf(err, "Could not start the trip. Your answers are kept, so you can try again.")));
      }
      setStartingId(null);
    }
  }

  return (
    <main className="page flex-1 pb-20">
      <div className="pt-4 lg:pt-8">
        <h1 className="display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1]">Plan a trip</h1>
        <p className="mt-4 max-w-[34rem] text-lg text-ink-soft">
          Answer a few questions and get up to three plans with honest cost estimates and a day-by-day itinerary. No account needed.
        </p>
      </div>
      <div className="mt-8">
        {result ? (
          <PlanResults
            result={result.result}
            name={name}
            onName={setName}
            startingId={startingId}
            error={startError}
            tripLink={tripLink}
            sharingNote={sharingNote(form)}
            onStart={(p) => void start(p)}
            onChange={() => {
              setResult(null);
              setStep(0);
              setErrors([]);
            }}
          />
        ) : (
          <div className="max-w-3xl">
            <PlannerForm form={form} setForm={setForm} step={step} errors={errors} onBack={() => { setErrors([]); setStep(step - 1); }} onNext={next} onSubmit={show} />
          </div>
        )}
      </div>
      <p className="mt-12 flex flex-wrap items-center gap-x-6 text-sm">
        <Link href="/explore" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Explore activities
        </Link>
        <Link href="/credits" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Photo credits
        </Link>
      </p>
    </main>
  );
}
