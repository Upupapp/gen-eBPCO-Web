import {
  FULL_NAME, LEAVE_OUT, SheetData, buildRows, chunk, columnsRecord, convertDate, dateOrderEvidence, distinctValues,
  excelSerialToIso, guessMapping, guessPermitType, heldBackFromServer, heldBackRecords, isPlaceholderEmail,
  missingRequired, normaliseHeader, splitFullName, templateFor, toSheetData, typeKey, visibleEmail,
} from './record-import';
import { FILEABLE_PERMIT_TYPES } from './permit.model';
import { CASTILLA_TEST_SETTINGS, installCastilla, installLgu, resetLgu } from '../lgu/lgu-settings.testing';

const TEST_CITY = CASTILLA_TEST_SETTINGS.lgu!.name;

beforeEach(() => installCastilla());
afterEach(() => resetLgu());


/**
 * Records before eBPCO (migration 069): what the officer's browser makes of a
 * register before the server checks it. Every case here is a way a real
 * municipal register is written.
 */

const ACTIVE: readonly string[] = FILEABLE_PERMIT_TYPES;

function sheet(headers: string[], rows: (string | number | null)[][], firstRow = 2): SheetData {
  return {
    headers,
    rows: rows.map((r, i) => ({
      rowNumber: firstRow + i,
      raw: r,
      text: r.map((c) => (c === null ? null : String(c))),
    })),
    date1904: false,
  };
}

describe('the placeholder address of a record holder', () => {
  it('is recognised and never shown', () => {
    expect(isPlaceholderEmail('holder-0f1e@records.ebpco.invalid')).toBe(true);
    expect(isPlaceholderEmail('HOLDER-1@Records.EBPCO.invalid ')).toBe(true);
    expect(isPlaceholderEmail('maria@gmail.com')).toBe(false);
    expect(visibleEmail('holder-1@records.ebpco.invalid')).toBeNull();
    expect(visibleEmail('maria@gmail.com')).toBe('maria@gmail.com');
    expect(visibleEmail('')).toBeNull();
    expect(visibleEmail(null)).toBeNull();
  });
});

describe('the template', () => {
  it('writes friendly headers and one example row, names kept apart', () => {
    const permits = templateFor('permits');
    expect(permits.headers.slice(0, 5)).toEqual(['Permit Type', 'Permit No.', 'Date Issued (YYYY-MM-DD)', 'Surname', 'Given Name']);
    expect(permits.headers).not.toContain('Full name (SURNAME, Given names)');
    expect(permits.example.length).toBe(permits.headers.length);
    expect(permits.example[0]).toBe('Building Permit');
    const businesses = templateFor('businesses');
    expect(businesses.headers).toContain('Registration No. (DTI/SEC/CDA)');
    expect(businesses.headers).toContain('Date Registered (YYYY-MM-DD)');
  });

  it('shows the example permit number in the LGU’s own format', () => {
    expect(templateFor('permits').example[1]).toBe('BP-2019-000412');
    installLgu({
      ...CASTILLA_TEST_SETTINGS,
      numberFormats: { ...CASTILLA_TEST_SETTINGS.numberFormats, permit: '{LGU}-{PREFIX}-{YY}-{SEQ:5}' },
    });
    expect(templateFor('permits').example[1]).toBe(`${CASTILLA_TEST_SETTINGS.shortCode}-BP-19-00412`);
  });

  it('is read back by the guess exactly', () => {
    const { headers } = templateFor('permits');
    const mapping = guessMapping(headers, 'permits');
    expect(mapping['permitType']).toBe(0);
    expect(mapping['dateIssued']).toBe(2);
    expect(mapping['remarks']).toBe(headers.indexOf('Remarks'));
    expect(mapping[FULL_NAME]).toBe(-1);
    expect(missingRequired('permits', mapping)).toEqual([]);
  });
});

describe('the file', () => {
  it('takes the first non-empty row as the header and numbers rows as the spreadsheet does', () => {
    const data = toSheetData(
      [[], ['Permit No.', null, 'Permit No.'], ['BP-1', 'x', 'y'], [null, null, null], ['BP-2', null, null]],
      [[], ['Permit No.', null, 'Permit No.'], ['BP-1', 'x', 'y'], [null, null, null], ['BP-2', null, null]],
    );
    expect(data.headers).toEqual(['Permit No.', 'Column B', 'Permit No. (2)']);
    expect(data.rows.map((r) => r.rowNumber)).toEqual([3, 5]);
    expect(data.rows[0]!.text).toEqual(['BP-1', 'x', 'y']);
  });

  it('prefers the cell as shown (leading zeros) and keeps the raw value for dates', () => {
    const data = toSheetData([['No.', 'Date'], [412, 43539]], [['No.', 'Date'], ['0412', '03/15/19']]);
    expect(data.rows[0]!.text).toEqual(['0412', '03/15/19']);
    expect(data.rows[0]!.raw).toEqual([412, 43539]);
  });

  it('is empty for an empty sheet', () => {
    expect(toSheetData([[], [null]], [[], [null]]).headers).toEqual([]);
  });
});

