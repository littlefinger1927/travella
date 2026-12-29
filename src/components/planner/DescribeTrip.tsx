"use client";

import { useEffect, useState, type FormEvent } from "react";
import { describeFilled, interpretLocally, MAX_REQUEST_CHARS, stripPrivate, type Answers } from "@/lib/ai/tripRequest";

/**
 * "Describe your trip": fills in the form below from a sentence. The built-in reader runs in the
 * browser. When the site has AI turned on, the words (minus private details) are also read by Gemini,
 * which only fills gaps: what the built-in reader found wins.
 */
export function DescribeTrip({ onFill }: { onFill: (answers: Answers) => void }) {
  const [text, setText] = useState("");
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/ai/interpret")
      .then((r) => r.json())
      .then((b) => live && setAi(b.enabled === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  async function read(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return setMessage("Write a sentence or two about your trip first.");
    setBusy(true);
    const local = interpretLocally(text);
    let answers = local.answers;
    const safe = stripPrivate(text);
    if (ai && safe) {
      try {
        const r = await fetch("/api/ai/interpret", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: safe }) });
        const body = (await r.json()) as { answers: Answers | null };
        if (body.answers) answers = { ...body.answers, ...local.answers };
      } catch {
        // The built-in reading above still stands.
      }
    }
    const filled = describeFilled(answers);
    if (filled) onFill(answers);
    setMessage([filled ? `Filled in: ${filled}. Check each step before you go on.` : "I couldn't pick anything out. Fill in the steps below.", ...local.notes].join(" "));
    setBusy(false);
  }

  return (
    <form aria-label="Describe your trip" onSubmit={(e) => void read(e)} className="panel mb-6 flex flex-col gap-3">
      <label className="lbl">
        Describe your trip (optional)
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_REQUEST_CHARS}
          rows={3}
          className="field"
          placeholder="e.g. Four friends from London, five days, $5,000 total, beaches and great food"
        />
      </label>
      {ai && <p className="text-sm text-ink-soft">These words are sent to Google&apos;s Gemini to be read. Leave out names and health details.</p>}
      <div>
        <button type="submit" disabled={busy} className="btn btn-quiet">
          Fill in the steps
        </button>
      </div>
      <p role="status" className="text-sm font-semibold empty:hidden">
        {message}
      </p>
    </form>
  );
}
