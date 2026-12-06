/**
 * Philippine mobile and landline numbers, one way (standards round, 6 Dec
 * 2026). Stored 09XXXXXXXXX (the server normalises every path; this is the
 * same rule so a form shows what will be saved); shown "0917 123 4567";
 * landlines "(056) 123 4567". Mirrors ebpco-api common/standards/phone.ts.
 */

/** 09XXXXXXXXX from any accepted typing (+63 / 63 / 0 / bare 10 digits, spaces, dashes, dots); null when it is not a PH mobile. */
export function normalizeMobile(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  if (text === '' || /[^\d\s\-.()+]/u.test(text)) return null;
  if (text.indexOf('+') > 0) return null;
  const digits = text.replace(/\D/gu, '');
  const match = /^(?:63|0)?(9\d{9})$/u.exec(digits);
  return match ? `0${match[1]}` : null;
}

/** "0917 123 4567"; `fallback` ("—") when empty; a value that is not a mobile is shown trimmed, as stored. */
export function formatMobile(value: string | null | undefined, fallback = '—'): string {
  const text = (value ?? '').trim();
  if (text === '') return fallback;
  const mobile = normalizeMobile(text);
  if (mobile === null) return text;
  return `${mobile.slice(0, 4)} ${mobile.slice(4, 7)} ${mobile.slice(7)}`;
}

/** "(056) 123 4567" for an area code plus a 7-digit number; anything else as typed. */
export function formatLandline(value: string | null | undefined, fallback = '—'): string {
  const text = (value ?? '').trim();
  if (text === '') return fallback;
  let digits = text.replace(/\D/gu, '').replace(/^63/u, '');
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 7 || digits.length > 9) return text;
  const area = digits.slice(0, digits.length - 7);
  const local = digits.slice(digits.length - 7);
  const number = `${local.slice(0, 3)} ${local.slice(3)}`;
  return area === '' ? number : `(0${area}) ${number}`;
}
