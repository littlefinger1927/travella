import { execFileSync } from "node:child_process";

const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";

/** SQL as the database owner, for setting up states no client can reach. */
export const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
  }).trim();
