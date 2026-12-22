import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Runs SQL inside the local TRAVELLA Postgres container (project id `travella`) as postgres.
// Override the container name with TRAVELLA_DB_CONTAINER if your local stack differs.
const container = process.env.TRAVELLA_DB_CONTAINER ?? "supabase_db_travella";

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

function containerAvailable(): boolean {
  try {
    return (
      execFileSync("docker", ["inspect", "-f", "{{.State.Running}}", container], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() === "true"
    );
  } catch {
    return false;
  }
}

const available = containerAvailable();
if (!available) {
  console.warn(`Skipping default-privileges test: Docker container "${container}" is not running.`);
}

describe.skipIf(!available)("default function privileges", () => {
  it("does not let anon or PUBLIC execute a newly created function", () => {
    const out = psql(`
      begin;
      create function public.__probe_default_privs() returns int language sql as $$ select 1 $$;
      select
        has_function_privilege('anon', 'public.__probe_default_privs()', 'execute'),
        has_function_privilege('public', 'public.__probe_default_privs()', 'execute');
      rollback;
    `);
    const row = out.split("\n").find((l) => l.includes("|"));
    expect(row).toBe("f|f");
  });
});
