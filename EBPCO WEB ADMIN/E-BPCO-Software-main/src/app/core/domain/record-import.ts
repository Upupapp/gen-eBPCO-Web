import { manilaYear } from '../format/date';

/**
 * Records before eBPCO (ebpco-api migration 069): reading the Municipality's
 * own registers -- the permits it issued and the businesses it registered
 * before eBPCO -- into the rows `POST /staff/imports*` takes.
 *
 * Pure on purpose. The officer's browser reads the file (SheetJS, loaded only
 * when the import window opens) into a `SheetData`; everything after that --
 * guessing which column is which, the register's own permit-type labels,
 * dates written three different ways, a whole name in one column, and the
 * row each line becomes -- happens here, where a spec can pin it.
 *
 * The server checks every row again and says what is wrong in words an
 * officer can act on, so this file never refuses a row on its own: a value it
 * cannot convert is passed on as written, and the check step shows the
 * server's sentence about it.
 */

import { lguSettingsNow } from '../lgu/lgu-state';
import { expandFormat } from '../lgu/number-format';

export type ImportKind = 'permits' | 'businesses';

/** How a register writes 03/04/2019: month first (Philippine usage) or day first. */
export type DateOrder = 'MDY' | 'DMY';

/** At most this many rows per file. */
export const MAX_IMPORT_ROWS = 20_000;
/** Rows per request, for the check and for the import (the server takes up to 250 per import batch). */
export const IMPORT_BATCH_SIZE = 250;
/** The server's cap on any one cell. */
const MAX_CELL_LENGTH = 600;

/** The placeholder address the server gives a person named in a register, who has no sign-in. Never shown. */
const PLACEHOLDER_EMAIL = /@records\.ebpco\.invalid$/i;

/** Whether `email` is the server's placeholder for a register's record holder (no account, no real address). */
export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && PLACEHOLDER_EMAIL.test(email.trim());
}

/** The address, or null when it is the placeholder. Every screen that shows an applicant's email reads it through this. */
export function visibleEmail(email: string | null | undefined): string | null {
  if (email === null || email === undefined || email.trim() === '') return null;
  return isPlaceholderEmail(email) ? null : email;
}

// ── The columns ─────────────────────────────────────────────────────────────

export interface ImportField {
  /** The key the server takes, or `fullName` -- read here and split into the name fields. */
  readonly key: string;
  /** The header the template writes, and what the mapping step calls it. */
  readonly label: string;
  readonly required: boolean;
  /** Converted to YYYY-MM-DD. */
  readonly date?: boolean;
  /** Headers a register may use for it, in English and Filipino. */
  readonly aliases: readonly string[];
  /** The template's example row. */
  readonly example: string;
  /** Not a column of the template, and not sent: `fullName`. */
  readonly virtual?: boolean;
}

/** The key of the one-column name ("DELA CRUZ, MARIA ELENA S."). */
export const FULL_NAME = 'fullName';

const FULL_NAME_ALIASES = [
  'Name', 'Full Name', 'Complete Name', 'Name of Applicant', 'Applicant', 'Applicant Name', "Applicant's Name",
  'Pangalan', 'Buong Pangalan', 'Pangalan ng Aplikante',
];

