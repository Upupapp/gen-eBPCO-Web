/**
 * How the Records-before-eBPCO screens say things, in one place: dates, a
 * match's strength, a citizen's verification, an import's status.
 */
import { formatDate, formatDateTime } from '../../core/format/date';
import { statusLabel } from '../../core/status/status-map';

/**
 * A date-only fact (YYYY-MM-DD) as "Mar 15, 2019", "—" when there is none.
 * The house formatter reads a plain day as that calendar day and a timestamp
 * as its Manila day, so an imported "…T16:00Z" is not shown as the day before.
 */
export function formatYmd(ymd: string | null | undefined): string {
  return formatDate(ymd);
}

/** A timestamp as "Oct 23, 2026 · 9:05 AM" (the house date-and-time shape), "—" when there is none. */
export function formatWhen(iso: string | null | undefined): string {
  return formatDateTime(iso);
}

export function strengthLabel(strength: 'strong' | 'possible' | null | undefined): string {
  return strength === 'strong' ? 'Strong match' : strength === 'possible' ? 'Possible match' : 'No match';
}

/** The server's reasons ("same name", "same barangay") as one line. */
export function reasonsLine(reasons: readonly string[] | null | undefined): string {
  if (!reasons || reasons.length === 0) return '';
  const line = reasons.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * A citizen account's verification (migration 067), as a chip beside the
 * name. A refused ID reads as the status map says it ("ID not accepted",
 * owner decision EV-09) so staff and citizens see the same words; the other
 * chips keep a phrase that makes sense next to a name.
 */
export function verificationLabel(status: string | null | undefined): string {
  switch (status) {
    case 'verified': return 'Verified account';
    case 'pending': return 'ID waiting';
    case 'rejected': return statusLabel('verification', 'rejected');
    case 'unsubmitted': return 'No ID yet';
    default: return '';
  }
}
