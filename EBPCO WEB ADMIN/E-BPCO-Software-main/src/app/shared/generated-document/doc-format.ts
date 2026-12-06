// Small formatting helpers shared by the generated-document component
// library — every one renders an honest placeholder rather than blank or
// fabricated text when a value isn't available yet.

import { formatDate, paperDate } from '../../core/format/date';
import { formatPeso } from '../../core/format/money';

export const PLACEHOLDER_PENDING = 'Pending';
export const PLACEHOLDER_NOT_ASSIGNED = 'Not yet assigned';
export const PLACEHOLDER_FOR_VERIFICATION = 'For verification';
export const PLACEHOLDER_NOT_ON_FILE = 'Not on file';
export const PLACEHOLDER_NOT_AVAILABLE = 'Not available';

/**
 * A date as people read it ("Sep 27, 2026"), from an ISO instant or a
 * YYYY-MM-DD date. The permit's issue date was printed as the raw instant
 * "2026-09-27T03:41:57.323Z" (found live 2026-09-27). A plain date is read as
 * a local calendar date so it never shifts a day west of Greenwich.
 */
export function formatDocDate(value: string | null | undefined, placeholder: string = PLACEHOLDER_NOT_ASSIGNED): string {
  return formatDate(value, placeholder);
}

/**
 * A date as a printed paper says it ("December 6, 2026"; owner decision
 * EV-21, 6 Dec 2026): permits, Orders of Payment and receipts. Screens keep
 * `formatDocDate` ("Dec 6, 2026").
 */
export function formatPaperDate(value: string | Date | null | undefined, placeholder: string = PLACEHOLDER_NOT_ASSIGNED): string {
  return paperDate(value, placeholder);
}

/** "₱1,234.00" (the house formatter); "Pending" while there is no amount yet. */
export function formatPHP(centavos: number | null | undefined): string {
  return formatPeso(centavos, PLACEHOLDER_PENDING);
}

export function displayOrPlaceholder(
  value: string | number | null | undefined,
  placeholder: string = PLACEHOLDER_NOT_ON_FILE,
): string {
  if (value === null || value === undefined) return placeholder;
  if (typeof value === 'string' && value.trim().length === 0) return placeholder;
  return String(value);
}

export function displayNumber(
  value: number | null | undefined,
  unit?: string,
  placeholder: string = PLACEHOLDER_NOT_ON_FILE,
): string {
  if (value === null || value === undefined) return placeholder;
  const formatted = value.toLocaleString('en-PH', { maximumFractionDigits: 2 });
  return unit ? `${formatted} ${unit}` : formatted;
}

export function displayBoolean(value: boolean | null | undefined, placeholder: string = PLACEHOLDER_NOT_ON_FILE): string {
  if (value === null || value === undefined) return placeholder;
  return value ? 'Yes' : 'No';
}

/** Reads a dot-path (e.g. "common.floorAreaSqm") off any object — used by TechnicalSummarySection to resolve config-defined field ids against the technical-data record. */
export function readPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined || typeof acc !== 'object') return undefined;
    return (acc as Record<string, unknown>)[key];
  }, source);
}