export const PERMIT_FIELDS: readonly ImportField[] = [
  {
    key: 'permitType', label: 'Permit Type', required: true, example: 'Building Permit',
    aliases: ['Type', 'Type of Permit', 'Kind of Permit', 'Permit Kind', 'Uri', 'Uri ng Permit', 'Klase', 'Permit Applied'],
  },
  {
    key: 'permitNumber', label: 'Permit No.', required: true,
    // In this LGU's permit number format (a register's older numbers may differ; any text is read).
    get example(): string {
      const settings = lguSettingsNow();
      return expandFormat(settings.numberFormats.permit, { prefix: 'BP', shortCode: settings.shortCode, year: 2019, seq: 412 });
    },
    // Not a bare "No.": a register's first column is usually its own row count.
    aliases: ['Permit Number', 'Permit No', 'Permit #', 'Permit Num', 'Numero ng Permit', 'Clearance No.', 'Certificate No.'],
  },
  {
    key: 'dateIssued', label: 'Date Issued (YYYY-MM-DD)', required: true, date: true, example: '2019-03-15',
    aliases: ['Date Issued', 'Issued', 'Issue Date', 'Date of Issue', 'Date', 'Petsa', 'Petsa ng Pag-isyu', 'Date Released', 'Issued On'],
  },
  {
    key: 'surname', label: 'Surname', required: true, example: 'Dela Cruz',
    aliases: ['Last Name', 'Lastname', 'Family Name', 'Apelyido', 'Apelyido ng Aplikante'],
  },
  {
    key: 'givenName', label: 'Given Name', required: true, example: 'Maria Elena',
    aliases: ['First Name', 'Firstname', 'Given Names', 'Unang Pangalan', 'Pangalan (Una)'],
  },
  {
    key: 'middleName', label: 'Middle Name', required: false, example: 'Santos',
    aliases: ['M.I.', 'MI', 'Middle Initial', 'Middlename', 'Gitnang Pangalan'],
  },
  { key: 'suffix', label: 'Suffix', required: false, example: '', aliases: ['Name Extension', 'Ext', 'Ext.', 'Jr/Sr'] },
  {
    key: FULL_NAME, label: 'Full name (SURNAME, Given names)', required: false, virtual: true, example: '',
    aliases: FULL_NAME_ALIASES,
  },
  { key: 'barangay', label: 'Barangay', required: true, example: 'Poblacion', aliases: ['Brgy', 'Brgy.', 'Bgy', 'Bgy.', 'Barrio'] },
  {
    key: 'businessName', label: 'Business Name', required: false, example: '',
    aliases: ['Business', 'Trade Name', 'Establishment', 'Name of Business', 'Pangalan ng Negosyo'],
  },
  {
    key: 'businessRegNo', label: 'Business Reg. No. (DTI/SEC/CDA)', required: false, example: '',
    aliases: ['Business Reg No', 'Business Registration No', 'DTI No', 'SEC No', 'CDA No', 'DTI/SEC/CDA No', 'Registration No'],
  },
  {
    key: 'location', label: 'Location', required: false, example: 'Purok 3, Poblacion',
    aliases: ['Address', 'Project Location', 'Location of Project', 'Site', 'Lokasyon', 'Tirahan', 'Lugar'],
  },
  {
    key: 'scopeOfWork', label: 'Scope of Work', required: false, example: 'Two-storey residential house',
    aliases: ['Scope', 'Nature of Work', 'Description', 'Project', 'Project Description', 'Kind of Work'],
  },
  {
    key: 'validUntil', label: 'Valid Until (YYYY-MM-DD)', required: false, date: true, example: '',
    aliases: ['Valid Until', 'Validity', 'Expiry', 'Expiry Date', 'Expiration', 'Expiration Date', 'Valid To', 'Expires'],
  },
  {
    key: 'orNumber', label: 'OR No.', required: false, example: '7654321',
    aliases: ['O.R. No.', 'OR No', 'OR Number', 'O.R. Number', 'OR #', 'Official Receipt', 'Official Receipt No', 'Resibo'],
  },
  {
    key: 'amountPaid', label: 'Amount Paid', required: false, example: '2500.00',
    aliases: ['Amount', 'Fee', 'Fees', 'Fees Paid', 'Total Fees', 'Bayad', 'Halaga'],
  },
  {
    key: 'issuedBy', label: 'Issued By', required: false, example: 'Engr. Juan Reyes',
    aliases: ['Building Official', 'Signed By', 'Approved By', 'Signatory'],
  },
  {
    key: 'birthDate', label: 'Birth Date (YYYY-MM-DD)', required: false, date: true, example: '1980-07-21',
    aliases: ['Birth Date', 'Birthdate', 'Date of Birth', 'Birthday', 'DOB', 'Kaarawan', 'Petsa ng Kapanganakan'],
  },
  {
    key: 'mobile', label: 'Mobile No.', required: false, example: '09171234567',
    aliases: ['Mobile', 'Mobile Number', 'Contact No', 'Contact Number', 'Cellphone', 'Cellphone No', 'Cel No', 'Phone', 'Telepono'],
  },
  { key: 'email', label: 'Email', required: false, example: '', aliases: ['E-mail', 'Email Address'] },
  { key: 'lotTct', label: 'Lot / TCT No.', required: false, example: 'TCT T-12345', aliases: ['TCT', 'TCT No', 'Lot No', 'Lot', 'OCT', 'Title No'] },
  { key: 'relatedPermitNo', label: 'Related Permit No.', required: false, example: '', aliases: ['Related Permit', 'Related Permit Number'] },
  {
    key: 'registerRef', label: 'Register Ref. (book/page)', required: false, example: 'Book 3, p. 41',
    aliases: ['Register Ref', 'Ref', 'Reference', 'Logbook Ref', 'Logbook Page', 'Logbook', 'Book/Page', 'Page', 'Entry No', 'Control No'],
  },
  { key: 'remarks', label: 'Remarks', required: false, example: '', aliases: ['Notes', 'Note', 'Puna', 'Comments'] },
];

