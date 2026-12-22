"use client";

import { useEffect } from "react";

export default function TripError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("The trip page crashed", error);
  }, [error]);

  return (
    <main className="mx-auto max-w-2xl p-6">
      <p role="alert">Something went wrong showing this trip. Your plans are safe.</p>
      <button type="button" onClick={() => reset()} className="mt-3 min-h-11 rounded-md bg-black px-5 text-white">
        Retry
      </button>
    </main>
  );
}
