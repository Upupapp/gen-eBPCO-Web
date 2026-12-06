import { FeeSchedule, FeeScheduleEntry } from '../../../core/api/staff-fee-config.api';
import { FILEABLE_PERMIT_TYPES } from '../../../core/domain/permit.model';
import {
  baseScheduleOf,
  changesBetween,
  entriesFrom,
  gridFrom,
  invalidCells,
  parseAmount,
  rowTotal,
  rowsFor,
  suggestVersion,
  typesWithoutFees,
} from './fee-schedule-model';

const ORD = 'Municipal Ordinance 2026-004 s.3';
/** The live 2026.1 shape: filing and processing for every type, plus Fencing's structural fee. */
const BASE: FeeScheduleEntry[] = [
  ...FILEABLE_PERMIT_TYPES.flatMap((permitType) => [
    { permitType, line: 'filing' as const, amountCentavos: 50000, basis: ORD },
    { permitType, line: 'processing' as const, amountCentavos: 120000, basis: ORD },
  ]),
  { permitType: 'Fencing Permit', line: 'structural', amountCentavos: 512000, basis: ORD },
  { permitType: 'Business Permit', line: 'filing', amountCentavos: 50000, basis: ORD },
];

describe('fee schedule editor rules', () => {
  const rows = rowsFor(BASE);

  it('copies every row of the current schedule, fileable types first and required', () => {
    expect(rows.slice(0, FILEABLE_PERMIT_TYPES.length).every((r) => r.required)).toBe(true);
    const business = rows.find((r) => r.permitType === 'Business Permit');
    expect(business).toEqual({ permitType: 'Business Permit', required: false });
    expect(rows.at(-1)?.permitType).toBe('Business Permit');
  });

  it('starts the grid from the current fees, so nothing is lost by changing one', () => {
    const grid = gridFrom(rows, BASE);
    expect(grid['Fencing Permit']).toEqual({
      filing: '500', processing: '1200', architectural: '', structural: '5120', electrical: '', others: '',
    });
    const unchanged = entriesFrom(rows, grid, BASE, 'Municipal Ordinance 2026-011');
    expect(unchanged).toHaveLength(BASE.length);
    expect(changesBetween(rows, BASE, unchanged)).toEqual([]);
    // Unchanged fees keep the ordinance they cite now.
    expect(unchanged.every((e) => e.basis === ORD)).toBe(true);
  });

  it('cites the new ordinance only for fees that are new or different', () => {
    const grid = gridFrom(rows, BASE);
    grid['Fencing Permit'].structural = '6,000';
    grid['Building Permit'].electrical = '300.50';
    grid['Sign Permit'].processing = '';
    const next = entriesFrom(rows, grid, BASE, ' Municipal Ordinance 2026-011 ');
    const find = (t: string, l: string) => next.find((e) => e.permitType === t && e.line === l);
    expect(find('Fencing Permit', 'structural')).toEqual({
      permitType: 'Fencing Permit', line: 'structural', amountCentavos: 600000, basis: 'Municipal Ordinance 2026-011',
    });
    expect(find('Building Permit', 'electrical')?.amountCentavos).toBe(30050);
    expect(find('Sign Permit', 'processing')).toBeUndefined();
    expect(find('Fencing Permit', 'filing')?.basis).toBe(ORD);

    expect(changesBetween(rows, BASE, next)).toEqual([
      { permitType: 'Building Permit', line: 'electrical', kind: 'added', before: null, after: 30050 },
      { permitType: 'Fencing Permit', line: 'structural', kind: 'changed', before: 512000, after: 600000 },
      { permitType: 'Sign Permit', line: 'processing', kind: 'removed', before: 120000, after: null },
    ]);
  });

  it('refuses to leave a fileable permit type without any fee, but a free one (0) is fine', () => {
    const grid = gridFrom(rows, BASE);
    grid['Excavation Permit'] = { filing: '', processing: '', architectural: '', structural: '', electrical: '', others: '' };
    grid['Business Permit'].filing = '';
    expect(typesWithoutFees(rows, grid)).toEqual(['Excavation Permit']);
    grid['Excavation Permit'].filing = '0';
    expect(typesWithoutFees(rows, grid)).toEqual([]);
  });

  it('reads pesos the way people type them, and names a bad cell', () => {
    expect(parseAmount('')).toEqual({ kind: 'blank' });
    expect(parseAmount('₱1,200')).toEqual({ kind: 'ok', centavos: 120000 });
    expect(parseAmount('75.5')).toEqual({ kind: 'ok', centavos: 7550 });
    expect(parseAmount('0')).toEqual({ kind: 'ok', centavos: 0 });
    expect(parseAmount('-5').kind).toBe('invalid');
    expect(parseAmount('12.345').kind).toBe('invalid');
    expect(parseAmount('20000000').kind).toBe('invalid');
    // The portal's one parser (core/format/money.ts): 'PHP 1,200.50' reads too, a word does not.
    expect(parseAmount('PHP 1,200.50')).toEqual({ kind: 'ok', centavos: 120050 });
    expect(parseAmount('1.2.3').kind).toBe('invalid');
    const grid = gridFrom(rows, BASE);
    grid['Sign Permit'].others = 'abc';
    expect(invalidCells(rows, grid)).toEqual(['Sign Permit — Other Fees']);
    expect(rowTotal(grid, 'Fencing Permit')).toBe(682000);
  });

  it('suggests the next free version name for the effective year', () => {
    expect(suggestVersion(['2026.1'], '2026-10-07')).toBe('2026.2');
    expect(suggestVersion(['2026.1', '2026.3'], '2026-12-01')).toBe('2026.4');
    expect(suggestVersion(['2026.1'], '2027-01-01')).toBe('2027.1');
    expect(suggestVersion([], '2026-10-07')).toBe('2026.1');
  });

  it('starts from a scheduled version when one exists, else the one in force', () => {
    const s = (version: string, status: FeeSchedule['status']): FeeSchedule =>
      ({ version, status, effectiveFrom: '2026-01-01', effectiveTo: null, publishedBy: null, entries: [] });
    expect(baseScheduleOf([s('2026.1', 'In force')])?.version).toBe('2026.1');
    expect(baseScheduleOf([s('2026.2', 'Scheduled'), s('2026.1', 'In force')])?.version).toBe('2026.2');
    expect(baseScheduleOf([s('2025.1', 'Superseded')])).toBeNull();
  });

  it('suggests the year of the start date, not of the browser clock', () => {
    // The start date decides the year; "today" is core/format/date.ts's manilaToday() (tested there).
    expect(suggestVersion(['2026.4'], '2027-01-01')).toBe('2027.1');
  });
});
