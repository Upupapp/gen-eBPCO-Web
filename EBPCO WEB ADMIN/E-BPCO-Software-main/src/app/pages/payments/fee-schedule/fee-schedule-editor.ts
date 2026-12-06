import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FeeLine, FEE_LINES } from '../../../core/api/staff-payments.api';
import { FeeSchedule, StaffFeeConfigApi } from '../../../core/api/staff-fee-config.api';
import { ToastService } from '../../../shared/toast/toast.service';
import { formatDate, manilaToday } from '../../../core/format/date';
import { formatPeso } from '../../../core/format/money';
import { plural, pluralWord } from '../../../core/format/plural';
import {
  FeeChange,
  FeeGridInput,
  LINE_LABELS,
  LINE_SHORT,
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

type Step = 'fees' | 'review';
type CellState = '' | 'changed' | 'added' | 'removed' | 'invalid';

/**
 * "Change Fees": publishes a new fee schedule in two steps.
 *
 * 1. Set the fees: a grid pre-filled with the schedule in force, so the
 *    person changes only what is different.
 * 2. Review and publish: the ordinance, the start date, what changed, and
 *    what happens to everyone else's fees.
 *
 * Replaces a dialog that started empty and added one fee at a time (found
 * confusing 2026-10-06; publishing it as most people would have filled it
 * would have left every other permit type without fees).
 */
@Component({
  selector: 'app-fee-schedule-editor',
  templateUrl: './fee-schedule-editor.html',
  styleUrl: './fee-schedule-editor.scss',
})
export class FeeScheduleEditor implements OnInit {
  private readonly api = inject(StaffFeeConfigApi);
  private readonly toast = inject(ToastService);

  /** Every published version, newest first, as the Fee Schedule tab loaded them. */
  readonly schedules = input.required<readonly FeeSchedule[]>();
  readonly closed = output<void>();
  readonly published = output<FeeSchedule>();

  protected readonly lines = FEE_LINES;
  protected readonly lineLabels = LINE_LABELS;
  protected readonly lineShort = LINE_SHORT;
  /** The house formats (core/format): "₱1,234.00" and "Nov 4, 2026" on screen. */
  protected readonly php = formatPeso;
  protected readonly date = formatDate;
  protected readonly plural = plural;
  protected readonly pluralWord = pluralWord;
  /** Today in Manila, the day the server checks the start date against. */
  protected readonly today = manilaToday();

  protected readonly base = computed(() => baseScheduleOf(this.schedules()));
  protected readonly baseEntries = computed(() => this.base()?.entries ?? []);
  protected readonly rows = computed(() => rowsFor(this.baseEntries()));

  protected readonly step = signal<Step>('fees');
  protected readonly grid = signal<FeeGridInput>({});
  protected readonly ordinance = signal('');
  protected readonly effectiveFrom = signal(this.today);
  protected readonly version = signal('');
  private versionEdited = false;
  protected readonly confirmed = signal(false);
  protected readonly publishing = signal(false);
  protected readonly triedNext = signal(false);
  protected readonly triedPublish = signal(false);

  // Quick fill: one fee for every permit type.
  protected readonly fillLine = signal<FeeLine>('filing');
  protected readonly fillAmount = signal('');

  ngOnInit(): void {
    this.reset();
  }

  /** Back to an exact copy of the base schedule. */
  protected reset(): void {
    this.grid.set(gridFrom(this.rows(), this.baseEntries()));
    if (!this.versionEdited) this.version.set(this.suggestedVersion());
  }

  private suggestedVersion(): string {
    return suggestVersion(this.schedules().map((s) => s.version), this.effectiveFrom() || this.today);
  }

  protected cell(permitType: string, line: FeeLine): string {
    return this.grid()[permitType]?.[line] ?? '';
  }

  protected setCell(permitType: string, line: FeeLine, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.grid.update((g) => ({ ...g, [permitType]: { ...g[permitType], [line]: value } }));
  }

  protected applyFill(): void {
    const parsed = parseAmount(this.fillAmount());
    if (parsed.kind === 'invalid') {
      this.toast.error(parsed.message);
      return;
    }
    const value = this.fillAmount().trim();
    this.grid.update((g) => {
      const next: FeeGridInput = {};
      for (const row of this.rows()) {
        next[row.permitType] = { ...g[row.permitType], [this.fillLine()]: row.required ? value : g[row.permitType][this.fillLine()] };
      }
      return next;
    });
    const label = LINE_LABELS[this.fillLine()];
    this.toast.success(value === ''
      ? `${label} cleared for every permit type people can file.`
      : `${label} set to ${formatPeso(parsed.kind === 'ok' ? parsed.centavos : 0)} for every permit type people can file.`);
    this.fillAmount.set('');
  }

  protected setFillLine(event: Event): void {
    this.fillLine.set((event.target as HTMLSelectElement).value as FeeLine);
  }

  // ---- What the grid currently says --------------------------------------

  protected readonly entries = computed(() => entriesFrom(this.rows(), this.grid(), this.baseEntries(), this.ordinance()));
  protected readonly changes = computed(() => changesBetween(this.rows(), this.baseEntries(), this.entries()));
  protected readonly missing = computed(() => typesWithoutFees(this.rows(), this.grid()));
  protected readonly invalid = computed(() => invalidCells(this.rows(), this.grid()));

  protected readonly cellStates = computed(() => {
    const states: Record<string, CellState> = {};
    const before = new Map(this.baseEntries().map((e) => [`${e.permitType}|${e.line}`, e.amountCentavos]));
    for (const row of this.rows()) {
      for (const line of FEE_LINES) {
        const key = `${row.permitType}|${line}`;
        const parsed = parseAmount(this.grid()[row.permitType]?.[line] ?? '');
        const was = before.get(key);
        states[key] = parsed.kind === 'invalid' ? 'invalid'
          : parsed.kind === 'blank' ? (was === undefined ? '' : 'removed')
          : was === undefined ? 'added'
          : was === parsed.centavos ? '' : 'changed';
      }
    }
    return states;
  });

  protected stateOf(permitType: string, line: FeeLine): CellState {
    return this.cellStates()[`${permitType}|${line}`] ?? '';
  }

  protected wasText(permitType: string, line: FeeLine): string {
    const was = this.baseEntries().find((e) => e.permitType === permitType && e.line === line);
    return was ? `Was ${formatPeso(was.amountCentavos)}` : 'Not charged before';
  }

  protected total(permitType: string): number {
    return rowTotal(this.grid(), permitType);
  }

  protected rowMissing(permitType: string): boolean {
    return this.missing().includes(permitType);
  }

  /** Changes grouped by permit type, for the review step. */
  protected readonly changeGroups = computed(() => {
    const groups = new Map<string, FeeChange[]>();
    for (const c of this.changes()) groups.set(c.permitType, [...(groups.get(c.permitType) ?? []), c]);
    return [...groups.entries()].map(([permitType, items]) => ({ permitType, items }));
  });

  /** Optional types the new schedule will no longer price at all. */
  protected readonly droppedTypes = computed(() =>
    this.rows()
      .filter((r) => !r.required)
      .filter((r) => this.baseEntries().some((e) => e.permitType === r.permitType))
      .filter((r) => !this.entries().some((e) => e.permitType === r.permitType))
      .map((r) => r.permitType),
  );

  // ---- Step 2 checks ------------------------------------------------------

  protected readonly versionTaken = computed(() =>
    this.schedules().some((s) => s.version === this.version().trim()));

  protected readonly detailProblems = computed(() => {
    const problems: string[] = [];
    if (!this.ordinance().trim()) problems.push('Name the ordinance or issuance that sets these fees.');
    if (!this.effectiveFrom()) problems.push('Pick the date these fees take effect.');
    else if (this.effectiveFrom() < this.today) problems.push('The start date cannot be in the past. Pick today or a later date.');
    if (!this.version().trim()) problems.push('Give this schedule a version name.');
    else if (this.versionTaken()) problems.push(`Version "${this.version().trim()}" already exists. Use another name.`);
    if (!this.confirmed()) problems.push('Tick the box to confirm you checked the fees.');
    return problems;
  });

  protected setOrdinance(event: Event): void {
    this.ordinance.set((event.target as HTMLInputElement).value);
  }

  protected setEffectiveFrom(event: Event): void {
    this.effectiveFrom.set((event.target as HTMLInputElement).value);
    if (!this.versionEdited) this.version.set(this.suggestedVersion());
  }

  protected setVersion(event: Event): void {
    this.versionEdited = true;
    this.version.set((event.target as HTMLInputElement).value);
  }

  protected setConfirmed(event: Event): void {
    this.confirmed.set((event.target as HTMLInputElement).checked);
  }

  protected readonly startsToday = computed(() => this.effectiveFrom() === this.today);

  protected readonly effectSentence = computed(() => {
    const when = this.startsToday() ? 'From today' : `From ${formatDate(this.effectiveFrom())}`;
    const b = this.base();
    if (!b) return `${when}, every new assessment uses these fees.`;
    const until = this.startsToday() ? '' : ' (it stays in force until then)';
    return `${when}, every new assessment uses these fees, and version ${b.version} stops being used${until}.`;
  });

  // ---- Navigation ---------------------------------------------------------

  protected next(): void {
    this.triedNext.set(true);
    if (this.invalid().length > 0 || this.missing().length > 0) return;
    this.step.set('review');
  }

  protected back(): void {
    this.step.set('fees');
  }

  protected close(): void {
    if (this.publishing()) return;
    this.closed.emit();
  }

  protected async publish(): Promise<void> {
    this.triedPublish.set(true);
    if (this.publishing() || this.detailProblems().length > 0) return;
    if (this.invalid().length > 0 || this.missing().length > 0) {
      this.step.set('fees');
      return;
    }
    this.publishing.set(true);
    try {
      const result = await this.api.publish({
        version: this.version().trim(),
        effectiveFrom: this.effectiveFrom(),
        publishedBy: this.ordinance().trim(),
        entries: this.entries(),
      });
      if (result.kind === 'done') {
        this.toast.success(
          `Fee schedule ${result.schedule.version} published. It takes effect ${this.startsToday() ? 'today' : 'on ' + formatDate(this.effectiveFrom())}.`,
        );
        this.published.emit(result.schedule);
        return;
      }
      this.toast.error(result.kind === 'unavailable' ? 'This server cannot publish a fee schedule yet.' : result.message);
    } catch (error) {
      this.toast.error(error instanceof Error && error.message ? error.message : 'That could not be published. Try again.');
    } finally {
      this.publishing.set(false);
    }
  }
}
