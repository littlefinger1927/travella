import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const options = { auth: { persistSession: false, autoRefreshToken: false } };

/** A client signed in as a brand-new anonymous guest. */
export async function guest(): Promise<SupabaseClient> {
  const c = createClient(url, key, options);
  const { error } = await c.auth.signInAnonymously();
  if (error) throw error;
  return c;
}

/** A client with no session at all (the `anon` role). */
export function visitor(): SupabaseClient {
  return createClient(url, key, options);
}

export async function createTrip(c: SupabaseClient, name = "Test trip", displayName = "Organizer", size = 6) {
  const { data, error } = await c.rpc("create_trip", {
    p_name: name,
    p_destination: "Lisbon",
    p_start: "2027-05-01",
    p_end: "2027-05-04",
    p_size: size,
    p_display_name: displayName,
  });
  if (error) throw error;
  return data as { id: string; invite_code: string; organizer_id: string; name: string };
}
