import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(p);
  }
  return out;
}
const isTest = (p: string) => /\.test\.(ts|tsx)$/.test(p);
const appFiles = walk(SRC).filter((p) => !isTest(p));

describe("app code stays honest", () => {
  it("no file under src/ (other than tests) imports from tests/ or any fixture", () => {
    const offenders = appFiles.filter((p) => /from\s+["'][^"']*(tests\/|\.fixture)/.test(readFileSync(p, "utf8")) || /import\(["'][^"']*(tests\/|\.fixture)/.test(readFileSync(p, "utf8")));
    expect(offenders).toEqual([]);
  });
  it("provider credentials are read from process.env in exactly one place (the registry, as process.env) and never as NEXT_PUBLIC_", () => {
    const names = /GETYOURGUIDE_|VIATOR_/;
    const envReaders = appFiles.filter((p) => names.test(readFileSync(p, "utf8")) && /process\.env\b/.test(readFileSync(p, "utf8")));
    expect(envReaders.map((p) => path.relative(SRC, p))).toEqual(["lib/providers/index.ts"]);
    expect(appFiles.filter((p) => /NEXT_PUBLIC_(GETYOURGUIDE|VIATOR|GYG)/i.test(readFileSync(p, "utf8")))).toEqual([]);
  });
  it("client components never import the adapters or the registry", () => {
    const clients = appFiles.filter((p) => /^\s*["']use client["']/.test(readFileSync(p, "utf8")));
    const bad = clients.filter((p) => /from\s+["']@\/lib\/providers(\/(index|viator|getyourguide|http|limits|input|destinations))?["']/.test(readFileSync(p, "utf8")));
    expect(bad.map((p) => path.relative(SRC, p))).toEqual([]);
  });
});
