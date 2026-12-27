"use client";

import { useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { validateTripSettings } from "@/lib/tripInput";

type Props = {
  trip: {
    id: string;
    name: string;
    destination: string;
    start_date: string | null;
    end_date: string | null;
    group_size: number | null;
    status: string;
  };
  onSaved: () => void;
};

export function TripSettings({ trip, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const locked = trip.status === "locked";

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (key: string) => String(f.get(key) ?? "");
    const result = validateTripSettings(
      {
        name: text("name"),
        destination: text("destination"),
        startDate: text("start"),
        endDate: text("end"),
        groupSize: text("size"),
      },
      locked,
    );
    if (!result.ok) return setErrors(result.errors);
    setErrors([]);
    setBusy(true);
    const { name, destination, startDate, endDate, groupSize } = result.value;
    // Row level security turns a refused update into "no rows", not an error.
    const { data, error } = await supabase
      .from("trips")
      .update({ name, destination, start_date: startDate, end_date: endDate, group_size: groupSize })
      .eq("id", trip.id)
      .select("id");
    setBusy(false);
    if (error || !data?.length) {
      console.error("Could not save the trip", error);
      return setErrors(["Could not save the trip. Please try again."]);
    }
    setOpen(false);
    onSaved();
  }

  return (
    <section className={open ? "panel basis-full" : undefined}>
      {open && <h2 className="display text-xl">Trip settings</h2>}
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="min-h-11 text-sm font-semibold text-ink-soft underline underline-offset-2 hover:text-ink">
          Edit trip
        </button>
      ) : (
        <form aria-label="Trip settings" onSubmit={(e) => void save(e)} noValidate className="mt-3 flex flex-col gap-3">
          {errors.length > 0 && (
            <p role="alert" className="alert">
              {errors.join(" ")}
            </p>
          )}
          <label className="lbl">
            Trip name
            <input name="name" defaultValue={trip.name} maxLength={80} className="field" />
          </label>
          <label className="lbl">
            Destination
            <input name="destination" defaultValue={trip.destination} maxLength={120} className="field" />
          </label>
          {/* Keyed: dates locked while this form is open replace what it shows, so Save cannot undo them. */}
          <label className="lbl">
            Start date
            <input key={trip.start_date} name="start" type="date" defaultValue={trip.start_date ?? ""} className="field" />
          </label>
          <label className="lbl">
            End date
            <input key={trip.end_date} name="end" type="date" defaultValue={trip.end_date ?? ""} className="field" />
          </label>
          <label className="lbl">
            Group size
            <input name="size" inputMode="numeric" defaultValue={trip.group_size ?? ""} className="field" />
          </label>
          {locked && (
            <p className="text-sm text-ink-soft">
              Itinerary items on days outside new dates are hidden until the dates cover them again.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="btn btn-primary">
              Save
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setErrors([]);
                setOpen(false);
              }}
              className="btn btn-quiet"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
