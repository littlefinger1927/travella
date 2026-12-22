"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { ensureGuestSession, messageOf } from "@/lib/session";
import { validateTripInput } from "@/lib/tripInput";

const field = "w-full rounded-md border border-neutral-300 px-3 py-2";

export default function NewTripPage() {
  const router = useRouter();
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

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
    <main className="mx-auto max-w-xl p-6">
      <h1 className="mb-6 text-2xl font-semibold">New trip</h1>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Trip name
          <input
            name="name"
            className={field}
            placeholder="Lisbon weekend"
            required
            maxLength={80}
            autoComplete="off"
          />
        </label>
        <label className="flex flex-col gap-1">
          Where to (rough idea is fine)
          <input
            name="destination"
            className={field}
            placeholder="Lisbon"
            maxLength={120}
            autoComplete="off"
          />
        </label>
        <div className="flex flex-col gap-4 sm:flex-row">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            From
            <input name="startDate" type="date" className={`${field} min-w-0`} />
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            To
            <input name="endDate" type="date" className={`${field} min-w-0`} />
          </label>
        </div>
        <label className="flex flex-col gap-1">
          How many people?
          <input name="groupSize" inputMode="numeric" className={field} placeholder="6" />
        </label>
        <label className="flex flex-col gap-1">
          Your name
          <input
            name="displayName"
            className={field}
            placeholder="Maya"
            required
            maxLength={40}
            autoComplete="nickname"
          />
        </label>
        {errors.length > 0 && (
          <ul role="alert" className="list-disc pl-5 text-red-700">
            {errors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-black px-5 py-3 text-white disabled:opacity-50"
        >
          {busy ? "Creating..." : "Create trip"}
        </button>
      </form>
    </main>
  );
}
