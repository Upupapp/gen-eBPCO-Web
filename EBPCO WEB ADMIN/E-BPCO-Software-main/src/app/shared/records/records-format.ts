/**
 * How the Records-before-eBPCO screens say things, in one place: dates, a
 * match's strength, a citizen's verification, an import's status.
 */

/** A YYYY-MM-DD date as "Mar 15, 2019", read as a calendar date (never shifted by a time zone). */
export function formatYmd(ymd: string | null | undefined): string {
  if (!ymd) return '—';
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(y, m - 1, d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** A timestamp as "Oct 23, 2026, 9:05 AM". */
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-PH', {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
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

/** A citizen account's verification (migration 067), as the Citizens page says it. */
export function verificationLabel(status: string | null | undefined): string {
  switch (status) {
    case 'verified': return 'Verified account';
    case 'pending': return 'ID waiting';
    case 'rejected': return 'ID returned';
    case 'unsubmitted': return 'No ID yet';
    default: return '';
  }
}
