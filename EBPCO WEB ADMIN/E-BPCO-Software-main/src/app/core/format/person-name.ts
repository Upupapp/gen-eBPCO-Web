/**
 * Person names, one way (standards round, 6 Dec 2026; the Esperanza name
 * contract, shared fixture person-names.json). Stored as four parts: first,
 * middle (optional), last, suffix (optional). The SERVER normalises and
 * splits; this module only formats, and prefers what the server sends:
 *
 *   display   "Juan S. Dela Cruz Jr."      `name`      screens
 *   sorted    "Dela Cruz, Juan S. Jr."     `*NameSort` lists and exports
 *   official  "JUAN SANTOS DELA CRUZ JR."              papers (new permits)
 *
 * An older API sends only the parts (or one joined string): the same shapes
 * are then built here from the parts, never by splitting a one-box name.
 */

/** The suffix select: "None" is the empty value. */
export const NAME_SUFFIXES: readonly string[] = ['Jr.', 'Sr.', 'II', 'III', 'IV', 'V'];

export interface NameParts {
  readonly firstName?: string | null;
  readonly middleName?: string | null;
  readonly lastName?: string | null;
  readonly suffix?: string | null;
}

const tidy = (value: string | null | undefined): string => (value ?? '').replace(/\s+/gu, ' ').trim();
const join = (...pieces: string[]): string => pieces.filter((piece) => piece !== '').join(' ');

/** "S." from "Santos" (and "D." from "Dela Cruz"); "" when there is no middle name. */
export function middleInitial(middle: string | null | undefined): string {
  const letter = /\p{L}/u.exec(tidy(middle));
  return letter ? `${letter[0].toLocaleUpperCase('en')}.` : '';
}

/** "Juan S. Dela Cruz Jr." from the parts. */
export function displayNameOf(parts: NameParts): string {
  return join(tidy(parts.firstName), middleInitial(parts.middleName), tidy(parts.lastName), tidy(parts.suffix));
}

/** "Dela Cruz, Juan S. Jr." from the parts (no stray comma when a part is missing). */
export function sortedNameOf(parts: NameParts): string {
  const last = tidy(parts.lastName);
  const rest = join(tidy(parts.firstName), middleInitial(parts.middleName), tidy(parts.suffix));
  if (last === '') return rest;
  return rest === '' ? last : `${last}, ${rest}`;
}

/** "JUAN SANTOS DELA CRUZ JR." from the parts (the middle name in full). */
export function officialNameOf(parts: NameParts): string {
  return join(tidy(parts.firstName), tidy(parts.middleName), tidy(parts.lastName), tidy(parts.suffix)).toLocaleUpperCase('en');
}

/** The display name: the server's `name` when sent, else built from the parts; `fallback` when there is nothing. */
export function personName(person: NameParts & { readonly name?: string | null }, fallback = '—'): string {
  const sent = tidy(person.name);
  if (sent !== '') return sent;
  const built = displayNameOf(person);
  return built === '' ? fallback : built;
}

/** The sort/export name: the server's `nameSort` when sent, else built from the parts, else the display name. */
export function personSortName(person: NameParts & { readonly name?: string | null; readonly nameSort?: string | null }): string {
  const sent = tidy(person.nameSort);
  if (sent !== '') return sent;
  const built = sortedNameOf(person);
  return built !== '' ? built : tidy(person.name);
}

/** Compare two sort names the way a register is read (last, first, middle), case and accents aside. */
export function compareSortNames(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base' });
}

/**
 * What a name part becomes when it is saved, so a form can show it on blur:
 * trimmed, spaces collapsed, a part typed all lower case or ALL CAPS in Title
 * Case ("DE LOS SANTOS" -> "De Los Santos", "PEÑA" -> "Peña"); mixed case is
 * kept exactly as typed ("de la Cruz" stays). The same rule as the server's
 * normaliseNamePart (owner decision ED-03); the server still has the last word.
 */
export function tidyNamePart(value: string): string {
  const text = tidy(value);
  if (!/\p{L}/u.test(text)) return text;
  const lower = text.toLocaleLowerCase('en');
  const upper = text.toLocaleUpperCase('en');
  if (text !== lower && text !== upper) return text;
  return lower
    .replace(/(^|[\s\-'’])(\p{L})/gu, (_, before: string, letter: string) => `${before}${letter.toLocaleUpperCase('en')}`)
    .replace(/(^|\s)(ii|iii|iv|vi)(?=\.?(\s|$))/giu, (_, before: string, numeral: string) => `${before}${numeral.toUpperCase()}`);
}
