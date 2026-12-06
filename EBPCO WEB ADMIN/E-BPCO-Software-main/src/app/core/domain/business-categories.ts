/**
 * The server's real `businesses.category` vocabulary (BUSINESS_CATEGORIES in
 * eBPCOBackend's `business-categories.ts`, migration 041): the ONE category
 * list in this portal. The stale six-value demo list (with "Wholesale", which
 * the API refuses with a 400) that `business.model.ts` and the Businesses page
 * used to carry is gone (ED-18, 6 Dec 2026).
 *
 * Was two separate identical copies of this same 8-value array — one in
 * `businesses.ts` (`REAL_CATEGORY_OPTIONS`), one in
 * `shared/application-intake/application-intake.ts` (`BUSINESS_CATEGORIES`)
 * — same drift risk the barangay list had before it had one source.
 * One shared source now.
 */
export const REAL_CATEGORY_OPTIONS: readonly string[] = [
  'Retail',
  'Food Service',
  'Services',
  'Manufacturing',
  'Construction',
  'Transport',
  'Agriculture',
  'Other',
];
