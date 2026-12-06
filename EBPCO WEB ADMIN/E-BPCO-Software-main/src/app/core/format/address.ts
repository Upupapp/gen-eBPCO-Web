/**
 * Addresses, one way (standards round, 6 Dec 2026): "Brgy. X" in lists and
 * running text, "Barangay X" on papers; blank parts skipped; "—" when there
 * is nothing.
 */

export interface AddressParts {
  readonly street?: string | null;
  readonly barangay?: string | null;
  readonly city?: string | null;
  readonly province?: string | null;
}

const tidy = (value: string | null | undefined): string => (value ?? '').replace(/\s+/gu, ' ').trim();

/** The barangay name without any "Brgy."/"Barangay" in front. */
export function bareBarangay(value: string | null | undefined): string {
  return tidy(value).replace(/^(brgy\.?|barangay)\s+/iu, '');
}

/** "Brgy. Poblacion" (lists, running text) or "Barangay Poblacion" (papers); "" for none. */
export function barangayLabel(value: string | null | undefined, style: 'list' | 'paper' = 'list'): string {
  const name = bareBarangay(value);
  if (name === '') return '';
  return `${style === 'paper' ? 'Barangay' : 'Brgy.'} ${name}`;
}

/** "Purok 2, Brgy. Poblacion, San Jose, Batangas"; `fallback` ("—") when every part is blank. */
export function addressLine(parts: AddressParts, style: 'list' | 'paper' = 'list', fallback = '—'): string {
  const line = [tidy(parts.street), barangayLabel(parts.barangay, style), tidy(parts.city), tidy(parts.province)]
    .filter((part) => part !== '')
    .join(', ');
  return line === '' ? fallback : line;
}
