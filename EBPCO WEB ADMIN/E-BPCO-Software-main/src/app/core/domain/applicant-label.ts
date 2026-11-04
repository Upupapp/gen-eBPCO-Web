/** What an application filed for no business says where a business name would be. */
export const PRIVATE_INDIVIDUAL = 'Private individual';

/** The placeholders a list or the API sends for "no business name". */
const NO_NAME = new Set(['', '—', 'not provided', 'not on file']);

/** The business's name, or null when `name` is empty or one of the "no name" placeholders. */
export function businessNameOf(name: string | null | undefined): string | null {
  const text = name?.trim() ?? '';
  return NO_NAME.has(text.toLowerCase()) ? null : text;
}

/**
 * Who an application is filed for (the "Applying as" line): the business's
 * name, "Business" for a business application whose name is not on file, and
 * "Private individual" otherwise. The stored value stays `residential`; only
 * the words change (design review, 4 Nov 2026: "Residential" named the
 * applicant with the building's use, and "—", "Individual" and "Not provided"
 * filled the same slot elsewhere). A business application always names its
 * business, so no name means a private individual.
 */
export function applicantLabel(app: {
  readonly businessName?: string | null;
  readonly applyingAs?: string | null;
}): string {
  const name = businessNameOf(app.businessName);
  if (name !== null) return name;
  return app.applyingAs === 'business' ? 'Business' : PRIVATE_INDIVIDUAL;
}
