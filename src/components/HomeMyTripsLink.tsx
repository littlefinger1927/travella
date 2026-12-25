"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { claimPendingTransfer } from "@/lib/account";
import { useSessionUserId } from "@/lib/sessionUser";
import { supabase } from "@/lib/supabase";

/** A link to My Trips, shown only when this browser already has trips. Never blocks the page and never signs anyone in. */
export function HomeMyTripsLink() {
  const userId = useSessionUserId();
  const [loaded, setLoaded] = useState<{ userId: string; count: number } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    (async () => {
      try {
        // Just signed in: count the trips that are still on their way into the account.
        await claimPendingTransfer();
        const { count: n, error } = await supabase.from("members").select("id", { count: "exact", head: true }).eq("user_id", userId);
        if (!error && active) setLoaded({ userId, count: n ?? 0 });
      } catch {
        // The link is a convenience; the My Trips nav item is always there.
      }
    })();
    return () => {
      active = false;
    };
  }, [userId]);

  // A count belongs to one person: never show it to the next.
  const count = loaded && loaded.userId === userId ? loaded.count : 0;
  if (count === 0) return null;
  return (
    <Link href="/trips" className="btn btn-quiet px-7 text-lg" style={{ minHeight: "3.25rem" }}>
      My Trips ({count})
    </Link>
  );
}
