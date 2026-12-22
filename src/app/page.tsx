import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-6">
      <h1 className="text-4xl font-semibold">TRAVELLA</h1>
      <p className="text-lg text-neutral-600">
        Plan a group trip together: pick dates, vote on places, split the costs.
      </p>
      <Link
        href="/trips/new"
        className="w-fit rounded-md bg-black px-5 py-3 text-white"
      >
        Start a trip
      </Link>
    </main>
  );
}
