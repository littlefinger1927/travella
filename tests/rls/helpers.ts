import { execFileSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { uniqueEmail, waitForCode } from "../helpers/mail";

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

/** A client signed in as a permanent account: a guest upgraded with an emailed code. */
export async function account(): Promise<SupabaseClient> {
  const c = await guest();
  const email = uniqueEmail("account");
  const sent = await c.auth.updateUser({ email });
  if (sent.error) throw sent.error;
  const { error } = await c.auth.verifyOtp({ email, token: await waitForCode(email), type: "email_change" });
  if (error) throw error;
  return c;
}

const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";

/** SQL as the database owner, for setting up states no client can reach. */
export const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
  }).trim();

export const uidOf = async (c: SupabaseClient) => (await c.auth.getSession()).data.session!.user.id;

export async function ok<T>(p: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await p;
  if (error) throw error;
  return data as NonNullable<T>;
}

export async function join(c: SupabaseClient, code: string, name: string) {
  const { error } = await c.rpc("join_trip", { p_code: code, p_display_name: name });
  if (error) throw error;
}
