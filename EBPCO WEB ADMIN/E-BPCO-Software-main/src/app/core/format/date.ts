/**
 * The Admin Portal's ONE Manila date module (standards round, 6 Dec 2026).
 *
 * Screens: "Nov 4, 2026" and "Nov 4, 2026 · 4:00 PM" (design review I22,
 * the "·" separator); papers: "December 6, 2026" (owner decision EV-21).
 * Every moment is read in Asia/Manila, whatever time zone the officer's
 * browser is set to; a plain `YYYY-MM-DD` day is a calendar day and is shown
 * as written (never shifted a day by a time zone). Native date inputs keep
 * the browser's own format. Never print a raw ISO string.
 */

export const MANILA_TIME_ZONE = 'Asia/Manila';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A day (a calendar date, formatted in UTC so it never shifts) or a moment (formatted in Manila). */
interface When {
  readonly date: Date;
  readonly zone: string;
  readonly dayOnly: boolean;
}

function read(value: string | Date): When | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : { date: value, zone: MANILA_TIME_ZONE, dayOnly: false };
  }
  const text = value.trim();
  const day = DAY.exec(text);
  if (day) {
    const date = new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
    if (date.getUTCDate() !== Number(day[3])) return null;
    return { date, zone: 'UTC', dayOnly: true };
  }
  // The engine reads "Item 1" as a date: only text that starts like one is tried.
  if (!/^\d/.test(text) || !/\d{4}/.test(text)) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : { date, zone: MANILA_TIME_ZONE, dayOnly: false };
}

function empty(value: unknown): value is null | undefined | '' {
  return value === null || value === undefined || value === '';
}

/** "Nov 4, 2026". `fallback` when there is no value; text that is not a date passes through unchanged. */
export function formatDate(value: string | Date | null | undefined, fallback = '—'): string {
  if (empty(value)) return fallback;
  const when = read(value);
  if (!when) return typeof value === 'string' ? value : fallback;
  return when.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: when.zone });
}

/** "4:00 PM" in Manila; `fallback` for nothing or a plain day (which has no time). */
export function formatTime(value: string | Date | null | undefined, fallback = '—'): string {
  if (empty(value)) return fallback;
  const when = read(value);
  if (!when || when.dayOnly) return fallback;
  return when.date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: when.zone });
}

/** "Nov 4, 2026 · 4:00 PM" (a plain day reads "Nov 4, 2026"). `fallback` when there is no value; text that is not a date passes through unchanged. */
export function formatDateTime(value: string | Date | null | undefined, fallback = '—'): string {
  if (empty(value)) return fallback;
  const when = read(value);
  if (!when) return typeof value === 'string' ? value : fallback;
  const day = when.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: when.zone });
  if (when.dayOnly) return day;
  return `${day} · ${when.date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: when.zone })}`;
}

/** "Nov 4" (a board card, where the year is the column's); `fallback` for nothing. */
export function formatMonthDay(value: string | Date | null | undefined, fallback = '—'): string {
  if (empty(value)) return fallback;
  const when = read(value);
  if (!when) return typeof value === 'string' ? value : fallback;
  return when.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: when.zone });
}

/**
 * "December 6, 2026": the date printed on papers (owner decision EV-21,
 * 6 Dec 2026). The server sends it as `issuedOnText` on a new permit; this is
 * the same rule, for papers drawn before that field arrives.
 */
export function paperDate(value: string | Date | null | undefined, fallback = '—'): string {
  if (empty(value)) return fallback;
  const when = read(value);
  if (!when) return typeof value === 'string' ? value : fallback;
  return when.date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: when.zone });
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

/** Today in Manila time, YYYY-MM-DD. Ask each time: a value computed once goes stale after midnight. */
export function manilaToday(): string {
  return manilaDay(new Date());
}

/** The year in Manila time (1 Jan starts at Manila midnight, not 8 AM). */
export function manilaYear(at: Date = new Date()): number {
  return Number(manilaDay(at).slice(0, 4));
}

/** The Manila day of a value (YYYY-MM-DD), or null when it is not a date. */
export function manilaDayOf(value: string | Date | null | undefined): string | null {
  if (empty(value)) return null;
  const when = read(value);
  if (!when) return null;
  return when.dayOnly ? when.date.toISOString().slice(0, 10) : manilaDay(when.date);
}

/**
 * "Just now", "5 min ago", "3 hours ago", "Yesterday", then the date
 * ("Nov 4, 2026"): how long ago, the Esperanza way, never "45 days ago".
 */
export function timeAgo(value: string | Date | null | undefined, now: Date = new Date(), fallback = '—'): string {
  if (empty(value)) return fallback;
  const when = read(value);
  if (!when) return typeof value === 'string' ? value : fallback;
  if (when.dayOnly) return formatDate(value, fallback);
  const minutes = Math.floor((now.getTime() - when.date.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const today = manilaDay(now);
  const day = manilaDay(when.date);
  if (day === today) {
    const hours = Math.floor(minutes / 60);
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  const yesterday = manilaDay(new Date(now.getTime() - 86_400_000));
  if (day === yesterday) return 'Yesterday';
  return formatDate(when.date, fallback);
}
