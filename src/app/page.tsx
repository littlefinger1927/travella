import Link from "next/link";
import { HeroCalendar } from "@/components/HeroCalendar";

const POINTS = [
  {
    title: "Dates that work for everyone",
    body: "Tap the days you're free. The stretches where the most people overlap rise to the top.",
  },
  {
    title: "Decisions without the scroll",
    body: "Propose a place, an activity or a stay. Everyone votes up, maybe or down, with a reason if they want one.",
  },
  {
    title: "One link to get in",
    body: "Friends open the link, type their name, and they're in. No accounts, no app to install.",
  },
];

export default function Home() {
  return (
    <main className="page flex-1 pb-20">
      <section className="grid items-center gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:py-20">
        <div>
          <h1 className="display text-[clamp(2.5rem,6.2vw,4.75rem)] leading-[0.98]">
            Plan the trip together, not in the group chat.
          </h1>
          <p className="mt-6 max-w-[34rem] text-lg text-ink-soft">
            Everyone marks the days they&apos;re free and votes on where to go and what to do. You lock the plan once
            the group agrees.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link href="/trips/new" className="btn btn-primary px-7 text-lg" style={{ minHeight: "3.5rem" }}>
              Start a trip
            </Link>
            <p className="text-sm text-ink-soft">Got an invite? Open the link your friend sent you.</p>
          </div>
        </div>
        <HeroCalendar />
      </section>

      <section className="grid gap-8 border-t border-line pt-10 md:grid-cols-3 md:gap-10">
        {POINTS.map((p) => (
          <div key={p.title}>
            <h2 className="display text-xl">{p.title}</h2>
            <p className="mt-2 max-w-[24rem] text-ink-soft">{p.body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
