import type { Metadata } from "next";
import Image from "next/image";
import { PHOTO_LIST } from "@/lib/photos";

export const metadata: Metadata = {
  title: "Photo credits | TRAVELLA",
  description: "The photographers behind the pictures on Travella.",
};

export default function CreditsPage() {
  return (
    <main className="page flex-1 pb-20">
      <div className="pt-4 lg:pt-8">
        <h1 className="display text-[clamp(2.25rem,5vw,3.75rem)] leading-[1]">Photo credits</h1>
        <p className="mt-4 max-w-[34rem] text-lg text-ink-soft">
          The photos here are free to use under the Unsplash License, and we credit the photographers to say thank you.
        </p>
      </div>
      <ul className="mt-10 grid max-w-3xl gap-x-10 gap-y-6">
        {PHOTO_LIST.map(({ key, label, photo }) => (
          <li key={key} className="flex items-start gap-4 border-t border-line pt-6 first:border-t-0 first:pt-0">
            <Image src={photo.src} alt="" width={96} height={96} sizes="96px" className="size-20 shrink-0 rounded-xl object-cover sm:size-24" />
            <div className="min-w-0">
              <p className="font-semibold">{label}</p>
              <p className="text-ink-soft">{photo.alt}</p>
              <p className="mt-1 flex flex-col text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
                <a href={photo.sourceUrl} rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-semibold text-cobalt-deep underline underline-offset-2">
                  Photo by {photo.creator} on Unsplash
                </a>
                <a href={photo.licenseUrl} rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-cobalt-deep underline underline-offset-2">
                  {photo.licenseName}
                </a>
              </p>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-10 max-w-[34rem] text-sm text-ink-soft">The photos are only there to set a mood. They don&apos;t show a specific hotel, activity, price or booking.</p>
    </main>
  );
}
