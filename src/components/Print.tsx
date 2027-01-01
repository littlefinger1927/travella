import type { CSSProperties } from "react";
import Image from "next/image";
import type { Photo } from "@/lib/photos";

/** A photo as a camera print: the picture, an orange camera date and a handwritten line. */
export function Print({
  photo,
  note,
  date,
  className,
  style,
  sizes,
  ratio = "4 / 3",
  position,
  eager = false,
}: {
  photo: Photo;
  note?: string;
  date?: string;
  className?: string;
  style?: CSSProperties;
  sizes: string;
  ratio?: string;
  position?: string;
  eager?: boolean;
}) {
  return (
    <figure className={`print ${className ?? ""}`} style={style}>
      <div className="relative overflow-hidden" style={{ aspectRatio: ratio }}>
        <Image src={photo.src} alt={photo.alt} fill sizes={sizes} preload={eager} className="object-cover" style={{ objectPosition: position }} />
        {date && (
          <span className="date" aria-hidden>
            {date}
          </span>
        )}
      </div>
      {note && <figcaption className="caption">{note}</figcaption>}
    </figure>
  );
}
