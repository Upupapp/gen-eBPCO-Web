import { CASTILLA_BARANGAYS } from './castilla-barangays';

/**
 * The property an application is for, as the printed permit shows it.
 *
 * The application's own project / property address (`location`, typed by the
 * applicant or at the counter) comes first: a Residential application names no
 * business, so reading the business's address printed "Not on file" in every
 * row for a home (recording, 4 Nov 2026). The business's registered address is
 * used only for an application that gave none. The same rule as the Citizen
 * Portal's core/domain/property-address.ts, so both copies of a permit agree.
 */

interface BusinessAddress {
  readonly street?: string | null;
  readonly barangay?: string | null;
  readonly city?: string | null;
  readonly province?: string | null;
}

/** One row of the permit's "Property" section; `wide` spans both columns (a whole address). */
export interface PropertyRow {
  readonly label: string;
  readonly value: string;
  readonly wide: boolean;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The one Castilla barangay `address` names, or null when it names none or more than one (a street can share a barangay's name), so nothing is guessed. */
export function barangayIn(address: string): string | null {
  const text = address.toLowerCase();
  const named = new Set<string>();
  for (const barangay of CASTILLA_BARANGAYS) {
    if (new RegExp(`(^|[^a-z])${escapeRegExp(barangay.toLowerCase())}($|[^a-z])`).test(text)) named.add(barangay);
  }
  return named.size === 1 ? [...named][0] : null;
}

function orNotOnFile(value: string | null | undefined): string {
  const text = value?.trim() ?? '';
  return text === '' ? 'Not on file' : text;
}

/**
 * The "Property" rows: the application's address as filed, with its barangay
 * when it names exactly one; else the business's address; else the four rows
 * marked "Not on file".
 */
export function propertyRows(location: string | null | undefined, business: BusinessAddress | null | undefined): PropertyRow[] {
  const address = location?.trim() ?? '';
  if (address !== '') {
    const barangay = barangayIn(address);
    return [
      ...(barangay !== null ? [{ label: 'Barangay', value: barangay, wide: false }] : []),
      { label: 'Street / Location', value: address, wide: true },
    ];
  }
  return [
    { label: 'Barangay', value: orNotOnFile(business?.barangay), wide: false },
    { label: 'City / Municipality', value: orNotOnFile(business?.city), wide: false },
    { label: 'Street / Location', value: orNotOnFile(business?.street), wide: false },
    { label: 'Province', value: orNotOnFile(business?.province), wide: false },
  ];
}
