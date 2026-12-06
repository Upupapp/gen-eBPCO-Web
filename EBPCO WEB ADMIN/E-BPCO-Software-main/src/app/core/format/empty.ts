/** The one empty-value mark on screens (standards round, 6 Dec 2026): "—", never "Not set", "N/A", "Not provided" or blank. */
export const EMPTY = '—';

/** The value trimmed, or "—" when there is none. */
export function orDash(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY;
  const text = String(value).trim();
  return text === '' ? EMPTY : text;
}
