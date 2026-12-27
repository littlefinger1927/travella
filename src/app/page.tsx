import Image from "next/image";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { HeroCalendar } from "@/components/HeroCalendar";
import { HomeMyTripsLink } from "@/components/HomeMyTripsLink";
import { VoteSummary } from "@/components/VoteSummary";
import { PHOTOS } from "@/lib/photos";
import type { Vote } from "@/lib/tally";

const PEOPLE = ["Maya", "Leo", "Priya", "Sam", "Noor"];
const MEMBERS = PEOPLE.map((name, i) => ({
  id: `m${i}`,
  user_id: `u${i}`,
  display_name: name,
  role: i === 0 ? ("organizer" as const) : ("member" as const),
  left_at: null,
}));
const SAMPLE_VOTES: { member_id: string; vote: Vote; note: string | null }[] = [
  { member_id: "m1", vote: "up", note: null },
  { member_id: "m2", vote: "up", note: null },
  { member_id: "m4", vote: "up", note: null },
  { member_id: "m3", vote: "maybe", note: null },
];

const h2 = "display text-[clamp(2rem,4.4vw,3.25rem)] leading-[1.02]";

export default function Home() {
  return (
    <main className="page flex-1 pb-20">
      <section className="grid items-center gap-10 py-10 lg:min-h-[calc(100svh-7rem)] lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:py-12">
        <div>
          <h1 className="display text-[clamp(2.5rem,6.2vw,4.75rem)] leading-[0.98]">
            Plan the trip together, not in the group chat.
          </h1>
          <p className="mt-6 max-w-[30rem] text-lg text-ink-soft">
            Everyone marks free days and votes. You lock the plan.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/trips/new" className="btn btn-primary px-7 text-lg" style={{ minHeight: "3.25rem" }}>
              Start a trip
            </Link>
            <Link href="/plan" className="btn btn-quiet px-7 text-lg" style={{ minHeight: "3.25rem" }}>
              Plan a trip with ideas
            </Link>
            <HomeMyTripsLink />
          </div>
          <p className="mt-2">
            <Link href="/destinations" className="inline-flex min-h-11 items-center font-semibold text-cobalt-deep underline underline-offset-4">
              Find a destination
            </Link>
          </p>
        </div>
        <div>
          <div className="aspect-[4/3] overflow-hidden rounded-[1.75rem] bg-cobalt-deep">
            <Image
              src={PHOTOS["home-friends"].src}
              alt={PHOTOS["home-friends"].alt}
              width={PHOTOS["home-friends"].width}
              height={PHOTOS["home-friends"].height}
              priority
              sizes="(min-width: 1152px) 520px, (min-width: 1024px) 46vw, 100vw"
              className="size-full object-cover"
              style={{ objectPosition: "50% 45%" }}
            />
          </div>
          <div className="relative -mt-20 w-[92%] shadow-[0_22px_40px_-24px_rgb(14_26_51/0.45)] sm:-mt-28 lg:-mt-24">
            <HeroCalendar />
          </div>
        </div>
      </section>

      <section className="grid items-center gap-8 border-t border-line py-16 lg:grid-cols-2 lg:gap-16 lg:py-24">
        <div>
          <h2 className={h2}>See the days that work for all of you.</h2>
          <p className="mt-5 max-w-[26rem] text-lg text-ink-soft">
            Everyone taps their free days. The best stretches rise to the top.
          </p>
        </div>
        <div className="panel flex flex-col gap-4 !p-6" aria-hidden>
          <div>
            <p className="display text-3xl">Jun 5 to Jun 8</p>
            <p className="tnum mt-1 text-sm font-semibold text-ink-soft">5 of 5 free (everyone)</p>
          </div>
          <span className="flex flex-wrap gap-1.5">
            {PEOPLE.map((n, i) => (
              <Avatar key={n} name={n} index={i} size={36} decorative />
            ))}
          </span>
          <div className="flex gap-2 border-t border-line pt-4">
            <span className="btn btn-quiet btn-small">Add as option</span>
            <span className="btn btn-primary btn-small">Lock these dates</span>
          </div>
        </div>
      </section>

      <section className="grid items-center gap-8 border-t border-line py-16 lg:grid-cols-2 lg:gap-16 lg:py-24">
        <div className="order-2 lg:order-1">
          <div className="relative overflow-hidden rounded-2xl border-[1.5px] border-line bg-paper p-6 pl-8" aria-hidden>
            <span className="absolute inset-y-0 left-0 w-2 bg-lemon" />
            <div className="flex items-start justify-between gap-3">
              <p className="display text-2xl">Alfama walking tour</p>
              <span className="chip chip-confirmed">Confirmed</span>
            </div>
            <p className="mt-2 text-sm text-ink-soft">Leo proposed this</p>
            <VoteSummary votes={SAMPLE_VOTES} members={MEMBERS} />
          </div>
        </div>
        <div className="order-1 lg:order-2">
          <h2 className={h2}>Vote on every idea. Skip the scroll.</h2>
          <p className="mt-5 max-w-[26rem] text-lg text-ink-soft">
            Up, maybe or down. You confirm what the group picks.
          </p>
        </div>
      </section>

      <section className="grid items-center gap-8 border-t border-line py-16 lg:grid-cols-2 lg:gap-16 lg:py-24">
        <div>
          <h2 className={h2}>Friends join with one link and a name.</h2>
          <p className="mt-5 max-w-[26rem] text-lg text-ink-soft">Accounts are optional. No app to install.</p>
        </div>
        <div className="panel flex flex-col gap-4 !p-6" aria-hidden>
          <p className="display text-xl">Invite friends</p>
          <div className="field text-sm text-ink-soft">travella.app/join/2dbe74ec…</div>
          <span className="btn btn-primary w-full">Share invite</span>
          <span className="flex items-center gap-2 text-sm text-ink-soft">
            <span className="flex">
              {PEOPLE.slice(1).map((n, i) => (
                <span key={n} style={{ marginLeft: i === 0 ? 0 : -9 }}>
                  <Avatar name={n} index={i + 1} size={30} ring decorative />
                </span>
              ))}
            </span>
            4 friends joined
          </span>
        </div>
      </section>

      <section
        className="grid items-center gap-8 rounded-[1.75rem] bg-cobalt-deep p-6 text-white sm:p-10 lg:grid-cols-[1fr_0.85fr] lg:gap-12 lg:p-12"
        style={{ ["--ring" as string]: "var(--cobalt-deep)" }}
      >
        <div>
          <h2 className={h2}>Pick the dates. Pick the plan.</h2>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link href="/trips/new" className="btn px-7 text-lg" style={{ minHeight: "3.25rem", background: "var(--lemon)", color: "var(--ink)" }}>
              Start a trip
            </Link>
            <p className="text-white/85">Got an invite? Open the link your friend sent you.</p>
          </div>
        </div>
        <div className="aspect-[16/10] overflow-hidden rounded-2xl">
          <Image
            src={PHOTOS["home-lisbon-roofs"].src}
            alt={PHOTOS["home-lisbon-roofs"].alt}
            width={PHOTOS["home-lisbon-roofs"].width}
            height={PHOTOS["home-lisbon-roofs"].height}
            loading="lazy"
            sizes="(min-width: 1152px) 470px, (min-width: 1024px) 40vw, 100vw"
            className="size-full object-cover"
          />
        </div>
      </section>

      <p className="mt-8 flex flex-wrap items-center gap-x-6 text-sm">
        <Link href="/explore" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Explore activities
        </Link>
        <Link href="/credits" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Photo credits
        </Link>
        <Link href="/privacy" className="inline-flex min-h-11 items-center text-ink-soft underline underline-offset-2 hover:text-ink">
          Privacy
        </Link>
      </p>
    </main>
  );
}
