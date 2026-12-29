import Image from "next/image";
import { AvatarStack } from "@/components/Avatar";
import { PHOTO_FOCUS } from "@/components/planner/PlanPhoto";
import { destinationPhoto } from "@/lib/photos";
import { countdown, destinationIdFor } from "@/lib/tripHeader";

type Props = {
  name: string;
  destination: string;
  dates: string | null;
  start: string | null;
  end: string | null;
  cancelled: boolean;
  people: { name: string; index: number }[];
};

/** Today where the reader is, as YYYY-MM-DD. */
function localToday(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** The top of the trip: the place, and how long until you're there. */
export function TripHero({ name, destination, dates, start, end, cancelled, people }: Props) {
  const id = destinationIdFor(destination);
  const photo = destinationPhoto(id);
  const left = cancelled ? null : countdown(start, end, localToday());
  return (
    <header
      className={`mb-8 mt-2 overflow-hidden rounded-[1.75rem] bg-cobalt-deep text-white ${photo ? "lg:grid lg:grid-cols-[1.15fr_1fr]" : ""}`}
      style={{ ["--ring" as string]: "var(--cobalt-deep)" }}
    >
      {photo && (
        <div className="relative aspect-[2/1] lg:order-last lg:aspect-auto lg:min-h-full">
          <Image
            src={photo.src}
            alt={photo.alt}
            fill
            preload
            sizes="(min-width: 1024px) 560px, 100vw"
            className="object-cover"
            style={{ objectPosition: PHOTO_FOCUS[id!] ?? "50% 50%" }}
          />
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-6 px-6 py-7 sm:px-10 sm:py-10">
        <div>
          <h1 className="display break-words text-[clamp(2.25rem,5vw,3.75rem)] leading-[0.98]" data-testid="trip-name">
            {name}
          </h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-lg text-white/85">
            {destination && <span>{destination}</span>}
            <span>{dates ?? "Dates not chosen yet"}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          {left && (
            <p className="display tnum text-[clamp(2rem,4vw,2.75rem)] leading-none text-lemon" data-testid="trip-countdown">
              {left}
            </p>
          )}
          <div className="flex shrink-0 items-center gap-3">
            <AvatarStack people={people} size={44} />
            <span className="text-sm font-semibold text-white/85">{people.length} going</span>
          </div>
        </div>
      </div>
    </header>
  );
}