const OWNER_FULL_NAME_ALIASES = [
  'Owner', "Owner's Name", 'Name of Owner', 'Owner Name', 'Proprietor', 'Name of Proprietor', 'Name',
  'Full Name', 'Pangalan', 'Pangalan ng May-ari', 'May-ari',
];

export const BUSINESS_FIELDS: readonly ImportField[] = [
  {
    key: 'businessName', label: 'Business Name', required: true, example: 'Dela Cruz Sari-Sari Store',
    aliases: ['Business', 'Trade Name', 'Name of Business', 'Establishment', 'Pangalan ng Negosyo'],
  },
  {
    key: 'registrationNumber', label: 'Registration No. (DTI/SEC/CDA)', required: true, example: 'DTI-1234567',
    aliases: ['Registration No', 'Registration Number', 'Reg No', 'DTI No', 'SEC No', 'CDA No', 'DTI/SEC/CDA No', 'Business ID'],
  },
  {
    key: 'dateRegistered', label: 'Date Registered (YYYY-MM-DD)', required: true, date: true, example: '2018-01-10',
    aliases: ['Date Registered', 'Registered', 'Registration Date', 'Date', 'Petsa', 'Petsa ng Rehistro'],
  },
  {
    key: 'ownerSurname', label: 'Owner Surname', required: true, example: 'Dela Cruz',
    aliases: ['Surname', 'Last Name', 'Lastname', 'Owner Last Name', 'Family Name', 'Apelyido'],
  },
  {
    key: 'ownerGivenName', label: 'Owner Given Name', required: true, example: 'Maria Elena',
    aliases: ['Given Name', 'First Name', 'Firstname', 'Owner First Name', 'Unang Pangalan'],
  },
  {
    key: 'ownerMiddleName', label: 'Owner Middle Name', required: false, example: 'Santos',
    aliases: ['Middle Name', 'M.I.', 'MI', 'Middle Initial', 'Gitnang Pangalan'],
  },
  { key: 'suffix', label: 'Suffix', required: false, example: '', aliases: ['Name Extension', 'Ext', 'Ext.', 'Jr/Sr'] },
  {
    key: FULL_NAME, label: 'Owner full name (SURNAME, Given names)', required: false, virtual: true, example: '',
    aliases: OWNER_FULL_NAME_ALIASES,
  },
  { key: 'barangay', label: 'Barangay', required: true, example: 'Poblacion', aliases: ['Brgy', 'Brgy.', 'Bgy', 'Bgy.', 'Barrio'] },
  {
    key: 'street', label: 'Street / Purok', required: false, example: 'Purok 3',
    aliases: ['Street', 'Purok', 'Address', 'Business Address', 'Kalye', 'Tirahan'],
  },
  {
    key: 'category', label: 'Category', required: false, example: 'Retail',
    aliases: ['Line of Business', 'Kind of Business', 'Type of Business', 'Business Type', 'Type', 'Uri'],
  },
  {
    key: 'birthDate', label: 'Owner Birth Date (YYYY-MM-DD)', required: false, date: true, example: '',
    aliases: ['Birth Date', 'Birthdate', 'Date of Birth', 'Birthday', 'DOB', 'Kaarawan'],
  },
  {
    key: 'mobile', label: 'Mobile No.', required: false, example: '09171234567',
    aliases: ['Mobile', 'Mobile Number', 'Contact No', 'Contact Number', 'Cellphone', 'Cel No', 'Phone', 'Telepono'],
  },
  { key: 'email', label: 'Email', required: false, example: '', aliases: ['E-mail', 'Email Address'] },
  { key: 'status', label: 'Status (Active/Inactive)', required: false, example: 'Active', aliases: ['Status', 'Kalagayan'] },
  {
    key: 'registerRef', label: 'Register Ref. (book/page)', required: false, example: '',
    aliases: ['Register Ref', 'Ref', 'Reference', 'Logbook Ref', 'Logbook Page', 'Logbook', 'Book/Page', 'Page', 'Entry No', 'Control No'],
  },
  { key: 'remarks', label: 'Remarks', required: false, example: '', aliases: ['Notes', 'Note', 'Puna', 'Comments'] },
];

export function fieldsFor(kind: ImportKind): readonly ImportField[] {
  return kind === 'permits' ? PERMIT_FIELDS : BUSINESS_FIELDS;
}

