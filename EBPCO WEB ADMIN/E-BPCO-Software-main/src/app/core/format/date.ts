/**
 * The two date formats every screen and document uses (design review, 4 Nov
 * 2026): "Nov 4, 2026" and "Nov 4, 2026 · 4:00 PM". Permits printed
 * "2026-11-04", timelines "Nov 4, 2026, 04:01 PM" and footers "November 4,
 * 2026 at 9:29 PM". Native date inputs keep the browser's own format.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A `YYYY-MM-DD` day as a local date (midnight UTC is the day before west of Greenwich); an ISO moment or a Date as is; null for anything else. */
function toDate(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = value.trim();
  const day = DAY.exec(text);
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  // The engine reads "Item 1" as a date: only text that starts like one is tried.
  if (!/^\d/.test(text) || !/\d{4}/.test(text)) return null;
  const when = new Date(text);
  return Number.isNaN(when.getTime()) ? null : when;
}

/** "Nov 4, 2026". `fallback` when there is no value; text that is not a date passes through unchanged. */
export function formatDate(value: string | Date | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;
  const when = toDate(value);
  if (!when) return typeof value === 'string' ? value : fallback;
  return when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "Nov 4, 2026 · 4:00 PM". `fallback` when there is no value; text that is not a date passes through unchanged. */
export function formatDateTime(value: string | Date | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;
  const when = toDate(value);
  if (!when) return typeof value === 'string' ? value : fallback;
  return `${formatDate(when)} · ${when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * The calendar day in the Philippines (UTC+8, no daylight saving) of a moment, as
 * YYYY-MM-DD. `toISOString().slice(0, 10)` gives the UTC day instead, which
 * is the day before for anything between midnight and 8 AM Manila time
 * (30 Nov 2026: an application filed at 1:40 AM listed as submitted the 29th).
 */
export function manilaDay(at: Date = new Date()): string {
  return new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}
