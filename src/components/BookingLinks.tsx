import { PROVIDER_LABELS, type ProviderId } from "@/lib/providers/types";
import { httpsUrl } from "@/lib/providers/clientParse";
import { formatAsOf } from "@/lib/providers/format";

export type KnownLink = { provider: ProviderId; url: string; fetchedAt: string };

type Props = {
  /** The confirmed activity proposals: title and the catalog activity id they came from. */
  activities: { activityId: string; title: string }[];
  /** Provider links we actually know, by catalog activity id. Nothing is guessed, so this is empty until a link is stored. */
  links?: Record<string, KnownLink>;
};

/**
 * Booking links for confirmed activities. Self-contained: it shows a link only when a provider link is
 * known for that activity, and otherwise one calm line. No search URLs, no invented links.
 */
export function BookingLinks({ activities, links = {} }: Props) {
  if (activities.length === 0) return null;
  const known = activities.map((a) => ({ a, link: links[a.activityId] })).filter((x) => x.link && httpsUrl(x.link.url));
  return (
    <div className="mt-5" data-testid="booking-links">
      <h3 className="display text-lg">Booking links</h3>
      {known.length === 0 ? (
        <p className="mt-1 text-sm text-ink-soft">Booking links appear here when a booking partner is connected.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {known.map(({ a, link }) => (
            <li key={a.activityId} className="text-sm">
              <a href={link!.url} target="_blank" rel="noopener noreferrer sponsored" className="font-semibold text-cobalt underline underline-offset-2">
                View {a.title} on {PROVIDER_LABELS[link!.provider]}
              </a>
              <span className="text-ink-soft"> (link from {PROVIDER_LABELS[link!.provider]}, as of {formatAsOf(link!.fetchedAt)})</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
