import { Pipe, PipeTransform } from '@angular/core';
import { formatDate } from '../../core/format/date';

/**
 * One date format in every list: "Nov 3, 2026" (house style, 2026-11-03).
 * Lists showed 2026-10-14, 11/3/2026 6:56:53 PM and Nov 3, 2026 side by side.
 *
 * A `YYYY-MM-DD` day is read as a local date (midnight UTC is the day before
 * west of Greenwich); an ISO moment or a Date shows its day only — the time
 * belongs to the logs. Anything that is not a date ("Not yet submitted", "—")
 * passes through unchanged. The format itself is core/format/date.ts's.
 */
export function formatListDate(value: string | Date | null | undefined): string {
  return formatDate(value);
}

@Pipe({ name: 'listDate' })
export class ListDatePipe implements PipeTransform {
  transform(value: string | Date | null | undefined): string {
    return formatListDate(value);
  }
}