describe('guessing the columns', () => {
  it('reads English, Filipino and abbreviated headers', () => {
    const headers = ['Uri ng Permit', 'Permit #', 'Petsa', 'Apelyido', 'Unang Pangalan', 'M.I.', 'Brgy', 'O.R. No.', 'Halaga', 'Remarks'];
    const m = guessMapping(headers, 'permits');
    expect(m['permitType']).toBe(0);
    expect(m['permitNumber']).toBe(1);
    expect(m['dateIssued']).toBe(2);
    expect(m['surname']).toBe(3);
    expect(m['givenName']).toBe(4);
    expect(m['middleName']).toBe(5);
    expect(m['barangay']).toBe(6);
    expect(m['orNumber']).toBe(7);
    expect(m['amountPaid']).toBe(8);
    expect(m['remarks']).toBe(9);
    expect(m[FULL_NAME]).toBe(-1);
  });

  it('gives each header to one field only, and leaves the rest "(not in file)"', () => {
    const m = guessMapping(['Date', 'Date of Birth', 'Type'], 'permits');
    expect(m['dateIssued']).toBe(0);
    expect(m['birthDate']).toBe(1);
    expect(m['permitType']).toBe(2);
    expect(m['surname']).toBe(-1);
    const used = Object.values(m).filter((i) => i >= 0);
    expect(new Set(used).size).toBe(used.length);
  });

  it('reads a real register: its own row count is not the permit number, the label wins', () => {
    const headers = ['No.', 'Date Issued', 'Permit No.', 'Type of Permit', 'Name of Owner/Applicant', 'Barangay',
      'Location of Project', 'Scope of Work', 'O.R. No.', 'Amount Paid', 'Contact No.', 'Remarks'];
    const m = guessMapping(headers, 'permits');
    expect(m['permitNumber']).toBe(2);
    expect(m['dateIssued']).toBe(1);
    expect(m['permitType']).toBe(3);
    expect(m[FULL_NAME]).toBe(4);
    expect(m['location']).toBe(6);
    expect(m['mobile']).toBe(10);
    expect(Object.values(m)).not.toContain(0);
    expect(missingRequired('permits', m)).toEqual([]);
  });

  it('finds a header that contains a field name', () => {
    const m = guessMapping(['Building Permit No.', 'Date Issued to Applicant', 'Barangay / Address'], 'permits');
    expect(m['permitNumber']).toBe(0);
    expect(m['dateIssued']).toBe(1);
    expect(m['barangay']).toBe(2);
  });

  it('guesses a one-column name only when the names are not apart', () => {
    expect(guessMapping(['Name of Applicant', 'Permit No.'], 'permits')[FULL_NAME]).toBe(0);
    expect(guessMapping(['Pangalan', 'Brgy'], 'permits')[FULL_NAME]).toBe(0);
    expect(guessMapping(['Name', 'Business Name'], 'businesses')[FULL_NAME]).toBe(0);
    expect(guessMapping(['Name of Owner', 'Business Name'], 'businesses')[FULL_NAME]).toBe(0);
    expect(guessMapping(['Owner', 'Trade Name'], 'businesses')[FULL_NAME]).toBe(0);
    const apart = guessMapping(['Surname', 'Given Name', 'Name'], 'permits');
    expect(apart['surname']).toBe(0);
    expect(apart['givenName']).toBe(1);
    expect(apart[FULL_NAME]).toBe(-1);
  });

  it('counts a full name as the surname and the given name', () => {
    const m = guessMapping(['Permit Type', 'Permit No.', 'Date Issued', 'Name of Applicant', 'Barangay'], 'permits');
    expect(missingRequired('permits', m)).toEqual([]);
    m[FULL_NAME] = -1;
    expect(missingRequired('permits', m)).toEqual(['Surname', 'Given Name']);
  });

  it('keeps the mapping by the file\'s own headers', () => {
    expect(columnsRecord(['Permit #', 'Brgy', 'Other'], { permitNumber: 0, barangay: 1, remarks: -1 }))
      .toEqual({ 'Permit #': 'permitNumber', Brgy: 'barangay' });
  });

  it('normalises headers to their letters', () => {
    expect(normaliseHeader('O.R. No.')).toBe('orno');
    expect(normaliseHeader('Permit #')).toBe('permitno');
    expect(normaliseHeader('  Date Issued (YYYY-MM-DD) ')).toBe('dateissuedyyyymmdd');
  });
});

