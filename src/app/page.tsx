import type { CSSProperties } from "react";
import { Archivo, Caveat, Doto, Work_Sans } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { HeroCalendar } from "@/components/HeroCalendar";
import { HomeMyTripsLink } from "@/components/HomeMyTripsLink";
import { VoteSummary } from "@/components/VoteSummary";
import { PHOTOS, type Photo } from "@/lib/photos";
import type { Vote } from "@/lib/tally";
import "./home.css";

const display = Archivo({ variable: "--font-prints-display", subsets: ["latin"], axes: ["wdth"] });
const body = Work_Sans({ variable: "--font-prints-body", subsets: ["latin"] });
const stamp = Doto({ variable: "--font-prints-stamp", subsets: ["latin"], weight: "900" });
const caption = Caveat({ variable: "--font-prints-caption", subsets: ["latin"], weight: "700" });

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

const h2 = "text-[clamp(2rem,4.4vw,3.25rem)]";

/** A photo as a print: the picture, an orange camera date, and a handwritten line. */
function Print({
  photo,
  note,
  date,
  className,
  style,
  sizes,
  ratio = "4 / 3",
  eager = false,
}: {
  photo: Photo;
  note: string;
  date: string;
  className?: string;
  style?: CSSProperties;
  sizes: string;
  ratio?: string;
  eager?: boolean;
}) {
  return (
    <figure className={`print ${className ?? ""}`} style={style}>
      <div className="relative overflow-hidden" style={{ aspectRatio: ratio }}>
        <Image src={photo.src} alt={photo.alt} fill sizes={sizes} preload={eager} className="object-cover" />
        <span className="date" aria-hidden>
          {date}
        </span>
      </div>
      <figcaption className="caption">{note}</figcaption>
    </figure>
  );
}

export default function Home() {
  return (
    <main className={`prints page flex-1 pb-16 ${display.variable} ${body.variable} ${stamp.variable} ${caption.variable}`}>
      <section className="grid gap-x-12 gap-y-4 pt-1 pb-14 sm:gap-y-6 lg:min-h-[calc(100svh-4rem)] lg:grid-cols-[1fr_1.05fr] lg:content-center lg:pb-20">
        <div className="lg:col-start-1 lg:row-start-1 lg:self-end">
          <h1 className="text-[clamp(2.4rem,6vw,4.75rem)]">Get the trip out of the group chat.</h1>
          <p className="mt-4 max-w-[30rem] text-lg leading-snug">
            Pick dates, vote on plans and split costs. Friends join with one link.
          </p>
        </div>

        <div className="relative mx-auto aspect-square w-full max-w-[34rem] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:aspect-square lg:self-center">
          <span className="tape left-[24%] top-0 -rotate-6" aria-hidden />
          <Print
            photo={PHOTOS.lisbon}
            note="Lisbon?"
            date="06 06"
            eager
            sizes="(min-width: 1024px) 340px, 65vw"
            className="drop !absolute date-left left-0 top-[2%] w-[57%]"
            style={{ "--r": "-6deg", "--d": "80ms" } as CSSProperties}
          />
          <Print
            photo={PHOTOS.tokyo}
            note="Tokyo??"
            date="10 14"
            eager
            sizes="(min-width: 1024px) 290px, 55vw"
            className="drop !absolute right-0 top-[15%] w-[50%]"
            style={{ "--r": "7deg", "--d": "200ms" } as CSSProperties}
          />
          <Print
            photo={PHOTOS.bali}
            note="Priya's pick"
            date="08 21"
            eager
            sizes="(min-width: 1024px) 320px, 60vw"
            className="drop !absolute bottom-0 left-[23%] w-[53%]"
            style={{ "--r": "3deg", "--d": "320ms" } as CSSProperties}
          />
        </div>

        <div className="lg:col-start-1 lg:row-start-2 lg:self-start">
          <form action="/trips/new" method="get" className="start max-w-[32rem]">
            <label htmlFor="to" className="block pb-2 font-bold">
              Where to? A rough idea is fine
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input id="to" name="to" maxLength={120} placeholder="e.g. Lisbon" autoComplete="off" />
              <button type="submit" className="btn btn-stamp shrink-0 px-6">
                Start a trip
              </button>
            </div>
          </form>
          <div className="mt-3 flex flex-wrap items-center gap-x-6">
            <Link href="/plan" className="link">
              Plan a trip with ideas
            </Link>
            <Link href="/destinations" className="link">
              Find a destination
            </Link>
          </div>
          <div className="print mt-2 inline-flex !bg-transparent !p-0 !shadow-none empty:hidden">
            <HomeMyTripsLink />
          </div>
        </div>
      </section>

      <section className="grid items-center gap-8 py-14 lg:grid-cols-2 lg:gap-16">
        <div>
          <h2 className={h2}>See the days that work for all of you.</h2>
          <p className="mt-5 max-w-[26rem] text-lg">Everyone taps their free days. The best stretches rise to the top.</p>
        </div>
        <div className="print mx-auto w-full max-w-[30rem] -rotate-1">
          <span className="tape -top-3 left-1/2 -ml-12 rotate-2" aria-hidden />
          <HeroCalendar />
          <p className="caption px-2">June works!</p>
        </div>
      </section>

      <section className="grid items-center gap-8 py-14 lg:grid-cols-2 lg:gap-16">
        <div className="order-2 lg:order-1">
          <div className="print mx-auto w-full max-w-[30rem] rotate-1 !p-5" aria-hidden>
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
          <p className="mt-5 max-w-[26rem] text-lg">Up, maybe or down. You confirm what the group picks.</p>
        </div>
      </section>

      <section className="grid items-center gap-8 py-14 lg:grid-cols-2 lg:gap-16">
        <div>
          <h2 className={h2}>Friends join with one link and a name.</h2>
          <p className="mt-5 max-w-[26rem] text-lg">Accounts are optional. No app to install.</p>
        </div>
        <div className="print mx-auto flex w-full max-w-[30rem] -rotate-1 flex-col gap-4 !p-5" aria-hidden>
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

      <section className="grid items-center gap-10 py-14 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div>
          <h2 className={h2}>Pick the dates. Pick the plan.</h2>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link href="/trips/new" className="btn btn-stamp px-7">
              Start a trip
            </Link>
            <p>Got an invite? Open the link your friend sent you.</p>
          </div>
        </div>
        <Print
          photo={PHOTOS["home-friends"]}
          note="Same time next year?"
          date="06 07"
          ratio="3 / 2"
          sizes="(min-width: 1024px) 560px, 100vw"
          className="rotate-1"
        />
      </section>

      <p className="mt-6 flex flex-wrap items-center gap-x-6 text-sm">
        <Link href="/explore" className="link">
          Explore activities
        </Link>
        <Link href="/credits" className="link">
          Photo credits
        </Link>
        <Link href="/privacy" className="link">
          Privacy
        </Link>
      </p>
    </main>
  );
}