/** The fields a full name fills, per kind: surname, given, middle, suffix. */
export function nameFieldsFor(kind: ImportKind): { surname: string; given: string; middle: string; suffix: string } {
  return kind === 'permits'
    ? { surname: 'surname', given: 'givenName', middle: 'middleName', suffix: 'suffix' }
    : { surname: 'ownerSurname', given: 'ownerGivenName', middle: 'ownerMiddleName', suffix: 'suffix' };
}

/** The template: the columns as headers and one example row (no `fullName`: the template keeps names apart). */
export function templateFor(kind: ImportKind): { headers: string[]; example: string[] } {
  const fields = fieldsFor(kind).filter((f) => !f.virtual);
  return { headers: fields.map((f) => f.label), example: fields.map((f) => f.example) };
}

// ── The file ────────────────────────────────────────────────────────────────

export interface SheetRow {
  /** The row's number in the spreadsheet, as the officer sees it beside the row. */
  readonly rowNumber: number;
  /** What the cell holds: text, a number (a date cell holds its serial), or nothing. */
  readonly raw: readonly unknown[];
  /** How the cell reads on screen -- "0412" rather than 412, "1,500.00". */
  readonly text: readonly (string | null)[];
}

export interface SheetData {
  readonly headers: readonly string[];
  readonly rows: readonly SheetRow[];
  /** The workbook counts dates from 1904 (old Mac Excel). */
  readonly date1904: boolean;
}

const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

/** "A", "B", … "AA" -- for a header cell left blank. */
function columnLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * A sheet's rows (as SheetJS gives them, blank rows kept so numbering holds)
 * as headers and data rows. The header row is the first row with anything in
 * it; a blank header is named after its column; a header used twice is told
 * apart with "(2)". Rows with nothing in them are dropped, numbered as the
 * spreadsheet numbers them. `firstRow` is the sheet's first row number (1
 * unless the used range starts lower).
 */
export function toSheetData(
  rawRows: readonly (readonly unknown[])[],
  textRows: readonly (readonly (string | null | undefined)[])[],
  firstRow = 1,
  date1904 = false,
): SheetData {
  const headerIndex = rawRows.findIndex((row) => row.some((cell) => !isBlank(cell)));
  if (headerIndex === -1) return { headers: [], rows: [], date1904 };
  const width = Math.max(...rawRows.map((row) => row.length), 0);
  const seen = new Map<string, number>();
  const headers: string[] = [];
  const headerRow = textRows[headerIndex] ?? rawRows[headerIndex] ?? [];
  for (let i = 0; i < width; i++) {
    const cell = headerRow[i] ?? rawRows[headerIndex]?.[i];
    let name = isBlank(cell) ? `Column ${columnLetter(i)}` : String(cell).replace(/\s+/g, ' ').trim();
    const count = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), count);
    if (count > 1) name = `${name} (${count})`;
    headers.push(name);
  }
  // Trailing columns with no header and nothing below are not columns.
  while (headers.length > 0 && headers[headers.length - 1]!.startsWith('Column ')
    && rawRows.every((row) => isBlank(row[headers.length - 1]))) {
    headers.pop();
  }
  const rows: SheetRow[] = [];
  for (let r = headerIndex + 1; r < rawRows.length; r++) {
    const raw = rawRows[r] ?? [];
    if (!raw.some((cell) => !isBlank(cell))) continue;
    const textRow = textRows[r] ?? [];
    rows.push({
      rowNumber: firstRow + r,
      raw: headers.map((_, i) => raw[i] ?? null),
      text: headers.map((_, i) => {
        const t = textRow[i];
        if (t !== undefined && t !== null) return String(t);
        const v = raw[i];
        return isBlank(v) ? null : String(v);
      }),
    });
  }
  return { headers, rows, date1904 };
}

// ── Guessing the columns ────────────────────────────────────────────────────

/** A header or alias reduced to its letters: "O.R. No." → "orno", "Permit #" → "permitno". */
export function normaliseHeader(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/#/g, 'no')
    .replace(/[^a-z0-9ñ]+/g, '');
}

/** Field key → the index of the file's header that holds it, or -1 for "(not in file)". */
export type ColumnMapping = Record<string, number>;

/**
 * Which header holds which field, guessed from the headers' words: first the
 * exact names (the template's own, then each field's English and Filipino
 * forms), then a header that contains one. Each header is given to one field
 * at most. The one-column full name is guessed only when the surname and the
 * given name are not both found on their own.
 */
