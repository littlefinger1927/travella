/**
 * Every traveler gets a color, assigned by their position in the trip's member list
 * (members are listed in the order they joined, so a color stays with a person).
 * `fg` is the text color that keeps at least 4.5:1 contrast on that background.
 */
export type TravelerColor = { bg: string; fg: string; name: string };

export const TRAVELER_COLORS: TravelerColor[] = [
  { name: "tangerine", bg: "#F08A24", fg: "#0E1A33" },
  { name: "teal", bg: "#12A39A", fg: "#0E1A33" },
  { name: "plum", bg: "#8B4FB8", fg: "#FFFFFF" },
  { name: "pink", bg: "#E0508F", fg: "#0E1A33" },
  { name: "olive", bg: "#7A9A2E", fg: "#0E1A33" },
  { name: "sky", bg: "#3AA0E8", fg: "#0E1A33" },
  { name: "brick", bg: "#B4533C", fg: "#FFFFFF" },
  { name: "slate", bg: "#56657A", fg: "#FFFFFF" },
];

export function travelerColor(index: number): TravelerColor {
  const i = ((index % TRAVELER_COLORS.length) + TRAVELER_COLORS.length) % TRAVELER_COLORS.length;
  return TRAVELER_COLORS[i];
}

export function initialOf(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : "?";
}
