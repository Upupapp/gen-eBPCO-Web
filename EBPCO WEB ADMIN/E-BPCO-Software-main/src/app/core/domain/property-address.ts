import { lguBarangaysNow } from '../lgu/lgu-state';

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

/** The one barangay of the configured LGU that `address` names, or null when it names none or more than one (a street can share a barangay's name), so nothing is guessed. */
export function barangayIn(address: string): string | null {
  const text = address.toLowerCase();
  const named = new Set<string>();
  for (const barangay of lguBarangaysNow()) {
    if (new RegExp(`(^|[^a-z])${escapeRegExp(barangay.toLowerCase())}($|[^a-z])`).test(text)) named.add(barangay);
  }
  return named.size === 1 ? [...named][0] : null;
}

/**
 * The "Property" section: one "Location" row, printed once (design review,
 * 4 Nov 2026: a Barangay row repeated what the address already said). The
 * application's address as filed; else the business's registered address on
 * one line; else "Not on file".
 */
export function propertyRows(location: string | null | undefined, business: BusinessAddress | null | undefined): PropertyRow[] {
  const address = location?.trim() ?? '';
  const fallback = [business?.street, business?.barangay, business?.city, business?.province]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join(', ');
  const value = address !== '' ? address : fallback !== '' ? fallback : 'Not on file';
  return [{ label: 'Location', value, wide: true }];
}