export function guessMapping(headers: readonly string[], kind: ImportKind): ColumnMapping {
  const fields = fieldsFor(kind);
  const names = nameFieldsFor(kind);
  const normalised = headers.map(normaliseHeader);
  const taken = new Set<number>();
  const mapping: ColumnMapping = Object.fromEntries(fields.map((f) => [f.key, -1]));
  const aliasesOf = (f: ImportField): string[] =>
    [f.label, f.key, ...f.aliases].map(normaliseHeader).filter((a) => a.length > 0);

  // The first of a field's names (its own label first) that a free header carries.
  const pick = (aliases: readonly string[], matches: (header: string, alias: string) => boolean): number => {
    for (const alias of aliases) {
      const index = normalised.findIndex((h, i) => !taken.has(i) && matches(h, alias));
      if (index !== -1) return index;
    }
    return -1;
  };
  // Exact names first, field by field in the template's order.
  for (const field of fields) {
    const index = pick(aliasesOf(field), (h, a) => h === a);
    if (index !== -1) {
      mapping[field.key] = index;
      taken.add(index);
    }
  }
  // Then a header containing a name of five letters or more ("Name of Permittee's Surname").
  for (const field of fields) {
    if (mapping[field.key] !== -1 || field.key === FULL_NAME) continue;
    const index = pick(aliasesOf(field).filter((a) => a.length >= 5), (h, a) => h.includes(a));
    if (index !== -1) {
      mapping[field.key] = index;
      taken.add(index);
    }
  }
  // The one-column name only stands in for names not found apart.
  const apart = mapping[names.surname] !== -1 && mapping[names.given] !== -1;
  if (apart) {
    if (mapping[FULL_NAME] !== -1) mapping[FULL_NAME] = -1;
  } else if (mapping[FULL_NAME] === -1) {
    // "Name of Permittee", "Pangalan ng May-ari": any header naming a person.
    const person = kind === 'permits' ? /name|pangalan|permittee|applicant/ : /name|pangalan|owner|proprietor|mayari/;
    const index = normalised.findIndex((h, i) => !taken.has(i) && person.test(h)
      && !/business|negosyo|trade|establishment|official|signed|approved/.test(h));
    if (index !== -1) mapping[FULL_NAME] = index;
  }
  return mapping;
}

/** The required fields the mapping leaves out, by label. A full name stands in for the surname and the given name. */
export function missingRequired(kind: ImportKind, mapping: ColumnMapping): string[] {
  const names = nameFieldsFor(kind);
  const fullName = (mapping[FULL_NAME] ?? -1) >= 0;
  return fieldsFor(kind)
    .filter((f) => f.required && (mapping[f.key] ?? -1) < 0)
    .filter((f) => !(fullName && (f.key === names.surname || f.key === names.given)))
    .map((f) => f.label);
}

/** The mapping as `POST /staff/imports` keeps it: each header of the file, and the field it was read as. */
export function columnsRecord(headers: readonly string[], mapping: ColumnMapping): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, index] of Object.entries(mapping)) {
    if (index >= 0 && headers[index] !== undefined) out[headers[index]!.slice(0, 80)] = key;
  }
  return out;
}

// ── The register's permit types ─────────────────────────────────────────────

/** "Leave out": the rows of this type are held back, never sent. */
export const LEAVE_OUT = '__leave_out__';

