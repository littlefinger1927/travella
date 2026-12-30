import Image from "next/image";
import { destinationPhoto } from "@/lib/photos";
import { PHOTO_FOCUS } from "@/components/planner/PlanPhoto";

/** The destination photo with its credit. Renders nothing for an unknown destination (we never guess). */
export function ExploreBanner({ destinationId, name }: { destinationId: string; name: string }) {
  const photo = destinationPhoto(destinationId);
  if (!photo) return null;
  return (
    <figure className="print mt-6" data-testid="destination-banner">
      <div className="aspect-[4/3] overflow-hidden bg-mist sm:aspect-[16/7]">
        <Image
          src={photo.src}
          alt={photo.alt}
          width={photo.width}
          height={photo.height}
          sizes="(min-width: 1152px) 1100px, 100vw"
          priority
          className="size-full object-cover"
          style={{ objectPosition: PHOTO_FOCUS[destinationId] ?? "50% 50%" }}
        />
      </div>
      <figcaption className="px-1 pt-2 text-sm text-ink-soft">
        {name}. Photo by{" "}
        <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ink">
          {photo.creator}
        </a>{" "}
        on Unsplash.
      </figcaption>
    </figure>
  );
}
