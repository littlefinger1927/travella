"use client";

import { useEffect, useState } from "react";
import { parseSearchResponse, parseStatusResponse } from "@/lib/providers/clientParse";
import { durationWords, priceLabel, priceLine } from "@/lib/providers/format";
import { describeStatus, NO_PARTNERS_SENTENCE } from "@/lib/providers/status";
import { PROVIDER_LABELS, type ProviderActivity, type SearchResponse } from "@/lib/providers/types";

type Props = { destinationId: string | null; destinationName: string | null; query: string };

type StatusState = "checking" | "none" | "ready" | "unknown";
type Fetched = { key: string; data: SearchResponse | null };

/**
 * "From booking partners". Loads after the page is interactive and never blocks or changes the sample
 * list. With no partner connected it calls nothing but the status route. Provider text is plain text only.
 */
export function ProviderSection({ destinationId, destinationName, query }: Props) {
  const [status, setStatus] = useState<StatusState>("checking");
  const [text, setText] = useState(query.trim());
  const [fetched, setFetched] = useState<Fetched | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setText(query.trim()), 400);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/providers/status", { cache: "no-store" });
        const list = res.ok ? parseStatusResponse(await res.json()) : null;
        if (!active) return;
        setStatus(list === null ? "unknown" : list.some((p) => p.configured) ? "ready" : "none");
      } catch {
        if (active) setStatus("unknown");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const key = destinationId ? `${destinationId}|${text}` : null;
  useEffect(() => {
    if (status !== "ready" || !destinationId || !key) return;
    const controller = new AbortController();
    (async () => {
      const params = new URLSearchParams({ destination: destinationId });
      if (text) params.set("q", text.slice(0, 60));
      try {
        const res = await fetch(`/api/providers/search?${params.toString()}`, { signal: controller.signal });
        const data = res.ok ? parseSearchResponse(await res.json()) : null;
        if (!controller.signal.aborted) setFetched({ key, data });
      } catch {
        if (!controller.signal.aborted) setFetched({ key, data: null });
      }
    })();
    return () => controller.abort();
  }, [status, destinationId, text, key]);

  const loading = status === "ready" && key !== null && fetched?.key !== key;
  const result = fetched && fetched.key === key ? fetched.data : undefined; // undefined: not loaded, null: failed
  const described = result ? describeStatus(result.providers) : null;

  return (
    <section aria-labelledby="partners-heading" className="mt-12" data-testid="provider-section">
      <h2 id="partners-heading" className="display text-2xl">
        From booking partners
      </h2>

      {status === "checking" && <p className="mt-2 text-sm text-ink-soft">Checking for booking partners...</p>}
      {status === "none" && (
        <p className="mt-2 max-w-[34rem] text-ink-soft" data-testid="no-partners">
          {NO_PARTNERS_SENTENCE}
        </p>
      )}
      {status === "unknown" && <p className="mt-2 max-w-[34rem] text-ink-soft">We couldn&apos;t check for booking partners, so you are seeing sample activities only.</p>}

      {status === "ready" && !destinationId && <p className="mt-2 max-w-[34rem] text-ink-soft">Choose a destination above to see activities from booking partners.</p>}

      {status === "ready" && destinationId && (
        <div className="mt-2" aria-live="polite">
          {loading && (
            <p role="status" className="text-ink-soft">
              Loading activities from booking partners{destinationName ? ` in ${destinationName}` : ""}...
            </p>
          )}
          {!loading && result === null && <p role="alert" className="alert max-w-[34rem]">We couldn&apos;t get activities from booking partners right now. The sample activities above still work.</p>}
          {!loading && result && described && (
            <>
              {described.headline && (
                <p role="alert" className="alert max-w-[40rem]" data-testid="partner-problem">
                  {described.headline}
                </p>
              )}
              {described.lines.length > 0 && (
                <ul className="mt-2 flex flex-col gap-1 text-sm text-ink-soft" aria-label="Booking partner status">
                  {described.lines.map((l) => (
                    <li key={l.id}>{l.text}</li>
                  ))}
                </ul>
              )}
              {result.activities.length > 0 && (
                <>
                  <p className="mt-3 max-w-[40rem] text-sm text-ink-soft">
                    Activities and prices come from our booking partners and can change. Check the details on their site. Prices are in the currency the partner returned.
                  </p>
                  <ul className="mt-4 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Activities from booking partners">
                    {result.activities.map((a) => (
                      <ProviderCard key={`${a.provider}:${a.externalId}`} a={a} />
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function ProviderCard({ a }: { a: ProviderActivity }) {
  const label = PROVIDER_LABELS[a.provider];
  const price = priceLine(a.price);
  const duration = durationWords(a.durationMinutes);
  const titleId = `partner-${a.provider}-${a.externalId}`;
  return (
    <li data-testid="provider-card" data-provider={a.provider} aria-labelledby={titleId} className="flex flex-col rounded-2xl border-[1.5px] border-line bg-paper p-5">
      {a.imageUrl && (
        <figure className="mb-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a partner-hosted image on an allow-listed host */}
          <img src={a.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="aspect-[3/2] w-full rounded-xl bg-mist object-cover" />
          <figcaption className="mt-1 text-xs text-ink-soft">Image: {a.imageCredit ?? label}</figcaption>
        </figure>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip" data-testid="provider-name">{label}</span>
      </div>
      <h3 id={titleId} className="display mt-2.5 text-xl leading-snug">
        {a.title}
      </h3>
      {a.summary && <p className="mt-2 text-sm text-ink-soft">{a.summary}</p>}
      {price ? (
        <>
          <p className="tnum display mt-2 text-xl" data-testid="provider-price">
            {price}
          </p>
          <p className="text-sm text-ink-soft" data-testid="provider-price-label">
            {priceLabel(label, a.fetchedAt)}
          </p>
        </>
      ) : (
        <p className="mt-2 text-sm text-ink-soft">{label} didn&apos;t return a price. Check their site.</p>
      )}
      <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-soft" aria-label="Details">
        {a.rating && (
          <li className="tnum">
            Rated {a.rating.value.toFixed(1)} out of 5 by {a.rating.count} {a.rating.count === 1 ? "person" : "people"}
          </li>
        )}
        {duration && <li>{duration}</li>}
        {a.freeCancellation && <li>Free cancellation, reported by {label}. Check on their site.</li>}
      </ul>
      <div className="mt-auto pt-4">
        {a.bookingUrl ? (
          <a href={a.bookingUrl} target="_blank" rel="noopener noreferrer sponsored" className="btn btn-quiet btn-small">
            View on {label}
            <span className="sr-only"> (opens in a new tab): {a.title}</span>
          </a>
        ) : (
          <p className="text-sm text-ink-soft">{label} didn&apos;t return a link for this one.</p>
        )}
      </div>
    </li>
  );
}