/** A permit-type value folded for grouping: case and spacing do not make two types. */
export function typeKey(value: string | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

const TYPE_RULES: readonly { readonly test: RegExp; readonly type: string }[] = [
  { test: /occupan|^co$|^c\s?o$|cert.*occ/, type: 'Certificate of Occupancy' },
  { test: /zoning|locational|^lc$|^zlc$/, type: 'Zoning / Locational Clearance' },
  { test: /demoli|^demo\b/, type: 'Demolition Permit' },
  { test: /fenc/, type: 'Fencing Permit' },
  { test: /electronic/, type: 'Electronics Permit' },
  { test: /elec/, type: 'Electrical Permit' },
  { test: /interior/, type: 'Interior Design Permit' },
  { test: /\bsign(age|board)?s?\b|^signage/, type: 'Sign Permit' },
  { test: /mech/, type: 'Mechanical Permit' },
  { test: /sanit/, type: 'Sanitary Permit' },
  { test: /plumb/, type: 'Plumbing Permit' },
  { test: /architect|^arch\b/, type: 'Architectural Permit' },
  { test: /civil|struct/, type: 'Civil / Structural Permit' },
  { test: /excavat|^exc\b/, type: 'Excavation Permit' },
  { test: /building|bldg|^bp$|^b\.p\.?$/, type: 'Building Permit' },
];

/**
 * The eBPCO permit type a register's own label most likely means, among the
 * types eBPCO issues today (`activeTypes`), or null when it cannot tell --
 * the officer chooses then. "BP", "Bldg", "Building" are the Building Permit;
 * "CO", "Occupancy" the Certificate of Occupancy; and so on.
 */
export function guessPermitType(value: string | null, activeTypes: readonly string[]): string | null {
  const key = typeKey(value);
  if (key === '') return null;
  const exact = activeTypes.find((t) => t.toLowerCase() === key);
  if (exact !== undefined) return exact;
  // "Fire Safety Inspection" and "Business Permit" are not issued here; leave them to the officer.
  if (/fsec|fsic|fire|business permit|mayor/.test(key)) return null;
  const rule = TYPE_RULES.find((r) => r.test.test(key));
  return rule !== undefined && activeTypes.includes(rule.type) ? rule.type : null;
}

export interface DistinctValue {
  /** The value as the register first writes it ("" for a blank cell). */
  readonly value: string;
  readonly key: string;
  readonly count: number;
}

/** Every value of one column, with how many rows carry it, in the order they first appear. */
export function distinctValues(sheet: SheetData, index: number): DistinctValue[] {
  if (index < 0) return [];
  const byKey = new Map<string, { value: string; count: number }>();
  for (const row of sheet.rows) {
    const value = (row.text[index] ?? '').replace(/\s+/g, ' ').trim();
    const key = typeKey(value);
    const seen = byKey.get(key);
    if (seen === undefined) byKey.set(key, { value, count: 1 });
    else seen.count++;
  }
  return [...byKey.entries()].map(([key, v]) => ({ key, value: v.value, count: v.count }));
}

// ── Dates ───────────────────────────────────────────────────────────────────

const pad = (n: number): string => String(n).padStart(2, '0');

function isoOf(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** An Excel date serial as a calendar date: day 1 is 1900-01-01 (or 1904-01-02 in a 1904 workbook). */
export function excelSerialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial >= 2_958_466) return null;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + Math.floor(serial) * 86_400_000);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, january: 1, enero: 1,
  feb: 2, february: 2, pebrero: 2, febrero: 2,
  mar: 3, march: 3, marso: 3, marzo: 3,
  apr: 4, april: 4, abril: 4,
  may: 5, mayo: 5,
  jun: 6, june: 6, hunyo: 6, junio: 6,
  jul: 7, july: 7, hulyo: 7, julio: 7,
  aug: 8, august: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, setyembre: 9, septiembre: 9,
  oct: 10, october: 10, oktubre: 10, octubre: 10,
  nov: 11, november: 11, nobyembre: 11, noviembre: 11,
  dec: 12, december: 12, disyembre: 12, diciembre: 12,
};

/** A two-digit year as the century it most likely is: not after this year. */
function fullYear(year: number): number {
  if (year >= 100) return year;
  // This year in Manila, not the browser's zone (ED-23).
  const thisYear = manilaYear() % 100;
  return year <= thisYear ? 2000 + year : 1900 + year;
}

const NUMERIC_DATE = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/;

/**
 * A register's date as YYYY-MM-DD. A date cell (its serial number, or a Date),
 * 2019-03-15, 03/15/2019 or 15/03/2019 (by `order`), "March 15, 2019",
 * "15 Mar 2019" and the Filipino month names. Blank is null; anything it
 * cannot read is passed on as written, so the server's check names it.
 */
export function convertDate(value: unknown, order: DateOrder, date1904 = false): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : isoOf(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === 'number') return excelSerialToIso(value, date1904) ?? String(value);
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (text === '') return null;

  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (m) return isoOf(Number(m[1]), Number(m[2]), Number(m[3])) ?? text;

  m = NUMERIC_DATE.exec(text);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = fullYear(Number(m[3]));
    const [month, day] = order === 'MDY' ? [a, b] : [b, a];
    return isoOf(year, month, day) ?? text;
  }

  // "March 15, 2019", "Mar. 15 2019"
  m = /^([a-zñ]{3,10})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(text);
  if (m && MONTHS[m[1]!.toLowerCase()] !== undefined) {
    return isoOf(Number(m[3]), MONTHS[m[1]!.toLowerCase()]!, Number(m[2])) ?? text;
  }
  // "15 March 2019", "15-Mar-2019"
  m = /^(\d{1,2})[\s-]+([a-zñ]{3,10})\.?[\s,-]+(\d{4})$/i.exec(text);
  if (m && MONTHS[m[2]!.toLowerCase()] !== undefined) {
    return isoOf(Number(m[3]), MONTHS[m[2]!.toLowerCase()]!, Number(m[1])) ?? text;
  }
  // A serial typed as text (a CSV saved from Excel with the date column as General).
  if (/^\d{5}(\.\d+)?$/.test(text)) return excelSerialToIso(Number(text), date1904) ?? text;
  return text;
}

