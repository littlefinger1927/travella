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
    <header className="print mb-8 mt-1 !p-2 sm:!p-3">
      {photo && (
        <div className="relative aspect-[4/3] overflow-hidden sm:aspect-[2/1] lg:aspect-[21/9]">
          <Image
            src={photo.src}
            alt={photo.alt}
            fill
            preload
            sizes="(min-width: 1152px) 1060px, 100vw"
            className="object-cover"
            style={{ objectPosition: PHOTO_FOCUS[id!] ?? "50% 50%" }}
          />
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-8 gap-y-4 px-2 pb-2 pt-4 sm:px-4">
        <div className="min-w-0">
          <h1 className="display break-words text-[clamp(2.25rem,5vw,3.5rem)] leading-[0.98]" data-testid="trip-name">
            {name}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-lg text-ink-soft">
            {destination && <span>{destination}</span>}
            <span>{dates ?? "Dates not chosen yet"}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {left && (
            <p className="display tnum text-[clamp(1.75rem,4vw,2.5rem)] leading-none text-cobalt" data-testid="trip-countdown">
              {left}
            </p>
          )}
          <div className="flex shrink-0 items-center gap-3">
            <AvatarStack people={people} size={44} />
            <span className="text-sm font-semibold text-ink-soft">{people.length} going</span>
          </div>
        </div>
      </div>
    </header>
  );
}