describe('the register\'s permit types', () => {
  it.each([
    ['BP', 'Building Permit'],
    ['Bldg', 'Building Permit'],
    ['Building', 'Building Permit'],
    ['bldg. permit - renovation', 'Building Permit'],
    ['CO', 'Certificate of Occupancy'],
    ['Occupancy', 'Certificate of Occupancy'],
    ['Zoning', 'Zoning / Locational Clearance'],
    ['Locational Clearance', 'Zoning / Locational Clearance'],
    ['Elec', 'Electrical Permit'],
    ['Electronics', 'Electronics Permit'],
    ['Fence', 'Fencing Permit'],
    ['Signage', 'Sign Permit'],
    ['Sign', 'Sign Permit'],
    ['Interior Design', 'Interior Design Permit'],
    ['Demo', 'Demolition Permit'],
    ['Plumbing', 'Plumbing Permit'],
    ['Sanitary', 'Sanitary Permit'],
    ['Mech', 'Mechanical Permit'],
    ['excavation permit', 'Excavation Permit'],
    ['civil/structural', 'Civil / Structural Permit'],
  ])('reads "%s" as %s', (label, type) => {
    expect(guessPermitType(label, ACTIVE)).toBe(type);
  });

  it('leaves to the officer what eBPCO does not issue', () => {
    expect(guessPermitType('FSIC', ACTIVE)).toBeNull();
    expect(guessPermitType('Business Permit', ACTIVE)).toBeNull();
    expect(guessPermitType('Mayor\'s Permit', ACTIVE)).toBeNull();
    expect(guessPermitType('', ACTIVE)).toBeNull();
    expect(guessPermitType('Something else', ACTIVE)).toBeNull();
  });

  it('never guesses a type that is not active', () => {
    expect(guessPermitType('BP', ['Fencing Permit'])).toBeNull();
  });

  it('lists each value once, however it is cased or spaced, with its count', () => {
    const data = sheet(['Type'], [['BP'], ['bp '], ['CO'], [null], ['B P']]);
    expect(distinctValues(data, 0)).toEqual([
      { key: 'bp', value: 'BP', count: 2 },
      { key: 'co', value: 'CO', count: 1 },
      { key: '', value: '', count: 1 },
      { key: 'b p', value: 'B P', count: 1 },
    ]);
    expect(typeKey('  Bldg   Permit ')).toBe('bldg permit');
  });
});

describe('dates', () => {
  it('reads date cells (Excel serials), in both date systems', () => {
    expect(excelSerialToIso(43539)).toBe('2019-03-15');
    expect(excelSerialToIso(0)).toBeNull();
    expect(excelSerialToIso(61)).toBe('1900-03-01');
    expect(excelSerialToIso(42077, true)).toBe('2019-03-15');
    expect(convertDate(43539, 'MDY')).toBe('2019-03-15');
    expect(convertDate(43539.75, 'MDY')).toBe('2019-03-15');
    expect(convertDate(new Date(2019, 2, 15), 'MDY')).toBe('2019-03-15');
  });

  it('reads text dates month-first or day-first as the officer says', () => {
    expect(convertDate('03/04/2019', 'MDY')).toBe('2019-03-04');
    expect(convertDate('03/04/2019', 'DMY')).toBe('2019-04-03');
    expect(convertDate('3-4-19', 'MDY')).toBe('2019-03-04');
    expect(convertDate('15.03.2019', 'DMY')).toBe('2019-03-15');
    expect(convertDate('2019-3-5', 'DMY')).toBe('2019-03-05');
    expect(convertDate('2019/03/05', 'MDY')).toBe('2019-03-05');
  });

  it('reads month names, English and Filipino', () => {
    expect(convertDate('March 15, 2019', 'MDY')).toBe('2019-03-15');
    expect(convertDate('Mar. 15 2019', 'DMY')).toBe('2019-03-15');
    expect(convertDate('15 March 2019', 'MDY')).toBe('2019-03-15');
    expect(convertDate('15-Mar-2019', 'MDY')).toBe('2019-03-15');
    expect(convertDate('Marso 15, 2019', 'MDY')).toBe('2019-03-15');
    expect(convertDate('Disyembre 1, 2018', 'MDY')).toBe('2018-12-01');
  });

  it('passes on what it cannot read, as written, and blanks as null', () => {
    expect(convertDate('13/13/2019', 'MDY')).toBe('13/13/2019');
    expect(convertDate('02/30/2019', 'MDY')).toBe('02/30/2019');
    expect(convertDate('sometime in 2019', 'MDY')).toBe('sometime in 2019');
    expect(convertDate('  ', 'MDY')).toBeNull();
    expect(convertDate(null, 'MDY')).toBeNull();
  });

  it('says when the order can be told from the dates themselves', () => {
    expect(dateOrderEvidence(['03/04/2019', '15/03/2019'])).toBe('DMY');
    expect(dateOrderEvidence(['03/04/2019', '03/15/2019'])).toBe('MDY');
    expect(dateOrderEvidence(['03/04/2019', '05/06/2019'])).toBe('either');
    expect(dateOrderEvidence(['2019-03-04', 43539, null])).toBe('none');
  });
});

