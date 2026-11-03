import { Pipe, PipeTransform } from '@angular/core';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * One date format in every list: "Nov 3, 2026" (house style, 2026-11-03).
 * Lists showed 2026-10-14, 11/3/2026 6:56:53 PM and Nov 3, 2026 side by side.
 *
 * A `YYYY-MM-DD` day is read as a local date (midnight UTC is the day before
 * west of Greenwich); an ISO moment or a Date shows its day only — the time
 * belongs to the logs. Anything that is not a date ("Not yet submitted", "—")
 * passes through unchanged.
 */
export function formatListDate(value: string | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  let when: Date;
  if (value instanceof Date) {
    when = value;
  } else {
    const day = DAY.exec(value.trim());
    if (day) {
      when = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    } else if (/\d{4}/.test(value) && /\d/.test(value.charAt(0))) {
      when = new Date(value);
    } else {
      return value;
    }
  }
  if (Number.isNaN(when.getTime())) return typeof value === 'string' ? value : '—';
  return when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

@Pipe({ name: 'listDate' })
export class ListDatePipe implements PipeTransform {
  transform(value: string | Date | null | undefined): string {
    return formatListDate(value);
  }
}
