"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/** A link to My Trips, shown only when this browser already has trips. Never blocks the page and never signs anyone in. */
export function HomeMyTripsLink() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const uid = data.session?.user.id;
        if (!uid) return;
        const { count: n, error } = await supabase.from("members").select("id", { count: "exact", head: true }).eq("user_id", uid);
        if (!error && active) setCount(n ?? 0);
      } catch {
        // The link is a convenience; the My Trips nav item is always there.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (count === 0) return null;
  return (
    <Link href="/trips" className="btn btn-quiet px-7 text-lg" style={{ minHeight: "3.25rem" }}>
      My Trips ({count})
    </Link>
  );
}