describe('a name written in one column', () => {
  it('splits "SURNAME, Given names M." keeping the register\'s casing', () => {
    expect(splitFullName('DELA CRUZ, MARIA ELENA S.')).toEqual({
      surname: 'DELA CRUZ', given: 'MARIA ELENA', middle: 'S.', suffix: null, hadComma: true,
    });
    expect(splitFullName('Dela Cruz, Maria Elena S')).toMatchObject({ surname: 'Dela Cruz', given: 'Maria Elena', middle: 'S' });
  });

  it('takes a trailing Jr., Sr., II, III or IV as the suffix', () => {
    expect(splitFullName('Bautista, Jose Jr.')).toEqual({
      surname: 'Bautista', given: 'Jose', middle: null, suffix: 'Jr.', hadComma: true,
    });
    expect(splitFullName('Bautista, Jose S. Jr')).toMatchObject({ given: 'Jose', middle: 'S.', suffix: 'Jr' });
    expect(splitFullName('Reyes, Juan III')).toMatchObject({ given: 'Juan', suffix: 'III' });
    expect(splitFullName('Reyes, Juan, IV')).toMatchObject({ given: 'Juan', suffix: 'IV' });
    expect(splitFullName('Reyes Sr., Pedro')).toMatchObject({ surname: 'Reyes', given: 'Pedro', suffix: 'Sr.' });
  });

  it('never turns a lone given name into an initial', () => {
    expect(splitFullName('Santos, J.')).toMatchObject({ given: 'J.', middle: null });
  });

  it('leaves the surname blank without a comma, for the server to report', () => {
    expect(splitFullName('Maria Elena Dela Cruz')).toEqual({
      surname: '', given: 'Maria Elena Dela Cruz', middle: null, suffix: null, hadComma: false,
    });
  });
});

