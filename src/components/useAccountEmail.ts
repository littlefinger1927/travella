// src/components/useAccountEmail.ts
"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/** The signed-in account's email. `undefined` while loading, `null` for guests and visitors. */
export function useAccountEmail(): string | null | undefined {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    // Fires once with the current session, then on every change. No Supabase calls inside it.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      setEmail(user && !user.is_anonymous ? (user.email ?? null) : null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return email;
}
