import { Figure } from "./Figure";
import { mountSuitcase } from "./suitcase";

/** An open suitcase with nothing in it, for screens with nothing to show yet. */
export function EmptySuitcase({ className = "" }: { className?: string }) {
  return <Figure name="suitcase" mount={mountSuitcase} className={className} />;
}
