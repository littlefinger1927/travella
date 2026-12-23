import { initialOf, travelerColor } from "@/lib/travelers";

type AvatarProps = {
  name: string;
  /** Position in the trip's member list: decides the color. */
  index: number;
  size?: number;
  /** Draw an outline in the page color so overlapping discs stay separate. */
  ring?: boolean;
  /** Decorative: the name is already written next to it. */
  decorative?: boolean;
  /** An empty outline: this person is not part of the thing being shown (for example, not free). */
  muted?: boolean;
};

export function Avatar({ name, index, size = 32, ring = false, decorative = false, muted = false }: AvatarProps) {
  const c = travelerColor(index);
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      title={name}
      className="display inline-flex shrink-0 items-center justify-center rounded-full leading-none select-none"
      style={{
        width: size,
        height: size,
        background: muted ? "transparent" : c.bg,
        color: muted ? "var(--ink-soft)" : c.fg,
        border: muted ? "1.5px dashed var(--line-strong)" : undefined,
        fontSize: Math.round(size * 0.46),
        boxShadow: ring ? "0 0 0 2px var(--ring, var(--mist))" : undefined,
      }}
    >
      {initialOf(name)}
    </span>
  );
}

/** A small colored dot for "this person" inside dense places like calendar days. */
export function Pip({ index, size = 8 }: { index: number; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: travelerColor(index).bg }}
    />
  );
}

type StackProps = { people: { name: string; index: number }[]; size?: number; max?: number };

/** Overlapping discs, like a group photo. */
export function AvatarStack({ people, size = 36, max = 6 }: StackProps) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span className="inline-flex items-center" role="list" aria-label="Travelers">
      {shown.map((p, i) => (
        <span key={p.index} role="listitem" style={{ marginLeft: i === 0 ? 0 : -size * 0.28 }}>
          <Avatar name={p.name} index={p.index} size={size} ring />
        </span>
      ))}
      {extra > 0 && (
        <span
          className="display inline-flex items-center justify-center rounded-full bg-ink text-xs text-white"
          style={{ width: size, height: size, marginLeft: -size * 0.28, boxShadow: "0 0 0 2px var(--ring, var(--mist))" }}
        >
          +{extra}
        </span>
      )}
    </span>
  );
}
