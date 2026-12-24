"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function TripError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("The trip page crashed", error);
  }, [error]);

  return (
    <main className="page flex-1 pb-20">
      <div className="mt-4 max-w-xl">
        <p role="alert" className="alert">Something went wrong showing this trip. Your plans are safe.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" onClick={() => reset()} className="btn btn-primary">
            Retry
          </button>
          <Link href="/trips" className="btn btn-quiet">
            My Trips
          </Link>
        </div>
      </div>
    </main>
  );
}
