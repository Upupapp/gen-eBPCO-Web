/**
 * The Admin Portal's one money formatter and one amount parser (standards
 * round, 6 Dec 2026). Amounts travel as integer centavos; screens and papers
 * read "₱1,234.00" (never "PHP 1,234.00", never "₱1234.00").
 */

const PESO = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "₱1,234.00" from centavos; `fallback` ("—") when there is no amount. */
export function formatPeso(centavos: number | null | undefined, fallback = '—'): string {
  if (centavos === null || centavos === undefined || !Number.isFinite(centavos)) return fallback;
  const sign = centavos < 0 ? '-' : '';
  return `${sign}₱${PESO.format(Math.abs(centavos) / 100)}`;
}

/** "₱1,234.00" from an amount in pesos (an imported record's old `amountPaid`); `fallback` when there is none. */
export function formatPesoAmount(pesos: number | string | null | undefined, fallback = '—'): string {
  if (pesos === null || pesos === undefined || pesos === '') return fallback;
  const value = typeof pesos === 'number' ? pesos : Number(String(pesos).replace(/[₱,\s]/g, ''));
  if (!Number.isFinite(value)) return fallback;
  return formatPeso(Math.round(value * 100), fallback);
}

/**
 * Centavos from what an officer typed ("1,234.5", "₱ 1234.50", "1234"):
 * null for blank, not a number, negative, or more than 2 decimals, so a
 * cleared box is never saved as 0 and 3 decimals are never rounded silently.
 */
export function parsePeso(text: string | number | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const cleaned = String(text).replace(/[₱,\s]/g, '').replace(/^PHP/i, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** A count with thousands separators, the same in every browser ("1,234"). */
export function formatCount(value: number | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  return value.toLocaleString('en-US');
}
