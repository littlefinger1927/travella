"use client";

import { Print } from "@/components/Print";
import { PHOTOS } from "@/lib/photos";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AiIdeas } from "@/components/planner/AiIdeas";
import { PlanResults } from "@/components/planner/PlanResults";
import { DescribeTrip } from "@/components/planner/DescribeTrip";
import { PlannerForm } from "@/components/planner/PlannerForm";
import { addDays } from "@/lib/dateOverlap";
import { friendlyError } from "@/lib/friendlyError";
import { finderFromQuery, generatePlans, INITIAL_FORM, redactPlanForSharing, STEP_TITLES, stepErrors, toPlannerInput, validatePlannerInput, type FormState, type PlannerInput, type PlannerResult, type TripPlan } from "@/lib/planner";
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

function PlanBuilder() {
  const router = useRouter();
  const params = useSearchParams();
  // A link from the destination finder can fill in the plain answers. Dietary and access answers are never in a link.
  const [prefill] = useState(() => finderFromQuery(params));
  const prefilled = Object.keys(prefill).length > 0;
  const [form, setForm] = useState<FormState>(() => ({ ...INITIAL_FORM, ...prefill }));
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [result, setResult] = useState<{ input: PlannerInput; result: PlannerResult } | null>(null);
  const [name, setName] = useState("");
  const [startingId, setStartingId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [tripLink, setTripLink] = useState<string | null>(null);
  // Which plan the last start was for, so a problem is shown beside the button that was pressed.
  const [startedFrom, setStartedFrom] = useState<"ai" | "sample">("sample");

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
    // The button is far down the form. Start the results at the top, where the AI ideas are.
    window.scrollTo(0, 0);
  }

  async function start(plan: TripPlan, input: PlannerInput) {
    if (!result) return;
    setStartedFrom(plan.priceConfidence);
    setStartError(null);
    setTripLink(null);
    const trip = validateTripInput({
      name: plan.title.slice(0, 80),
      destination: plan.destination,
      startDate: input.startDate ?? "",
      endDate: input.startDate ? addDays(input.startDate, plan.nights) : "",
      groupSize: String(plan.people),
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
      {/* The questions sit in one centred column; the three results use the full width. */}
      <div className={`pt-4 lg:pt-8 ${result ? "" : "mx-auto max-w-3xl"}`}>
        {!result && <Print photo={PHOTOS.reykjavik} note="Somewhere north?" date="11 03" sizes="290px" className="float-right mb-4 ml-6 hidden w-72 rotate-3 sm:block" />}
        <h1 className="display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1]">Plan a trip</h1>
        {!result && (
          <>
            <p className="mt-4 max-w-[34rem] text-lg text-ink-soft">
              Answer a few questions and get up to three plans with honest cost estimates and a day-by-day itinerary. No account needed.
            </p>
            <p className="mt-2 text-sm text-ink-soft">
              Not sure where to go?{" "}
              <Link href="/destinations" className="font-semibold text-cobalt-deep underline underline-offset-2">
                Find a destination first
              </Link>
              .
            </p>
          </>
        )}
        {prefilled && !result && (
          <p role="status" className="mt-3 max-w-[34rem] rounded-xl bg-paper p-3 text-sm" data-testid="plan-prefilled">
            We filled in your answers from the destination finder. Check them and change anything. Food and access needs are never carried over, so you will be asked about them again.
          </p>
        )}
      </div>
      <div className="mt-8">
        {result ? (
          <>
          <AiIdeas
            input={result.input}
            name={name}
            onName={setName}
            startingId={startingId}
            error={startedFrom === "ai" ? startError : null}
            tripLink={tripLink}
            onStart={(p, i) => void start(p, i)}
          />
          <PlanResults
            input={result.input}
            result={result.result}
            name={name}
            onName={setName}
            startingId={startingId}
            error={startedFrom === "sample" ? startError : null}
            tripLink={tripLink}
            sharingNote={sharingNote(form)}
            onStart={(p, i) => void start(p, i)}
            onChange={() => {
              setResult(null);
              setStep(0);
              setErrors([]);
            }}
          />
          </>
        ) : (
          <div className="mx-auto max-w-3xl">
            {step === 0 && <DescribeTrip onFill={(answers) => setForm((f) => ({ ...f, ...answers }))} />}
            <PlannerForm form={form} setForm={setForm} step={step} errors={errors} onBack={() => { setErrors([]); setStep(step - 1); }} onNext={next} onSubmit={show} />
          </div>
        )}
      </div>
      <p className={`mt-12 flex flex-wrap items-center gap-x-6 text-sm ${result ? "" : "mx-auto max-w-3xl"}`}>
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

export default function PlanPage() {
  return (
    <Suspense
      fallback={
        <main className="page flex-1 py-10 text-ink-soft" role="status">
          Loading the trip builder...
        </main>
      }
    >
      <PlanBuilder />
    </Suspense>
  );
}
