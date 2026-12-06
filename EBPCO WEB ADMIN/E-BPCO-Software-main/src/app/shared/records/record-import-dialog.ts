import { ListDatePipe } from '../utils/list-date.pipe';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { Icon } from '../icon/icon';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { ToastService } from '../toast/toast.service';
import { downloadCsv } from '../utils/export-csv';
import { FILEABLE_PERMIT_TYPES } from '../../core/domain/permit.model';
import { LguSettings } from '../../core/lgu/lgu-settings';
import {
  BuiltRows, ColumnMapping, DateOrder, FULL_NAME, IMPORT_BATCH_SIZE, ImportKind, LEAVE_OUT, MAX_IMPORT_ROWS,
  OUTCOME_LABEL, RowAnswer, SheetData, buildRows, chunk, columnsRecord, convertDate, dateOrderEvidence,
  distinctValues, fieldsFor, guessMapping, guessPermitType, heldBackFromServer, heldBackRecords, missingRequired,
  templateFor,
} from '../../core/domain/record-import';
import {
  ImportRowAnswer, ImportSummary, RecordsWrite, StaffRecordsApi,
} from '../../core/api/staff-records.api';
import { OpenedWorkbook, downloadTemplateXlsx, openWorkbook } from './sheet-reader';
import { formatWhen } from './records-format';
import { formatCount } from '../../core/format/money';
import { plural } from '../../core/format/plural';

type Tab = 'new' | 'past';
type Step = 'intro' | 'upload' | 'map' | 'check' | 'import' | 'summary';
type ProblemFilter = 'held' | 'error' | 'skipped' | 'left-out';

/** One "how eBPCO reads it" card on the Template step. */
interface GuideFormat {
  readonly icon: string;
  readonly title: string;
  readonly text: string;
  readonly example: string;
}

/** The Template step as cards rather than paragraphs: what goes in, what stays out, and how columns are read. */
interface ImportGuide {
  readonly include: string;
  readonly exclude: string | null;
  readonly formats: readonly GuideFormat[];
}

const GUIDES: Readonly<Record<ImportKind, ImportGuide>> = {
  permits: {
    include: 'Permits, clearances and certificates the Municipality has already issued, one row each.',
    exclude: 'Papers still in progress. Finish them on paper, or file them anew in eBPCO.',
    formats: [
      { icon: 'calendar', title: 'Dates', text: 'Write them as YYYY-MM-DD if you can; 03/15/2019 also works: you choose month-first or day-first in step 3.', example: '2019-03-15' },
      { icon: 'map', title: 'Barangay', text: "One of the LGU's barangays, spelled as in eBPCO. Capitals do not matter.", example: 'San Rafael' },
      { icon: 'file-check', title: 'Permit type', text: "eBPCO's name, or the register's own label: BP, CO and Bldg are matched in step 3.", example: 'Building Permit' },
      { icon: 'user', title: 'A name in one column', text: 'Surname first, then a comma.', example: 'DELA CRUZ, MARIA S.' },
    ],
  },
  businesses: {
    include: 'Businesses the Municipality has already registered, one row each.',
    exclude: null,
    formats: [
      { icon: 'calendar', title: 'Dates', text: 'Write them as YYYY-MM-DD if you can; 01/10/2018 also works: you choose month-first or day-first in step 3.', example: '2018-01-10' },
      { icon: 'building', title: 'Category', text: 'Retail, Food Service, Services, Manufacturing, Construction, Transport, Agriculture or Other. Anything else is filed under Other.', example: 'Retail' },
      { icon: 'check-circle', title: 'Status', text: 'Active or Inactive. A blank status is Active.', example: 'Active' },
      { icon: 'user', title: "An owner's name in one column", text: 'Surname first, then a comma.', example: 'DELA CRUZ, MARIA S.' },
    ],
  },
};