describe('rows for the server', () => {
  const headers = ['Permit Type', 'Permit No.', 'Date Issued', 'Surname', 'Given Name', 'Barangay', 'Remarks'];

  it('maps the register\'s types, converts dates and sends blanks the server can name', () => {
    const data = sheet(headers, [
      ['BP', 'BP-2019-0412', '03/15/2019', 'Dela Cruz', 'Maria', 'Poblacion', null],
      ['FSIC', 'F-1', '03/16/2019', 'Reyes', 'Juan', 'Bonga', 'old'],
      ['BP', 'BP-2019-0413', 43540, null, 'Ana', 'bonga', 'x'.repeat(700)],
    ]);
    const mapping = guessMapping(headers, 'permits');
    const built = buildRows(data, {
      kind: 'permits', mapping, dateOrder: 'MDY',
      typeMap: { bp: 'Building Permit', fsic: LEAVE_OUT },
    });
    expect(built.leftOut).toEqual([{ rowNumber: 3, value: 'FSIC' }]);
    expect(built.rows).toHaveLength(2);
    expect(built.rows[0]).toEqual({
      rowNumber: 2, permitType: 'Building Permit', permitNumber: 'BP-2019-0412', dateIssued: '2019-03-15',
      surname: 'Dela Cruz', givenName: 'Maria', barangay: 'Poblacion', remarks: null,
    });
    // A blank required cell goes as "", never missing: the server names it for this row alone.
    expect(built.rows[1]!['surname']).toBe('');
    expect(built.rows[1]!['dateIssued']).toBe('2019-03-16');
    expect(String(built.rows[1]!['remarks']).length).toBe(600);
    // Optional columns the file does not have are not sent at all (the server refuses unknown keys, not missing ones).
    expect('orNumber' in built.rows[0]!).toBe(false);
  });

  it('splits a one-column name into the fields the file does not have apart', () => {
    const data = sheet(['Permit Type', 'Permit No.', 'Date Issued', 'Name of Applicant', 'Brgy'], [
      ['CO', 'CO 2020/0033', '2020-01-05', 'DELA CRUZ, MARIA ELENA S.', 'Poblacion'],
      ['CO', 'CO 2020/0034', '2020-01-06', 'Bautista, Jose Jr.', 'Bonga'],
      ['CO', 'CO 2020/0035', '2020-01-07', 'Juan Reyes', 'Bonga'],
    ]);
    const mapping = guessMapping(data.headers, 'permits');
    expect(mapping[FULL_NAME]).toBe(3);
    const built = buildRows(data, { kind: 'permits', mapping, dateOrder: 'MDY', typeMap: { co: 'Certificate of Occupancy' } });
    expect(built.rows[0]).toMatchObject({ surname: 'DELA CRUZ', givenName: 'MARIA ELENA', middleName: 'S.', suffix: null });
    expect(built.rows[1]).toMatchObject({ surname: 'Bautista', givenName: 'Jose', middleName: null, suffix: 'Jr.' });
    expect(built.rows[2]).toMatchObject({ surname: '', givenName: 'Juan Reyes' });
    expect(built.noComma).toEqual([4]);
    expect(FULL_NAME in built.rows[0]!).toBe(false);
  });

  it('builds business rows with the owner\'s name split the same way', () => {
    const data = sheet(['Business Name', 'DTI No', 'Date Registered', 'Owner', 'Barangay', 'Status'], [
      ['Aling Nena Store', 'DTI-1', '01/10/2018', 'Santos, Nena C.', 'San Roque', 'Active'],
    ]);
    const mapping = guessMapping(data.headers, 'businesses');
    expect(missingRequired('businesses', mapping)).toEqual([]);
    const built = buildRows(data, { kind: 'businesses', mapping, dateOrder: 'MDY' });
    expect(built.rows[0]).toEqual({
      rowNumber: 2, businessName: 'Aling Nena Store', registrationNumber: 'DTI-1', dateRegistered: '2018-01-10',
      ownerSurname: 'Santos', ownerGivenName: 'Nena', ownerMiddleName: 'C.', suffix: null, barangay: 'San Roque',
      status: 'Active',
    });
  });

  it('sends in batches', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 250)).toEqual([]);
  });
});

describe('rows held back', () => {
  it('lists every row that did not go in, with the reason and the row as the file has it', () => {
    const data = sheet(['Permit No.', 'Brgy'], [['BP-1', 'Poblacion'], ['BP-2', 'Nowhere'], ['BP-3', 'Bonga'], ['F-1', 'Bonga']]);
    const records = heldBackRecords(data, [
      { rowNumber: 2, outcome: 'imported', message: null },
      { rowNumber: 3, outcome: 'error', message: `"Nowhere" is not a barangay of ${TEST_CITY}.` },
      { rowNumber: 4, outcome: 'skipped', message: 'Already imported (IMP-2026-0001, row 4).' },
    ], [{ rowNumber: 5, value: 'FSIC' }]);
    expect(records).toEqual([
      { 'Row No.': '3', Outcome: 'Problem', Reason: `"Nowhere" is not a barangay of ${TEST_CITY}.`, 'Permit No.': 'BP-2', Brgy: 'Nowhere' },
      { 'Row No.': '4', Outcome: 'Already on file', Reason: 'Already imported (IMP-2026-0001, row 4).', 'Permit No.': 'BP-3', Brgy: 'Bonga' },
      { 'Row No.': '5', Outcome: 'Left out', Reason: 'Permit type "FSIC" was left out of this import.', 'Permit No.': 'F-1', Brgy: 'Bonga' },
    ]);
  });

  it('reads a past import\'s held-back rows under the template\'s headers', () => {
    const [record] = heldBackFromServer('permits', [
      { rowNumber: 7, outcome: 'error', message: 'The surname is blank.', row: { rowNumber: 7, permitNumber: 'BP-9', surname: '' } },
    ]);
    expect(record!['Row No.']).toBe('7');
    expect(record!['Outcome']).toBe('Problem');
    expect(record!['Permit No.']).toBe('BP-9');
    expect(record!['Surname']).toBe('');
    expect(record!['Permit Type']).toBe('');
  });
});
