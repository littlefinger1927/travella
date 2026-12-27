import { Figure } from "./Figure";
import { mountSignpost } from "./signpost";

/** A signpost with nothing written on it, for results that are not there yet. */
export function EmptySignpost({ className = "" }: { className?: string }) {
  // It stands straight on the page, so the arms are filled with the page's colour.
  return <Figure name="signpost" mount={mountSignpost} plate="var(--mist)" className={className} />;
}