const STEPS: readonly { readonly key: Step; readonly label: string }[] = [
  { key: 'intro', label: 'Template' },
  { key: 'upload', label: 'File' },
  { key: 'map', label: 'Columns' },
  { key: 'check', label: 'Check' },
  { key: 'import', label: 'Import' },
  { key: 'summary', label: 'Summary' },
];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Importing a register kept before eBPCO (ebpco-api migration 069): the
 * permit register from Applications, the business registry from Businesses.
 * A window rather than a page, so there is no new sidebar entry (the owner
 * wants as few as possible).
 *
 * Template → file → columns → check (a dry run the server answers row by row)
 * → import in batches → summary, and the past imports with Undo. The file is
 * read in the browser; only its rows travel, as text.
 */
@Component({
  selector: 'app-record-import-dialog',
  imports: [ListDatePipe, DecimalPipe, FormsModule, Icon, ConfirmDialog],
  templateUrl: './record-import-dialog.html',
  styleUrl: './record-import-dialog.scss',
})
export class RecordImportDialog {
  private readonly api = inject(StaffRecordsApi);
  private readonly toast = inject(ToastService);
  private readonly lgu = inject(LguSettings);

  readonly kind = input.required<ImportKind>();
  /** Undo and Finish on a past import: the keepers'. The window is only offered to them anyway. */
  readonly canKeep = input(true);
  readonly closed = output<void>();
  /** Records went in or came out: the page behind reloads its list. */
  readonly changed = output<void>();

  protected readonly steps = STEPS;
  protected readonly maxRows = MAX_IMPORT_ROWS;
  protected readonly leaveOut = LEAVE_OUT;
  protected readonly fullNameKey = FULL_NAME;
  protected readonly outcomeLabel = OUTCOME_LABEL;
  protected readonly activeTypes: readonly string[] = FILEABLE_PERMIT_TYPES;

  protected readonly tab = signal<Tab>('new');
  protected readonly step = signal<Step>('intro');

  protected readonly what = computed(() => (this.kind() === 'permits' ? 'permit register' : 'business registry'));
  protected readonly fields = computed(() => fieldsFor(this.kind()));
  /** The guide for this kind, its Barangay card naming the configured LGU and how many barangays it has. */
  protected readonly guide = computed<ImportGuide>(() => {
    const guide = GUIDES[this.kind()];
    const barangays = `One of ${this.barangayCountText()}, spelled as in eBPCO. Capitals do not matter.`;
    return { ...guide, formats: guide.formats.map((f) => (f.title === 'Barangay' ? { ...f, text: barangays } : f)) };
  });

  /** "Naga's 27 barangays"; "the LGU's barangays" until the settings and the list are in. */
  protected barangayCountText(): string {
    const name = this.lgu.lguName();
    const count = this.lgu.barangays().length;
    if (name === '') return "the LGU's barangays";
    return count > 0 ? `${name}'s ${count} barangays` : `${name}'s barangays`;
  }

  /**
   * A guide line split around its date pattern, so the pattern shows as code: in plain text "Best as YYYY-MM-DD"
   * read as "Best asYYYY-MM-DD" (live check, 4 Nov 2026). Null when the line has no pattern.
   */
  protected withPattern(text: string): { before: string; pattern: string; after: string } | null {
    const pattern = 'YYYY-MM-DD';
    const at = text.indexOf(pattern);
    return at < 0 ? null : { before: text.slice(0, at), pattern, after: text.slice(at + pattern.length) };
  }
  /** The required columns, named without their format note ("Date Issued", not "Date Issued (YYYY-MM-DD)"). */
  protected readonly requiredColumns = computed(() => this.fields()
    .filter((f) => f.required && !f.virtual)
    .map((f) => f.label.replace(/\s*\(.*\)$/, '')));
  /** The type a file name says it is, for its badge: XLSX, XLS, ODS or CSV. */
  protected fileType(name: string): string {
    return (/\.(xlsx|xls|ods|csv)$/i.exec(name)?.[1] ?? 'File').toUpperCase();
  }

  // ── The file ───────────────────────────────────────────────────────────────

  private workbook: OpenedWorkbook | null = null;
  protected readonly fileName = signal<string | null>(null);
  protected readonly sheetNames = signal<readonly string[]>([]);
  protected readonly sheetName = signal<string | null>(null);
  protected readonly sheet = signal<SheetData | null>(null);
  protected readonly reading = signal(false);
  protected readonly readError = signal<string | null>(null);
  protected readonly tooMany = computed(() => (this.sheet()?.rows.length ?? 0) > MAX_IMPORT_ROWS);
  protected readonly readyToMap = computed(() => (this.sheet()?.rows.length ?? 0) > 0 && !this.tooMany());

