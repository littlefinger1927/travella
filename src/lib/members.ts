type Departable = { id: string; display_name: string; left_at: string | null };

/** People who left stay in shared history under their name, marked so. */
export const labelLeft = <T extends Departable>(rows: readonly T[]): T[] =>
  rows.map((m) => (m.left_at ? { ...m, display_name: `${m.display_name} (left)` } : m));

/** Who can be picked for something new, plus anyone already part of what is being edited. */
export const selectable = <T extends Departable>(members: readonly T[], keep: readonly (string | null)[] = []): T[] =>
  members.filter((m) => !m.left_at || keep.includes(m.id));
