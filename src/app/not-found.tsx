import Link from "next/link";

export default function NotFound() {
  return (
    <main className="page flex-1 pb-20">
      <div className="panel mt-4 max-w-xl">
        <h1 className="display text-3xl">We can&apos;t find that page</h1>
        <p className="mt-2 text-ink-soft">The link may be old or mistyped. Your trips are safe.</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/trips" className="btn btn-primary">
            My Trips
          </Link>
          <Link href="/plan" className="btn btn-quiet">
            Plan a trip
          </Link>
        </div>
      </div>
    </main>
  );
}