  /** A file dragged over the drop area: the area lights up. */
  protected readonly dragging = signal(false);

  protected async onFile(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;
    await this.takeFile(file);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.reading()) this.dragging.set(true);
  }

  protected async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file && !this.reading()) await this.takeFile(file);
  }

  private async takeFile(file: File): Promise<void> {
    this.resetFromFile();
    if (!/\.(xlsx|xls|ods|csv)$/i.test(file.name)) {
      this.readError.set('Choose an Excel (.xlsx, .xls), OpenDocument (.ods) or CSV (.csv) file.');
      return;
    }
    this.reading.set(true);
    try {
      this.workbook = await openWorkbook(file);
      this.fileName.set(file.name);
      this.sheetNames.set(this.workbook.sheetNames);
      this.selectSheet(this.workbook.sheetNames[0] ?? null);
    } catch {
      this.workbook = null;
      this.readError.set('This file could not be read. Save it again from Excel as .xlsx or .csv and try again.');
    } finally {
      this.reading.set(false);
    }
  }

  protected selectSheet(name: string | null): void {
    this.sheetName.set(name);
    const data = name === null || this.workbook === null ? null : this.workbook.sheet(name);
    this.sheet.set(data);
    this.resetChecks();
    if (data !== null) {
      this.mapping.set(guessMapping(data.headers, this.kind()));
      this.typeMap.set({});
      this.guessTypes();
      const evidence = dateOrderEvidence(this.dateValues());
      this.dateOrder.set(evidence === 'DMY' ? 'DMY' : 'MDY');
    }
  }

  private resetFromFile(): void {
    this.workbook = null;
    this.fileName.set(null);
    this.sheetNames.set([]);
    this.sheetName.set(null);
    this.sheet.set(null);
    this.readError.set(null);
    this.resetChecks();
  }

  // ── The columns ────────────────────────────────────────────────────────────

  protected readonly mapping = signal<ColumnMapping>({});
  protected readonly typeMap = signal<Record<string, string>>({});
  protected readonly dateOrder = signal<DateOrder>('MDY');

  protected setColumn(field: string, index: string | number): void {
    this.mapping.update((m) => ({ ...m, [field]: Number(index) }));
    this.resetChecks();
    if (field === 'permitType') this.guessTypes();
  }

  /** The first value in the file under a column, for the mapping table's "e.g." */
  protected sampleOf(index: number): string {
    if (index < 0) return '';
    const row = this.sheet()?.rows.find((r) => (r.text[index] ?? '').trim() !== '');
    return row?.text[index]?.trim() ?? '';
  }

  protected readonly missing = computed(() => missingRequired(this.kind(), this.mapping()));

  /** A full name is read only when the surname and given name are not both in their own columns. */
  protected readonly fullNameIgnored = computed(() => {
    const m = this.mapping();
    const [surname, given] = this.kind() === 'permits' ? ['surname', 'givenName'] : ['ownerSurname', 'ownerGivenName'];
    return (m[FULL_NAME] ?? -1) >= 0 && (m[surname!] ?? -1) >= 0 && (m[given!] ?? -1) >= 0;
  });

  protected readonly types = computed(() => {
    const data = this.sheet();
    if (data === null || this.kind() !== 'permits') return [];
    return distinctValues(data, this.mapping()['permitType'] ?? -1);
  });

  private guessTypes(): void {
    const next: Record<string, string> = {};
    for (const t of this.types()) next[t.key] = this.typeMap()[t.key] ?? guessPermitType(t.value, this.activeTypes) ?? '';
    this.typeMap.set(next);
  }

  protected setType(key: string, value: string): void {
    this.typeMap.update((m) => ({ ...m, [key]: value }));
    this.resetChecks();
  }

  protected readonly typesUnchosen = computed(() => this.types().filter((t) => !this.typeMap()[t.key]).length);

  private dateValues(): unknown[] {
    const data = this.sheet();
    if (data === null) return [];
    const indexes = this.fields().filter((f) => f.date).map((f) => this.mapping()[f.key] ?? -1).filter((i) => i >= 0);
    return data.rows.flatMap((r) => indexes.map((i) => (typeof r.raw[i] === 'string' ? r.raw[i] : r.text[i])));
  }

  /** Whether the file's dates are written with slashes, and what they say about the order. */
  protected readonly dateEvidence = computed(() => {
    this.mapping();
    return dateOrderEvidence(this.dateValues());
  });

  /** Three dates of the main date column, as written and as they will be read. */
  protected readonly dateExamples = computed(() => {
    const data = this.sheet();
    const key = this.kind() === 'permits' ? 'dateIssued' : 'dateRegistered';
    const index = this.mapping()[key] ?? -1;
    if (data === null || index < 0) return [];
    const order = this.dateOrder();
    return data.rows
      .filter((r) => (r.text[index] ?? '').trim() !== '')
      .slice(0, 3)
      .map((r) => {
        const raw = r.raw[index];
        const value = typeof raw === 'number' || raw instanceof Date ? raw : r.text[index];
        return { from: r.text[index] ?? '', to: convertDate(value, order, data.date1904) ?? '' };
      });
  });

  protected setDateOrder(order: DateOrder): void {
    this.dateOrder.set(order);
    this.resetChecks();
  }

  protected readonly canCheck = computed(() =>
    this.sheet() !== null && !this.tooMany() && (this.sheet()?.rows.length ?? 0) > 0
    && this.missing().length === 0 && this.typesUnchosen() === 0);

  // ── The check ──────────────────────────────────────────────────────────────

  private readonly built = signal<BuiltRows | null>(null);
  protected readonly checkAnswers = signal<ReadonlyMap<number, ImportRowAnswer>>(new Map());
  protected readonly checking = signal(false);
  protected readonly checkProgress = signal({ done: 0, total: 0 });
  protected readonly checkError = signal<string | null>(null);
  protected readonly checked = signal(false);

  private resetChecks(): void {
    this.built.set(null);
    this.checkAnswers.set(new Map());
    this.checked.set(false);
    this.checkError.set(null);
  }

  protected readonly counts = computed(() => {
    const answers = [...this.checkAnswers().values()];
    return {
      ready: answers.filter((a) => a.outcome === 'ready').length,
      skipped: answers.filter((a) => a.outcome === 'skipped').length,
      error: answers.filter((a) => a.outcome === 'error').length,
      leftOut: this.built()?.leftOut.length ?? 0,
    };
  });

  /** Rows whose one-column name had no comma: the surname could not be told. */
  protected readonly noCommaCount = computed(() => this.built()?.noComma.length ?? 0);

  protected readonly problemFilter = signal<ProblemFilter>('held');
  protected readonly problemSearch = signal('');

  protected readonly problemRows = computed(() => {
    const filter = this.problemFilter();
    const term = this.problemSearch().trim().toLowerCase();
    const rows: { rowNumber: number; outcome: string; message: string }[] = [];
    for (const a of this.checkAnswers().values()) {
      if (a.outcome === 'ready') continue;
      if (filter !== 'held' && filter !== a.outcome) continue;
      rows.push({ rowNumber: a.rowNumber, outcome: a.outcome, message: a.message ?? '' });
    }
    if (filter === 'held' || filter === 'left-out') {
      for (const l of this.built()?.leftOut ?? []) {
        rows.push({ rowNumber: l.rowNumber, outcome: 'left-out', message: `Permit type "${l.value || '(blank)'}" is left out.` });
      }
    }
    return rows
      .filter((r) => !term || String(r.rowNumber).includes(term) || r.message.toLowerCase().includes(term))
      .sort((a, b) => a.rowNumber - b.rowNumber);
  });

  protected readonly shownProblems = computed(() => this.problemRows().slice(0, 300));

  protected async runCheck(): Promise<void> {
    const data = this.sheet();
    if (data === null || !this.canCheck() || this.checking()) return;
    this.step.set('check');
    const built = buildRows(data, {
      kind: this.kind(), mapping: this.mapping(), typeMap: this.typeMap(), dateOrder: this.dateOrder(),
    });
    this.built.set(built);
    this.checkAnswers.set(new Map());
    this.checked.set(false);
    this.checkError.set(null);
    const batches = chunk(built.rows, IMPORT_BATCH_SIZE);
    this.checkProgress.set({ done: 0, total: built.rows.length });
    this.checking.set(true);
    try {
      const answers = new Map<number, ImportRowAnswer>();
      for (const batch of batches) {
        const result = await this.withRetry(() => this.api.check(this.kind(), batch));
        if (result.kind !== 'done') {
          this.checkError.set(`The check stopped: ${result.message}`);
          return;
        }
        for (const answer of result.value) answers.set(answer.rowNumber, answer);
        this.checkAnswers.set(new Map(answers));
        this.checkProgress.update((p) => ({ ...p, done: Math.min(p.total, p.done + batch.length) }));
      }
      this.checked.set(true);
    } finally {
      this.checking.set(false);
    }
  }

  /** Up to three tries when the network or the server stumbles; a refusal is final at once. */
  private async withRetry<T>(call: () => Promise<RecordsWrite<T>>): Promise<RecordsWrite<T>> {
    let result = await call();
    for (let attempt = 1; attempt < 3 && result.kind === 'failed'; attempt++) {
      await sleep(1000 * attempt);
      result = await call();
    }
    return result;
  }

  // ── The import ─────────────────────────────────────────────────────────────

  protected readonly confirming = signal(false);
  protected readonly importing = signal(false);
  protected readonly importError = signal<string | null>(null);
  protected readonly importProgress = signal({ done: 0, total: 0 });
  private importId: string | null = null;
  protected readonly importRef = signal<string | null>(null);
  private nextBatch = 0;
  private readonly importAnswers = new Map<number, RowAnswer>();
  protected readonly summary = signal<ImportSummary | null>(null);

  protected readonly confirmMessage = computed(() => {
    const n = this.counts().ready;
    const held = this.counts().error + this.counts().skipped + this.counts().leftOut;
    return `${plural(n, 'record')} will be added as records before eBPCO; `
      + 'they will not appear in the working queue.'
      + (held > 0 ? ` ${plural(held, 'row is', 'rows are')} held back (problems, already on file, left out).` : '');
  });

  protected async startImport(): Promise<void> {
    this.confirming.set(false);
    const built = this.built();
    if (built === null || this.importing()) return;
    this.step.set('import');
    this.importing.set(true);
    this.importError.set(null);
    try {
      if (this.importId === null) {
        // Not retried on its own: a start whose answer was lost may still have
        // opened an import, and a second try would open another.
        const started = await this.api.start({
          kind: this.kind(),
          fileName: (this.fileName() ?? 'register').slice(0, 200),
          fileSha256: this.workbook?.sha256 ?? null,
          columns: this.columnsForRecord(),
          rowCount: built.rows.length,
        });
        if (started.kind !== 'done') {
          this.importError.set(`The import could not start: ${started.message}`);
          return;
        }
        this.importId = started.value.id;
        this.importRef.set(started.value.ref);
        this.nextBatch = 0;
        this.importAnswers.clear();
      }
      const batches = chunk(built.rows, IMPORT_BATCH_SIZE);
      this.importProgress.set({ done: Math.min(built.rows.length, this.nextBatch * IMPORT_BATCH_SIZE), total: built.rows.length });
      while (this.nextBatch < batches.length) {
        const batch = batches[this.nextBatch]!;
        const id = this.importId;
        const result = await this.withRetry(() => this.api.importRows(id, batch));
        if (result.kind !== 'done') {
          this.importError.set(
            `Batch ${this.nextBatch + 1} of ${batches.length} did not go through: ${result.message} `
            + 'Rows already imported stay imported; "Try again" sends this batch again.',
          );
          return;
        }
        for (const a of result.value) this.importAnswers.set(a.rowNumber, a);
        this.nextBatch++;
        this.importProgress.set({ done: Math.min(built.rows.length, this.nextBatch * IMPORT_BATCH_SIZE), total: built.rows.length });
      }
      const finished = await this.withRetry(() => this.api.finish(this.importId!));
      if (finished.kind !== 'done') {
        this.importError.set(`Every row was sent, but the import could not be closed: ${finished.message}`);
        return;
      }
      this.summary.set(finished.value);
      this.step.set('summary');
      this.changed.emit();
      this.toast.success(`${finished.value.ref}: ${plural(finished.value.counts.imported, 'record')} imported.`);
    } finally {
      this.importing.set(false);
    }
  }

  private columnsForRecord(): Record<string, unknown> {
    const data = this.sheet();
    const columns: Record<string, unknown> = columnsRecord(data?.headers ?? [], this.mapping());
    columns['(sheet)'] = this.sheetName();
    columns['(date order)'] = this.dateOrder();
    if (this.kind() === 'permits') {
      columns['(permit types)'] = Object.fromEntries(this.types().map((t) => [
        t.value || '(blank)', this.typeMap()[t.key] === LEAVE_OUT ? 'Left out' : this.typeMap()[t.key],
      ]));
    }
    return columns;
  }

  protected readonly summaryTypes = computed(() =>
    Object.entries(this.summary()?.counts.byType ?? {}).sort((a, b) => b[1] - a[1]));

  protected readonly summaryYears = computed(() => {
    const entries = Object.entries(this.summary()?.counts.byYear ?? {}).sort((a, b) => a[0].localeCompare(b[0]));
    const max = Math.max(1, ...entries.map(([, n]) => n));
    return entries.map(([year, count]) => ({ year, count, pct: Math.max(3, Math.round((count / max) * 100)) }));
  });

  protected readonly heldBackCount = computed(() => {
    const s = this.summary();
    return s === null ? 0 : s.counts.error + s.counts.skipped + (this.built()?.leftOut.length ?? 0);
  });

  protected downloadHeldBack(): void {
    const data = this.sheet();
    const built = this.built();
    if (data === null || built === null) return;
    const records = heldBackRecords(data, [...this.importAnswers.values()], built.leftOut);
    if (records.length === 0) {
      this.toast.info('No rows were held back.');
      return;
    }
    downloadCsv(`${this.importRef() ?? 'import'}-held-back`, records);
  }

  protected newImport(): void {
    this.importId = null;
    this.importRef.set(null);
    this.nextBatch = 0;
    this.importAnswers.clear();
    this.summary.set(null);
    this.importError.set(null);
    this.resetFromFile();
    this.step.set('upload');
  }

  // ── Steps, closing ─────────────────────────────────────────────────────────

  protected readonly busy = computed(() => this.reading() || this.checking() || this.importing());

  protected stepIndex(step: Step): number {
    return STEPS.findIndex((s) => s.key === step);
  }

  protected goTo(step: Step): void {
    if (this.busy()) return;
    // Once an import has begun its rows are on file; going back would only start a second one.
    if (this.importId !== null && step !== 'summary' && step !== 'import') return;
    this.step.set(step);
  }

  protected close(): void {
    // Escape while a question is open answers the question, not the window.
    if (this.importing() || this.confirming() || this.undoTarget() !== null) return;
    this.closed.emit();
  }

  protected selectTab(tab: Tab): void {
    if (this.busy()) return;
    this.tab.set(tab);
    if (tab === 'past') void this.loadPast();
  }

  // ── The template ───────────────────────────────────────────────────────────

  protected readonly templateNotes = computed(() => this.kind() === 'permits'
    ? [
      'One row per permit, clearance or certificate the Municipality has ISSUED. Papers still in progress are finished on paper, or filed anew in eBPCO.',
      'Required: Permit Type, Permit No., Date Issued, Surname, Given Name, Barangay. Leave other columns blank when the register does not say.',
      'Dates as YYYY-MM-DD (2019-03-15). Dates written 03/15/2019 can also be read; you choose month-first or day-first when importing.',
      `Barangay: one of ${this.barangayCountText()}, as spelled in eBPCO (any capitals).`,
      'Permit Type: eBPCO\'s name (Building Permit, Certificate of Occupancy, Zoning / Locational Clearance, …); the register\'s own labels (BP, CO, Bldg) are matched when importing.',
      'A name kept in one column ("DELA CRUZ, MARIA S.") can also be read: surname first, then a comma.',
    ]
    : [
      'One row per business the Municipality has registered.',
      'Required: Business Name, Registration No. (DTI/SEC/CDA), Date Registered, Owner Surname, Owner Given Name, Barangay.',
      'Dates as YYYY-MM-DD (2018-01-10). Dates written 01/10/2018 can also be read; you choose month-first or day-first when importing.',
      'Category: Retail, Food Service, Services, Manufacturing, Construction, Transport, Agriculture or Other (anything else is filed under Other).',
      'Status: Active or Inactive (blank is Active).',
      'An owner\'s name kept in one column ("DELA CRUZ, MARIA S.") can also be read: surname first, then a comma.',
    ]);

  private templateFileName(ext: string): string {
    return `${this.kind() === 'permits' ? 'permit-register' : 'business-registry'}-template.${ext}`;
  }

  protected downloadTemplateCsv(): void {
    const { headers, example } = templateFor(this.kind());
    downloadCsv(this.templateFileName('csv'), [Object.fromEntries(headers.map((h, i) => [h, example[i] ?? '']))]);
  }

  protected async downloadTemplateXlsx(): Promise<void> {
    try {
      await downloadTemplateXlsx(this.kind(), this.templateFileName('xlsx'), this.templateNotes());
    } catch {
      this.toast.error('The Excel template could not be made here. Download the CSV template instead.');
    }
  }

  // ── Past imports ───────────────────────────────────────────────────────────

  protected readonly past = signal<readonly ImportSummary[]>([]);
  protected readonly pastLoading = signal(false);
  protected readonly pastError = signal<string | null>(null);
  protected readonly undoTarget = signal<ImportSummary | null>(null);
  protected readonly pastWorking = signal<string | null>(null);

  protected async loadPast(): Promise<void> {
    this.pastLoading.set(true);
    this.pastError.set(null);
    const result = await this.api.list(this.kind());
    this.pastLoading.set(false);
    if (result.kind === 'ok') this.past.set(result.value);
    else {
      this.past.set([]);
      this.pastError.set(result.kind === 'failed' ? `Past imports could not be loaded: ${result.message}` : 'This server keeps no imports yet.');
    }
  }

  protected statusOf(i: ImportSummary): string {
    if (i.undoneAt) return `Undone · ${i.undoReason ?? ''}`.trim();
    if (!i.finishedAt) return 'Not finished';
    return 'Finished';
  }

  protected async confirmUndo(reason: string): Promise<void> {
    const target = this.undoTarget();
    this.undoTarget.set(null);
    if (target === null) return;
    this.pastWorking.set(target.id);
    const result = await this.api.undo(target.id, reason);
    this.pastWorking.set(null);
    if (result.kind === 'done') {
      this.toast.success(`${target.ref} was undone. Its records are no longer on file.`);
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
    await this.loadPast();
  }

  /** Closes an import left open (the window closed mid-way): its counts become final. */
  protected async finishPast(target: ImportSummary): Promise<void> {
    this.pastWorking.set(target.id);
    const result = await this.api.finish(target.id);
    this.pastWorking.set(null);
    if (result.kind === 'done') {
      this.toast.success(`${target.ref} is finished.`);
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
    await this.loadPast();
  }

  protected async downloadPastHeldBack(target: ImportSummary): Promise<void> {
    this.pastWorking.set(target.id);
    const result = await this.api.detail(target.id);
    this.pastWorking.set(null);
    if (result.kind !== 'ok') {
      this.toast.error(result.kind === 'failed' ? result.message : 'That import could not be read.');
      return;
    }
    const records = heldBackFromServer(this.kind(), result.value.heldBack);
    if (records.length === 0) {
      this.toast.info(`${target.ref} held back no rows.`);
      return;
    }
    downloadCsv(`${target.ref}-held-back`, records);
  }

  /** "Oct 23, 2026 · 9:05 AM", the house date-and-time shape. */
  protected readonly formatWhen = formatWhen;
  protected readonly plural = plural;
  protected readonly formatCount = formatCount;

  protected percent(p: { done: number; total: number }): number {
    return p.total === 0 ? 0 : Math.round((p.done / p.total) * 100);
  }
}
