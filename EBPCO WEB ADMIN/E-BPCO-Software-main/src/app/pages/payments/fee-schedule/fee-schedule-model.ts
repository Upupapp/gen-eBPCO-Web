import { FeeLine, FEE_LINES } from '../../../core/api/staff-payments.api';
import { FeeSchedule, FeeScheduleEntry } from '../../../core/api/staff-fee-config.api';
import { ALL_PERMIT_TYPES, FILEABLE_PERMIT_TYPES } from '../../../core/domain/permit.model';
import { manilaYear } from '../../../core/format/date';
import { parsePeso } from '../../../core/format/money';

/**
 * The fee schedule as a grid: one row per permit type, one cell per fee line.
 *
 * The server stores a schedule as a flat list of (permit type, line, amount,
 * basis) entries and a new version REPLACES the whole list from its effective
 * date. The old dialog built that list one entry at a time from empty, so
 * changing one fee meant retyping all 37, and a permit type left out had no
 * fees at all from that date. The editor instead starts from a copy of the
 * current schedule and works on this grid. These functions are kept pure so
 * the rules are tested without the dialog.
 */

export const LINE_LABELS: Record<FeeLine, string> = {
  filing: 'Filing Fee',
  processing: 'Processing Fee',
  architectural: 'Architectural Fee',
  structural: 'Structural Fee',
  electrical: 'Electrical Fee',
  others: 'Other Fees',
};

/** Short column headings for the grid. */
export const LINE_SHORT: Record<FeeLine, string> = {
  filing: 'Filing',
  processing: 'Processing',
  architectural: 'Architectural',
  structural: 'Structural',
  electrical: 'Electrical',
  others: 'Other',
};

/** The server's ceiling on one fee (1,000,000,000 centavos). */
export const MAX_CENTAVOS = 1_000_000_000;

/** What the person typed in each cell; '' means the fee is not charged. */
export type FeeGridInput = Record<string, Record<FeeLine, string>>;

export interface FeeRow {
  readonly permitType: string;
  /** Applicants can file this type today, so it must keep at least one fee. */
  readonly required: boolean;
}

const KNOWN_ORDER: ReadonlyMap<string, number> = new Map(ALL_PERMIT_TYPES.map((t, i) => [t, i]));
const FILEABLE: ReadonlySet<string> = new Set(FILEABLE_PERMIT_TYPES);

/**
 * Every permit type people can file, plus any other type the base schedule
 * prices (a retired or non-portal type), so copying never drops a row.
 * Fileable types first in the portal's own order, then the rest A–Z.
 */
export function rowsFor(base: readonly FeeScheduleEntry[]): FeeRow[] {
  const types = new Set<string>([...FILEABLE_PERMIT_TYPES, ...base.map((e) => e.permitType)]);
  return [...types]
    .map((permitType) => ({ permitType, required: FILEABLE.has(permitType) }))
    .sort((a, b) => {
      if (a.required !== b.required) return a.required ? -1 : 1;
      const ai = KNOWN_ORDER.get(a.permitType) ?? Number.MAX_SAFE_INTEGER;
      const bi = KNOWN_ORDER.get(b.permitType) ?? Number.MAX_SAFE_INTEGER;
      return ai !== bi ? ai - bi : a.permitType.localeCompare(b.permitType);
    });
}

export function emptyLineInputs(): Record<FeeLine, string> {
  return Object.fromEntries(FEE_LINES.map((line) => [line, ''])) as Record<FeeLine, string>;
}

/** Centavos as the grid shows them for editing: "500" or "1200.50". */
export function centavosToInput(centavos: number): string {
  return centavos % 100 === 0 ? String(centavos / 100) : (centavos / 100).toFixed(2);
}

/** The grid pre-filled from a schedule's entries. */
export function gridFrom(rows: readonly FeeRow[], base: readonly FeeScheduleEntry[]): FeeGridInput {
  const grid: FeeGridInput = {};
  for (const row of rows) grid[row.permitType] = emptyLineInputs();
  for (const entry of base) {
    grid[entry.permitType] ??= emptyLineInputs();
    grid[entry.permitType][entry.line] = centavosToInput(entry.amountCentavos);
  }
  return grid;
}

export type ParsedAmount =
  | { readonly kind: 'blank' }
  | { readonly kind: 'ok'; readonly centavos: number }
  | { readonly kind: 'invalid'; readonly message: string };

/**
 * Pesos as typed ("1,200", "₱500", "75.5") to centavos. Blank means not
 * charged. Read by the portal's one amount parser (core/format/money.ts), so
 * the grid and the assessment line refuse the same things: a minus sign, a
 * word, or more than 2 decimals.
 */