/**
 * What the dates written with slashes say about their order: 'MDY' or 'DMY'
 * when some date can only be read one way (a 15 first means day first),
 * 'either' when every one could be read both ways (the officer picks),
 * 'none' when no date is written that way.
 */
export function dateOrderEvidence(values: readonly unknown[]): 'MDY' | 'DMY' | 'either' | 'none' {
  let any = false;
  let dayFirst = false;
  let monthFirst = false;
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const m = NUMERIC_DATE.exec(value.trim());
    if (!m) continue;
    any = true;
    if (Number(m[1]) > 12) dayFirst = true;
    if (Number(m[2]) > 12) monthFirst = true;
  }
  if (!any) return 'none';
  if (dayFirst && !monthFirst) return 'DMY';
  if (monthFirst && !dayFirst) return 'MDY';
  return 'either';
}

// ── Names written in one column ─────────────────────────────────────────────

export interface SplitName {
  readonly surname: string;
  readonly given: string;
  readonly middle: string | null;
  readonly suffix: string | null;
}

const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
const INITIAL = /^[a-zñ]\.?$/i;

/**
 * "SURNAME, Given names M." apart: the surname before the first comma; after
 * it, a trailing Jr./Sr./II/III/IV is the suffix, a final single letter (with
 * or without its dot) the middle initial, and the rest the given names. As
 * written, case and all -- the server matches names in any case. Without a
 * comma there is no telling the surname, so it is left blank (the server then
 * says "the surname is blank") and `hadComma` is false.
 */
export function splitFullName(value: string | null): SplitName & { readonly hadComma: boolean } {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  const comma = text.indexOf(',');
  if (comma === -1) return { surname: '', given: text, middle: null, suffix: null, hadComma: false };
  let surname = text.slice(0, comma).trim();
  const tokens = text.slice(comma + 1).split(/[\s,]+/).filter((t) => t.length > 0);
  let suffix: string | null = null;
  if (tokens.length > 1 && SUFFIX.test(tokens[tokens.length - 1]!)) suffix = tokens.pop()!;
  // "Dela Cruz Jr., Juan": the suffix written after the surname.
  const surnameTokens = surname.split(' ');
  if (suffix === null && surnameTokens.length > 1 && SUFFIX.test(surnameTokens[surnameTokens.length - 1]!)) {
    suffix = surnameTokens.pop()!;
    surname = surnameTokens.join(' ');
  }
  let middle: string | null = null;
  if (tokens.length > 1 && INITIAL.test(tokens[tokens.length - 1]!)) middle = tokens.pop()!;
  return { surname, given: tokens.join(' '), middle, suffix, hadComma: true };
}

// ── Rows for the server ─────────────────────────────────────────────────────

/** One row as `POST /staff/imports/check` and `/rows` take it: every cell text, or null. */
export type WireRow = Readonly<Record<string, string | number | null>>;

export interface BuiltRows {
  /** The rows to send, in file order. */
  readonly rows: readonly WireRow[];
  /** Rows of a permit type the officer left out, held back here and never sent. */
  readonly leftOut: readonly { readonly rowNumber: number; readonly value: string }[];
  /** Rows whose one-column name had no comma, so no surname could be told. */
  readonly noComma: readonly number[];
}

export interface BuildOptions {
  readonly kind: ImportKind;
  readonly mapping: ColumnMapping;
  /** Permits only: the register's permit-type value (by `typeKey`) → an eBPCO permit type, or LEAVE_OUT. */
  readonly typeMap?: Readonly<Record<string, string>>;
  readonly dateOrder: DateOrder;
}

const cap = (text: string): string => (text.length > MAX_CELL_LENGTH ? text.slice(0, MAX_CELL_LENGTH) : text);

/**
 * The file's rows as the server takes them. Required fields go as text even
 * when blank ("" -- the server answers "the surname is blank" for that row,
 * where a missing value would refuse the whole batch); optional ones as null
 * when blank, and only when the file has them. Dates are converted; a
 * one-column name is split into the name fields the file does not have apart.
 */
