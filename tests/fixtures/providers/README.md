# Provider fixtures

These files are **test fixtures**, hand-written to match the field names and types in the providers'
public API documentation (see docs/PROVIDERS.md). They are not real provider data and every title says
FIXTURE. They are only imported from `*.test.ts` and `e2e/` files, never from app code
(`src/lib/providers/noFixtureImports.test.ts` enforces that).
