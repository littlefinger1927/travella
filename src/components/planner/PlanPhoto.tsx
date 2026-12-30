import Image from "next/image";
import { destinationPhoto } from "@/lib/photos";

/** Object-position per destination so the crop keeps the subject of the photo. */
export const PHOTO_FOCUS: Record<string, string> = {
  lisbon: "50% 55%",
  "mexico-city": "50% 35%",
  tokyo: "50% 50%",
  reykjavik: "50% 55%",
  bali: "50% 50%",
  "cape-town": "50% 50%",
};

/** Photo banner for a plan card. Renders nothing for an unknown destination (we never guess). */
export function PlanBanner({ destinationId }: { destinationId: string }) {
  const photo = destinationPhoto(destinationId);
  if (!photo) return null;
  return (
    <div className="-mx-5 -mt-5 aspect-[4/3] overflow-hidden rounded-t-[0.55rem] bg-mist">
      <Image
        src={photo.src}
        alt={photo.alt}
        width={photo.width}
        height={photo.height}
        sizes="(min-width: 1152px) 360px, (min-width: 1024px) 30vw, 100vw"
        loading="lazy"
        className="size-full object-cover"
        style={{ objectPosition: PHOTO_FOCUS[destinationId] ?? "50% 50%" }}
      />
    </div>
  );
}

/** Small square thumbnail for the title row of a stored plan. */
export function PlanThumb({ destinationId }: { destinationId: string }) {
  const photo = destinationPhoto(destinationId);
  if (!photo) return null;
  return (
    <Image
      src={photo.src}
      alt={photo.alt}
      width={112}
      height={112}
      sizes="112px"
      loading="lazy"
      className="size-28 shrink-0 rounded-md object-cover"
      style={{ objectPosition: PHOTO_FOCUS[destinationId] ?? "50% 50%" }}
    />
  );
}