export function parseAmount(raw: string): ParsedAmount {
  if (raw.replace(/[₱,\s]/g, '') === '') return { kind: 'blank' };
  const centavos = parsePeso(raw);
  if (centavos === null) {
    return { kind: 'invalid', message: 'Enter an amount in pesos, like 500 or 1200.50.' };
  }
  if (centavos > MAX_CENTAVOS) return { kind: 'invalid', message: 'That is more than ₱10,000,000.' };
  return { kind: 'ok', centavos };
}

export interface FeeChange {
  readonly permitType: string;
  readonly line: FeeLine;
  readonly kind: 'changed' | 'added' | 'removed';
  readonly before: number | null;
  readonly after: number | null;
}

/** Fees in `next` that differ from `base`, in grid order. */
export function changesBetween(
  rows: readonly FeeRow[],
  base: readonly FeeScheduleEntry[],
  next: readonly FeeScheduleEntry[],
): FeeChange[] {
  const key = (t: string, l: FeeLine) => `${t}\u0000${l}`;
  const before = new Map(base.map((e) => [key(e.permitType, e.line), e.amountCentavos]));
  const after = new Map(next.map((e) => [key(e.permitType, e.line), e.amountCentavos]));
  const changes: FeeChange[] = [];
  for (const row of rows) {
    for (const line of FEE_LINES) {
      const b = before.get(key(row.permitType, line)) ?? null;
      const a = after.get(key(row.permitType, line)) ?? null;
      if (b === a) continue;
      changes.push({
        permitType: row.permitType,
        line,
        kind: b === null ? 'added' : a === null ? 'removed' : 'changed',
        before: b,
        after: a,
      });
    }
  }
  return changes;
}

/**
 * The entries to publish. A fee left exactly as it was keeps the basis it
 * cites now; a fee that is new or different cites `newBasis`, the ordinance
 * the person named for this schedule.
 */
export function entriesFrom(
  rows: readonly FeeRow[],
  grid: FeeGridInput,
  base: readonly FeeScheduleEntry[],
  newBasis: string,
): FeeScheduleEntry[] {
  const entries: FeeScheduleEntry[] = [];
  for (const row of rows) {
    for (const line of FEE_LINES) {
      const parsed = parseAmount(grid[row.permitType]?.[line] ?? '');
      if (parsed.kind !== 'ok') continue;
      const same = base.find(
        (e) => e.permitType === row.permitType && e.line === line && e.amountCentavos === parsed.centavos,
      );
      entries.push({
        permitType: row.permitType,
        line,
        amountCentavos: parsed.centavos,
        basis: same ? same.basis : newBasis.trim(),
      });
    }
  }
  return entries;
}

/** Permit types people can file that would be left with no fee at all. */
export function typesWithoutFees(rows: readonly FeeRow[], grid: FeeGridInput): string[] {
  return rows
    .filter((row) => row.required)
    .filter((row) => FEE_LINES.every((line) => parseAmount(grid[row.permitType]?.[line] ?? '').kind === 'blank'))
    .map((row) => row.permitType);
}

/** Cells that are not a valid amount, as "Permit Type — Line" labels. */
export function invalidCells(rows: readonly FeeRow[], grid: FeeGridInput): string[] {
  const bad: string[] = [];
  for (const row of rows) {
    for (const line of FEE_LINES) {
      if (parseAmount(grid[row.permitType]?.[line] ?? '').kind === 'invalid') {
        bad.push(`${row.permitType} — ${LINE_LABELS[line]}`);
      }
    }
  }
  return bad;
}

/** Sum of a row's valid amounts, in centavos. */
export function rowTotal(grid: FeeGridInput, permitType: string): number {
  return FEE_LINES.reduce((sum, line) => {
    const parsed = parseAmount(grid[permitType]?.[line] ?? '');
    return parsed.kind === 'ok' ? sum + parsed.centavos : sum;
  }, 0);
}

/**
 * The schedule a new one should start from: a scheduled (future) version if
 * there is one, since it is the latest decision, else the one in force.
 */
export function baseScheduleOf(schedules: readonly FeeSchedule[]): FeeSchedule | null {
  return schedules.find((s) => s.status === 'Scheduled')
    ?? schedules.find((s) => s.status === 'In force')
    ?? null;
}

/** "2026.2" after "2026.1"; "2027.1" for the first version effective in 2027. */
export function suggestVersion(existing: readonly string[], effectiveFrom: string): string {
  const year = /^\d{4}/.exec(effectiveFrom)?.[0] ?? String(manilaYear());
  const taken = new Set(existing);
  let n = 1;
  for (const v of existing) {
    const m = new RegExp(`^${year}\\.(\\d+)$`).exec(v);
    if (m) n = Math.max(n, Number(m[1]) + 1);
  }
  while (taken.has(`${year}.${n}`)) n++;
  return `${year}.${n}`;
}

// "Today" for the start date is core/format/date.ts's manilaToday(): the
// Manila day whatever the officer's browser is set to, the day the server
// checks the start date against (standards round, 6 Dec 2026).
