"use client";

import { Print } from "@/components/Print";
import { PHOTOS } from "@/lib/photos";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession, messageOf } from "@/lib/session";
import { validateTripInput } from "@/lib/tripInput";

const field = "field";

export default function NewTripPage() {
  const router = useRouter();
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const destination = useRef<HTMLInputElement>(null);

  // The home page asks "Where to?" and passes the answer here.
  useEffect(() => {
    const to = new URLSearchParams(window.location.search).get("to");
    if (to && destination.current && !destination.current.value) destination.current.value = to.slice(0, 120);
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? "");
    const result = validateTripInput({
      name: get("name"),
      destination: get("destination"),
      startDate: get("startDate"),
      endDate: get("endDate"),
      groupSize: get("groupSize"),
      displayName: get("displayName"),
    });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    setBusy(true);
    try {
      await ensureGuestSession();
      const v = result.value;
      const { data, error } = await supabase.rpc("create_trip", {
        p_name: v.name,
        p_destination: v.destination,
        p_start: v.startDate,
        p_end: v.endDate,
        p_size: v.groupSize,
        p_display_name: v.displayName,
      });
      if (error) throw error;
      router.push(`/trips/${data.id}`);
    } catch (err) {
      setErrors([messageOf(err, "Could not create the trip.")]);
      setBusy(false);
    }
  }

  return (
    <main className="page flex-1 pb-20">
      <div className="grid gap-8 pt-4 lg:grid-cols-[1fr_minmax(0,34rem)] lg:gap-16 lg:pt-10">
        <div>
          <h1 className="display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1]">Start a trip</h1>
          <p className="mt-4 max-w-[26rem] text-lg text-ink-soft">
            Give it a name and a rough idea. You&apos;ll get a link to send to everyone coming along.
          </p>
          <ol className="mt-8 flex max-w-[26rem] list-decimal flex-col gap-2 pl-5 text-ink-soft marker:font-semibold marker:text-ink">
            <li>Send the link. Friends join with just a name.</li>
            <li>Everyone marks the days they are free.</li>
            <li>Vote on places, then lock the plan.</li>
          </ol>
          <Print photo={PHOTOS["home-friends"]} note="Next summer?" date="07 12" ratio="3 / 2" sizes="560px" className="mt-10 hidden -rotate-2 lg:block" />
        </div>
        <form onSubmit={onSubmit} noValidate className="panel flex flex-col gap-5">
          <label className="lbl">
            Trip name
            <input
              name="name"
              className={field}
              placeholder="e.g. Lisbon weekend"
              required
              maxLength={80}
              autoComplete="off"
            />
          </label>
          <label className="lbl">
            Where to (rough idea is fine)
            <input ref={destination} name="destination" className={field} placeholder="e.g. Lisbon" maxLength={120} autoComplete="off" />
          </label>
          <div className="flex flex-col gap-5 sm:flex-row">
            <label className="lbl min-w-0 flex-1">
              From
              <input name="startDate" type="date" className={`${field} min-w-0`} />
            </label>
            <label className="lbl min-w-0 flex-1">
              To
              <input name="endDate" type="date" className={`${field} min-w-0`} />
            </label>
          </div>
          <label className="lbl">
            How many people?
            <input name="groupSize" inputMode="numeric" className={field} placeholder="e.g. 6" />
          </label>
          <label className="lbl">
            Your name
            <input
              name="displayName"
              className={field}
              placeholder="e.g. Maya"
              required
              maxLength={40}
              autoComplete="nickname"
            />
          </label>
          {errors.length > 0 && (
            <ul role="alert" className="alert list-disc pl-8">
              {errors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
          <button type="submit" disabled={busy} className="btn btn-primary" style={{ minHeight: "3.25rem" }}>
            {busy ? "Creating..." : "Create trip"}
          </button>
        </form>
      </div>
    </main>
  );
}