export function buildRows(sheet: SheetData, options: BuildOptions): BuiltRows {
  const fields = fieldsFor(options.kind).filter((f) => !f.virtual);
  const names = nameFieldsFor(options.kind);
  const fullNameIndex = options.mapping[FULL_NAME] ?? -1;
  const nameKeys = new Set([names.surname, names.given, names.middle, names.suffix]);
  const rows: WireRow[] = [];
  const leftOut: { rowNumber: number; value: string }[] = [];
  const noComma: number[] = [];

  for (const row of sheet.rows) {
    const cellText = (index: number): string | null => {
      const t = row.text[index];
      if (t === null || t === undefined) return null;
      const trimmed = t.replace(/\s+/g, ' ').trim();
      return trimmed === '' ? null : cap(trimmed);
    };
    const out: Record<string, string | number | null> = { rowNumber: row.rowNumber };
    let split: ReturnType<typeof splitFullName> | null = null;
    if (fullNameIndex >= 0) {
      split = splitFullName(cellText(fullNameIndex));
      if (!split.hadComma && split.given !== '') noComma.push(row.rowNumber);
    }
    let skip = false;
    for (const field of fields) {
      const index = options.mapping[field.key] ?? -1;
      let value: string | null;
      if (index >= 0) {
        value = field.date
          ? convertDate(
            typeof row.raw[index] === 'number' || row.raw[index] instanceof Date ? row.raw[index] : cellText(index),
            options.dateOrder, sheet.date1904,
          )
          : cellText(index);
      } else if (split !== null && nameKeys.has(field.key)) {
        value = field.key === names.surname ? split.surname
          : field.key === names.given ? split.given
            : field.key === names.middle ? split.middle
              : split.suffix;
        if (value === '') value = null;
      } else if (field.required) {
        value = null;
      } else {
        continue;
      }
      if (field.key === 'permitType' && options.kind === 'permits') {
        const mapped = options.typeMap?.[typeKey(value)];
        if (mapped === LEAVE_OUT) {
          leftOut.push({ rowNumber: row.rowNumber, value: value ?? '' });
          skip = true;
          break;
        }
        if (mapped) value = mapped;
      }
      out[field.key] = field.required ? (value ?? '') : value;
    }
    if (!skip) rows.push(out);
  }
  return { rows, leftOut, noComma };
}

/** `items` in runs of `size`. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ── Rows held back ──────────────────────────────────────────────────────────

export interface RowAnswer {
  readonly rowNumber: number;
  readonly outcome: 'ready' | 'imported' | 'skipped' | 'error';
  readonly message: string | null;
}

export const OUTCOME_LABEL: Readonly<Record<string, string>> = {
  ready: 'Ready',
  imported: 'Imported',
  skipped: 'Already on file',
  error: 'Problem',
  'left-out': 'Left out',
};

/**
 * The rows that did not go in, for "Download rows held back (CSV)": the row
 * number, why, and the row as the file has it, so the officer can fix the
 * register and import just these again.
 */
export function heldBackRecords(
  sheet: SheetData,
  answers: readonly RowAnswer[],
  leftOut: readonly { readonly rowNumber: number; readonly value: string }[],
): Record<string, string>[] {
  const why = new Map<number, { outcome: string; message: string }>();
  for (const a of answers) {
    if (a.outcome === 'error' || a.outcome === 'skipped') {
      why.set(a.rowNumber, { outcome: OUTCOME_LABEL[a.outcome]!, message: a.message ?? '' });
    }
  }
  for (const l of leftOut) {
    why.set(l.rowNumber, { outcome: OUTCOME_LABEL['left-out']!, message: `Permit type "${l.value || '(blank)'}" was left out of this import.` });
  }
  const out: Record<string, string>[] = [];
  for (const row of sheet.rows) {
    const reason = why.get(row.rowNumber);
    if (reason === undefined) continue;
    const record: Record<string, string> = { 'Row No.': String(row.rowNumber), Outcome: reason.outcome, Reason: reason.message };
    sheet.headers.forEach((header, i) => {
      record[header] = row.text[i] ?? '';
    });
    out.push(record);
  }
  return out;
}

/**
 * The same, from a past import's `heldBack` (the server keeps each row as it
 * was sent): the columns under the template's own headers.
 */
export function heldBackFromServer(
  kind: ImportKind,
  heldBack: readonly { readonly rowNumber: number; readonly outcome: string; readonly message: string | null; readonly row: unknown }[],
): Record<string, string>[] {
  const fields = fieldsFor(kind).filter((f) => !f.virtual);
  return heldBack.map((h) => {
    const sent = (h.row ?? {}) as Record<string, unknown>;
    const record: Record<string, string> = {
      'Row No.': String(h.rowNumber),
      Outcome: OUTCOME_LABEL[h.outcome] ?? h.outcome,
      Reason: h.message ?? '',
    };
    for (const f of fields) {
      const v = sent[f.key];
      record[f.label] = v === null || v === undefined ? '' : String(v);
    }
    return record;
  });
}
