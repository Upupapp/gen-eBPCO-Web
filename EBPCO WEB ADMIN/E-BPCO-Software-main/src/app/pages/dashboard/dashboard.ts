import { PRIVATE_INDIVIDUAL, applicantLabel } from '../../core/domain/applicant-label';
import { ListDatePipe } from '../../shared/utils/list-date.pipe';
import { formatDate, manilaDay, manilaToday } from '../../core/format/date';
import { formatCount } from '../../core/format/money';
import { plural, pluralWord } from '../../core/format/plural';
import { StatusColour, statusColour, statusLabel, statusTone } from '../../core/status/status-map';

/**
 * The chart marks for the status map's five colours (_tokens.scss $chart-*,
 * validated for colour-blind separation): a donut slice is a mark, not a
 * chip, so it takes the vivid chart tone of the same colour name.
 */
const CHART_HEX: Record<StatusColour, string> = {
  grey: '#9297a3',
  blue: '#2563eb',
  amber: '#f59e0b',
  green: '#16a34a',
  red: '#dc2626',
};

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
import { Component, computed, effect, signal, inject, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Topbar } from '../../shared/topbar/topbar';
import { QueueLoadNotice } from '../../shared/queue-load-notice/queue-load-notice';
import { KpiCard, KpiIllustration, KpiTone, KpiTrend } from '../../shared/kpi-card/kpi-card';
import { Icon } from '../../shared/icon/icon';
import { DonutChart, DonutSegment } from '../../shared/donut-chart/donut-chart';
import { StackedBarChart } from '../../shared/stacked-bar-chart/stacked-bar-chart';
import { BarList, BarListRow } from '../../shared/bar-list/bar-list';
import { AreaChart, AreaSeriesInput } from '../../shared/area-chart/area-chart';
import { Avatar } from '../../shared/avatar/avatar';
import { Pagination } from '../../shared/pagination/pagination';
import { buildPermitQueueRows } from '../../shared/permit-queue/permit-queue';
import { BusinessStagesBoard } from '../../shared/business-stages-board/business-stages-board';
import { FilterPanel } from '../../shared/filter-panel/filter-panel';
import { downloadCsv } from '../../shared/utils/export-csv';
import { ToastService } from '../../shared/toast/toast.service';
import { ApplicationStore } from '../../core/domain/application-store';
import { ApplicationRecord } from '../../core/domain/application.model';
import {
  EVALUATION_STAGE_ORDER,
  EVALUATION_STAGE_TITLES,
  EvaluationResult,
  EvaluationStage,
  ApplicationLifecycleStatus,
  coarseStatus,
} from '../../core/domain/status.model';
import { StaffEvaluationsApi, EvaluationQueueRow } from '../../core/api/staff-evaluations.api';
import { StaffCitizensApi } from '../../core/api/staff-citizens.api';
import { SessionService } from '../../core/session/session.service';
import { ACTION_PERMISSIONS, managesStaff } from '../../core/session/permissions';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { onTick } from '../../core/session/live-refresh';
import { RecordsSummaryCard } from '../../shared/records/records-summary-card';
import { RecordsSummaryStore } from '../../core/domain/records-summary-store';

interface StatCardData {
  icon: string;
  tone: KpiTone;
  illustration: KpiIllustration;
  label: string;
  value: string;
  trend: KpiTrend | null;
  footnote?: string;
}

// A real month-over-month *count* change — the last 30 days vs. the 30
// days before that. This dataset skews heavily recent (most seeded
// applications land within the last couple of weeks), so the "previous"
// bucket is often small; a *percentage* change against a small
// denominator produces mathematically real but wildly misleading swings
// (a 2-record baseline turns a modest gain into "+900%"). An absolute
// count delta doesn't have that failure mode — it stays meaningful (and
// never divides by zero) even when the previous period is nearly empty,
// including genuinely 0. Only a true zero change is omitted, since
// "+0"/"-0" has no real direction to report. `risingIsGood` maps an
// increase to positive/negative sentiment per metric — e.g. more Approved
// is good, a growing Pending backlog is not — independent of the arrow
// direction itself.
function monthlyTrend(
  counts: { recent: number; previous: number },
  risingIsGood: boolean,
): KpiTrend | null {
  const delta = counts.recent - counts.previous;
  if (delta === 0) return null;
  const direction: 'up' | 'down' = delta > 0 ? 'up' : 'down';
  const sentiment: 'positive' | 'negative' =
    (direction === 'up') === risingIsGood ? 'positive' : 'negative';
  const sign = direction === 'up' ? '+' : '−';
  return {
    label: `${sign}${Math.abs(delta)}`,
    direction,
    sentiment,
    comparison: 'vs last month',
  };
}

interface OverdueItem {
  severity: 'Low' | 'Medium' | 'High';
  color: string;
  text: string;
  agoLabel: string;
  applicationId: string;
  /** Canonical relationship — see ApplicationStore.getApplicationContext. Never derived from the applicant's name; one applicant can own multiple businesses. */
  businessId: string;
  businessName: string;
}

interface EvaluationStageRow {
  stage: EvaluationStage;
  label: string;
  count: number;
  pct: number;
}

// Maps to the Evaluations page's own short-form stage key (EvalTypeKey in
// evaluations-data.ts) so a stage row's "?stage=" query param lands on
// the matching card there.
const STAGE_TO_EVAL_KEY: Record<EvaluationStage, string> = {
  Initial: 'initial',
  Zoning: 'zoning',
  'Fire Safety': 'fire',
  OBO: 'obo',
  'Final Approval': 'final',
};

// Each stage by the name the Evaluations page gives its card ("OBO
// Evaluation", "Final Evaluation"): this panel said "OBO Review" and "Final
// Approval" for the same stages (recording, 4 Nov 2026).
const STAGE_DISPLAY_LABEL = EVALUATION_STAGE_TITLES;

@Component({
  selector: 'app-dashboard',
  imports: [ListDatePipe, 
    Topbar,
    QueueLoadNotice,
    KpiCard,
    Icon,
    DonutChart,
    StackedBarChart,
    BarList,
    AreaChart,
    Avatar,
    Pagination,
    BusinessStagesBoard,
    FilterPanel,
    FormsModule,
    RecordsSummaryCard,
  ],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard {
  /** "Applying as": the business, or "Private individual" (design review, 4 Nov 2026). */
  protected readonly applicantLabel = applicantLabel;
  /** House shapes (standards round 6 Dec 2026): "1,234", "3 applications", the status map's label and chip colour. */
  protected readonly formatCount = formatCount;
  protected readonly plural = plural;
  protected readonly statusLabel = statusLabel;
  protected readonly statusTone = statusTone;
  private readonly store = inject(ApplicationStore);
  /**
   * Permits imported from the Municipality's registers (migration 069). Owner,
   * 4 Nov 2026: they reflect in this page's figures, so they are added to every
   * count of permits (total, approved, status, type, business, the monthly
   * overview by issue month). Not to the work queues (each one is finished) or
   * to processing times (they have no processing history in eBPCO).
   */
  private readonly imported = inject(RecordsSummaryStore);
  private readonly toast = inject(ToastService);
  private readonly evaluationsApi = inject(StaffEvaluationsApi);

  /**
   * The real evaluation queue, fetched independently of `ApplicationStore`
   * — `store.evaluations()` (the "Evaluation Stage Breakdown" panel's old
   * source, below) is seed-only and permanently `[]` once real application
   * data loads (`replaceApplications()` wipes it and nothing ever
   * repopulates it), so on a real deployment that panel silently showed
   * every stage at 0/0% with no indication anything was wrong.
   */
  private readonly realEvaluationRows = signal<readonly EvaluationQueueRow[]>([]);

  private readonly session = inject(SessionService);
  private readonly citizensApi = inject(StaffCitizensApi);

  /**
   * Citizen accounts waiting for an officer to verify them (migration 067) —
   * filing waits on it, so an officer who decides it sees the count here
   * without opening Citizens. Only for an officer who can verify
   * (`staff:administer`); 0 hides the notice, and so does a server that does
   * not report it.
   */
  protected readonly canVerifyCitizens = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.verify'](r);
  });
  protected readonly citizensWaiting = signal(0);

  private readonly lgu = inject(LguSettings);
  /**
   * The API answered and no LGU is set up (docs/LGU-SETTINGS.md "Before an LGU
   * is set up"): addresses cannot be checked, so sign-ups and intake are
   * refused. Not while the settings are still loading or could not be read.
   */
  private readonly notSetUp = computed(() => this.lgu.status() === 'ready' && !this.lgu.configured());
  /** Whether this officer can set the LGU up (staff:administer, the Settings page's own scope). */
  private readonly maySetUp = computed(() => managesStaff(this.session.authority()));
  /** Everyone else is told plainly, instead of meeting refusals. */
  protected readonly showNotSetUp = computed(() => this.notSetUp() && !this.maySetUp());
  /** An administrator is taken to Settings, once, with the reason. */
  private readonly sendToSetUp = effect(() => {
    if (!this.notSetUp() || !this.maySetUp()) return;
    untracked(() => void this.router.navigate(['/settings'], { queryParams: { setup: '1' } }));
  });

  constructor(private readonly router: Router) {
    void this.loadEvaluationRows();
    void this.loadCitizensWaiting();
    void this.imported.refresh();
  }

  /** The stage figures follow the same pulse as the rest of the page (LiveRefresh), and so do the imported counts. */
  private readonly followPulse = onTick(() => {
    void this.loadEvaluationRows();
    void this.loadCitizensWaiting();
    void this.imported.refresh();
  });

  private async loadEvaluationRows(): Promise<void> {
    const result = await this.evaluationsApi.queue();
    if (result.kind === 'ok') {
      this.realEvaluationRows.set(result.rows);
      this.evaluationRowsLoaded.set(true);
    }
  }

  /** The evaluation queue answered at least once: it carries each application's real review state. */
  private readonly evaluationRowsLoaded = signal(false);

  private async loadCitizensWaiting(): Promise<void> {
    if (!this.canVerifyCitizens()) return;
    const result = await this.citizensApi.metrics();
    if (result.kind === 'ok') this.citizensWaiting.set(result.metrics.pendingVerification ?? 0);
  }

  /** Citizens, filtered to the accounts waiting for verification (`?verification=`, see `Citizens.verification`). */
  protected openWaitingCitizens(): void {
    this.router.navigate(['/citizens'], { queryParams: { verification: 'pending' } });
  }

  // Every KPI here is derived from the same ApplicationStore every other
  // page reads — no independently hand-picked totals, so this always
  // agrees with what Applications/Evaluations/Payments/Permit Release
  // actually show. Trimmed to the 5 most load-bearing figures — the
  // pipeline from intake to release: total, active review, payments
  // blocking progress, approved, and ready to hand over. "Revision
  // Required" (an exception state) and registered businesses/staff-user
  // counts (secondary administrative figures) are deliberately left off
  // this primary row rather than crowding it to 6-7 cards.
  private readonly importedApproved = computed(() =>
    this.imported.byStatus()
      .filter((r) => coarseStatus(r.status as ApplicationLifecycleStatus) === 'Approved')
      .reduce((sum, r) => sum + r.count, 0),
  );

  /** "All time" (or the tile's own note), saying how many came from before eBPCO when any did. */
  private withImported(note: string, count: number): string {
    return count > 0 ? `${note} · ${formatCount(count)} from before eBPCO` : note;
  }

  protected readonly statCards = computed<StatCardData[]>(() => [
    {
      icon: 'logs',
      tone: 'info',
      illustration: 'applications',
      label: 'Total applications',
      value: formatCount(this.store.totalApplications() + this.imported.permits()),
      trend: monthlyTrend(this.store.totalApplicationsMonthly(), true),
      footnote: this.withImported('All time', this.imported.permits()),
    },
    {
      icon: 'clock',
      tone: 'warning',
      illustration: 'evaluations',
      // Not "Under Review": that word is the board's column and the Applications tile, which count every open
      // application (payment and approval too), so the two read 17 and 16 side by side (live check, 4 Nov 2026).
      label: 'In evaluation',
      value: formatCount(this.store.pendingUnderReview()),
      trend: monthlyTrend(this.store.pendingUnderReviewMonthly(), false),
      footnote: 'In Under Evaluation, before fee',
    },
    {
      icon: 'wallet',
      tone: 'violet',
      illustration: 'payments',
      label: 'Payments awaiting verification',
      value: formatCount(this.store.paymentsAwaitingVerification()),
      trend: monthlyTrend(this.store.paymentsAwaitingVerificationMonthly(), false),
      footnote: 'Submitted, not yet verified',
    },
    {
      icon: 'check-circle',
      tone: 'success',
      illustration: 'success',
      label: 'Approved',
      value: formatCount(this.store.approvedTotal() + this.importedApproved()),
      trend: monthlyTrend(this.store.approvedMonthly(), true),
      footnote: this.withImported('Approved through Completed', this.importedApproved()),
    },
    {
      icon: 'file-check',
      tone: 'success',
      illustration: 'permit',
      label: 'Ready for Release',
      value: formatCount(this.store.readyForRelease()),
      trend: monthlyTrend(this.store.readyForReleaseMonthly(), true),
      // Signed and at the desk; a permit just generated is "Awaiting Preparation" in the Release queue, not counted here.
      footnote: 'Signed and waiting at the release desk',
    },
  ]);

  // One stacked bar per permit type — bar length is that permit's total
  // queue volume, and the fill is its own Pending/Approved/Rejected split.
  // Real counts from the same store every other page reads (see
  // permit-queue.ts), not a decorative formula.
  protected readonly permitQueueRows = computed(() =>
    buildPermitQueueRows(this.store.applications(), this.imported.byType()),
  );

  // Colors are the validated 4-slot categorical palette (dataviz skill
  // validate_palette.js: CVD separation + lightness band + chroma floor all
  // PASS) — info blue, success green, warning amber, and a 4th violet slot
  // for "Return" so it doesn't collide with the Pending/warning meaning.
  // Values used to be hardcoded (30/20/20/30, always summing to a tidy
  // 100 regardless of how many real applications existed) — now a real
  // partition of every non-terminal application's lifecycleStatus:
  // 'Under Evaluation' -> For Evaluation, the coarse "Approved" bucket
  // (Approved/Permit Generated/Ready for Release/Out for Delivery/Released/Completed) ->
  // Approved, 'Revision Required' -> Return, everything else still in
  // the pipeline (Draft/Submitted/Received/Document Verification/
  // Assessed/payment sub-statuses/For Approval) -> Pending. Rejected/
  // Cancelled/Expired are terminal exits, not an active processing
  // status, so they're excluded from this breakdown entirely (same as
  // the widget's own 4 labels, which never included a Rejected slice).
  protected readonly statusSegments = computed<DonutSegment[]>(() => {
    const apps = this.store.applications();
    let forEvaluation = 0;
    let approved = 0;
    let returned = 0;
    let pending = 0;
    for (const app of apps) {
      if (app.lifecycleStatus === 'Under Evaluation') forEvaluation++;
      else if (coarseStatus(app.lifecycleStatus) === 'Approved') approved++;
      else if (app.lifecycleStatus === 'Revision Required') returned++;
      else if (
        app.lifecycleStatus !== 'Rejected' &&
        app.lifecycleStatus !== 'Cancelled' &&
        app.lifecycleStatus !== 'Expired'
      ) {
        pending++;
      }
    }
    approved += this.importedApproved();
    // Colours from the one status map (ED-33, standards round 6 Dec 2026):
    // Revision Required is amber here as on every chip (it was violet), so
    // the mixed "Pending" slice — many statuses, none of them one colour —
    // is grey. Labels in sentence case; status names keep their own (ED-35:
    // "Revision Required", never "Return").
    return [
      { label: 'In evaluation', value: forEvaluation, color: CHART_HEX[statusColour('application', 'Under Evaluation')] },
      { label: 'Approved', value: approved, color: CHART_HEX[statusColour('application', 'Approved')] },
      { label: statusLabel('application', 'Revision Required'), value: returned, color: CHART_HEX[statusColour('application', 'Revision Required')] },
      { label: 'Pending', value: pending, color: CHART_HEX.grey },
    ];
  });

  protected readonly statusTotal = computed(() =>
    this.statusSegments().reduce((sum, s) => sum + s.value, 0),
  );

  protected statusPercent(seg: DonutSegment): number {
    const total = this.statusTotal();
    return total === 0 ? 0 : Math.round((seg.value / total) * 100);
  }

  // "Application Overview" card's legend — used to be hardcoded ("New
  // Application: 50", "Approved Application: 500") regardless of how many
  // real applications existed. "New" reads the single, unambiguous
  // just-filed status; "Approved" reuses the same coarse-Approved bucket
  // (Approved/Permit Generated/Ready for Release/Out for Delivery/Released/Completed)
  // already used for the status donut above, for one consistent
  // definition of "approved" across this page.
  protected readonly newApplicationCount = computed(
    () => this.store.applications().filter((a) => a.lifecycleStatus === 'Submitted').length,
  );
  protected readonly approvedApplicationCount = computed(
    () => this.store.applications().filter((a) => coarseStatus(a.lifecycleStatus) === 'Approved').length
      + this.importedApproved(),
  );

  /**
   * The "Application Overview" chart's real 12-month trend — this used to
   * render with no `[series]`/`[xLabels]` bound at all, so `<app-area-chart>`
   * silently fell back to its own hardcoded demo defaults (a "New
   * Applications" line climbing to 74, an "Approved Applications" line
   * climbing to 352) sitting directly under the real, honest legend counts
   * above (`newApplicationCount`/`approvedApplicationCount`), with no
   * disclosure that the chart itself was fake. "New" buckets by real
   * submission month; "Approved" is, for each month's filed cohort, how
   * many have SINCE reached the same coarse-Approved bucket the legend
   * above uses — not "approved that month" (this app has no per-month
   * approval-event history to bucket by), but a real, honestly-defined
   * number, not an invented one.
   */
  protected readonly overviewChart = computed<{ series: AreaSeriesInput[]; xLabels: string[] }>(() => {
    const apps = this.store.applications();
    // Manila months (ED-23): an application filed at 1 AM on the 1st
    // belongs to that month, whatever time zone the browser is set to.
    const [thisYear, thisMonth] = manilaToday().split('-').map(Number);
    const months = Array.from({ length: 12 }, (_, i) => {
      const index = thisYear * 12 + (thisMonth - 1) - (11 - i);
      const year = Math.floor(index / 12);
      const month = index % 12;
      return { year, month, label: MONTH_SHORT[month] };
    });
    const monthKey = (year: number, month: number) => `${year}-${String(month + 1).padStart(2, '0')}`;
    const inMonth = (a: ApplicationRecord, year: number, month: number) =>
      !Number.isNaN(a.dateValue.getTime()) && manilaDay(a.dateValue).slice(0, 7) === monthKey(year, month);
    const importedByMonth = this.imported.byMonth();
    return {
      series: [
        {
          name: 'New applications',
          color: '#2563eb',
          values: months.map(({ year, month }) => apps.filter((a) => inMonth(a, year, month)).length),
        },
        {
          name: 'Approved applications',
          color: '#f59e0b',
          // Plus permits imported from before eBPCO, by the month they were issued.
          values: months.map(({ year, month }) =>
            apps.filter((a) => inMonth(a, year, month) && coarseStatus(a.lifecycleStatus) === 'Approved').length
              + (importedByMonth.get(monthKey(year, month)) ?? 0),
          ),
        },
      ],
      xLabels: months.map((m) => m.label),
    };
  });

  // Top businesses by application volume — real counts from the store,
  // not a hand-picked list.
  protected readonly businessRows = computed<BarListRow[]>(() => {
    const counts = new Map<string, number>();
    for (const app of this.store.applications()) {
      // An application with no business is a private individual's ("—"
      // drew an avatar of a dash).
      const name = applicantLabel(app);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    // Permits imported from before eBPCO: by their business, and the rest as private individuals.
    let importedWithBusiness = 0;
    for (const row of this.imported.byBusiness()) {
      counts.set(row.business, (counts.get(row.business) ?? 0) + row.count);
      importedWithBusiness += row.count;
    }
    const importedIndividual = this.imported.permits() - importedWithBusiness;
    if (importedIndividual > 0) counts.set(PRIVATE_INDIVIDUAL, (counts.get(PRIVATE_INDIVIDUAL) ?? 0) + importedIndividual);
    return Array.from(counts.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  });

  protected readonly businessPage = signal(1);
  protected readonly businessPageSize = 5;

  protected readonly pagedBusinessRows = computed(() => {
    const start = (this.businessPage() - 1) * this.businessPageSize;
    return this.businessRows().slice(start, start + this.businessPageSize);
  });

  // ---- Merged from the former Tenant Dashboard (the two widgets that
  // weren't already duplicated elsewhere on this page): pending
  // applications grouped by evaluation stage, and overdue reviews linking
  // straight into the application workspace. ----------------------------

  // Every evaluation record across every application, not just the ones
  // still literally "Pending" at their stage — the previous version only
  // counted the Pending subset, which left Fire Safety/OBO/Final Approval
  // reading as empty since few applications sit mid-evaluation at those
  // later stages at any given moment. This shows real per-stage volume,
  // with a result filter so "only what's still pending" is still one
  // click away rather than the only view available.
  protected readonly stageResultFilter = signal<'All' | EvaluationResult>('All');
  protected readonly stageResultOptions: ('All' | EvaluationResult)[] = [
    'All',
    'Pending',
    'Passed',
    'Revision Required',
    'Rejected',
  ];

  // Five fixed rows (always all 5 stages, never conditionally hidden), each
  // carrying its own count and share of the currently-filtered total —
  // percentages recompute with the filter, never a separately hardcoded
  // figure. A bespoke row here rather than reusing the generic
  // HBarChart, which has no concept of per-row count/percentage labels or
  // per-row navigation and is scoped to this dashboard panel only (see
  // EvaluationStageRow below) so the shared component stays untouched.
  /**
   * One record per stage a real application has actually reached: every
   * decision already recorded (Passed/Revision Required/Rejected), plus —
   * for an application still mid-evaluation — exactly one `'Pending'`
   * record for its real current stage (`row.nextStage`). Deliberately NOT
   * one record per stage per application regardless of progress: an
   * application still sitting at Initial has not "reached" Zoning/Fire
   * Safety/OBO/Final Approval yet, and counting those as pending too would
   * inflate this panel with stages nobody is actually waiting on.
   */
  private readonly stageResultRecords = computed<{ stage: EvaluationStage; result: 'Pending' | EvaluationResult }[]>(() => {
    if (this.store.isSeedData()) {
      return this.store.evaluations().map((r) => ({ stage: r.stage, result: r.result }));
    }
    const records: { stage: EvaluationStage; result: 'Pending' | EvaluationResult }[] = [];
    for (const row of this.realEvaluationRows()) {
      for (const decision of row.evaluations) {
        if (decision.result === 'Passed' || decision.result === 'Revision Required' || decision.result === 'Rejected') {
          records.push({ stage: decision.stage, result: decision.result });
        }
      }
      if (row.nextStage !== null) {
        records.push({ stage: row.nextStage, result: 'Pending' });
      }
    }
    return records;
  });

  protected readonly stageRows = computed<EvaluationStageRow[]>(() => {
    const filter = this.stageResultFilter();
    const records = this.stageResultRecords().filter((r) => filter === 'All' || r.result === filter);
    const total = records.length;
    return EVALUATION_STAGE_ORDER.map((stage) => {
      const count = records.filter((r) => r.stage === stage).length;
      return {
        stage,
        label: STAGE_DISPLAY_LABEL[stage],
        count,
        pct: total > 0 ? Math.round((count / total) * 100) : 0,
      };
    });
  });

  protected readonly stageTotal = computed(() =>
    this.stageRows().reduce((sum, r) => sum + r.count, 0),
  );

  // Independent of the active filter — "how many need attention" should
  // stay a stable orientation signal rather than disappearing when the
  // filter happens to be narrowed to something else (e.g. "Passed").
  protected readonly stageAttentionCount = computed(
    () =>
      this.stageResultRecords()
        .filter((r) => r.result === 'Revision Required' || r.result === 'Rejected').length,
  );

  protected readonly stageSummaryLabel = computed(() => {
    // The noun agrees with the count beside it ("1 evaluation passed", never "1 evaluations").
    const n = this.stageTotal();
    switch (this.stageResultFilter()) {
      case 'Pending':
        return `${pluralWord(n, 'application')} pending evaluation`;
      case 'Passed':
        return `${pluralWord(n, 'evaluation')} passed`;
      case 'Revision Required':
        return n === 1 ? 'evaluation needs revision' : 'evaluations need revision';
      case 'Rejected':
        return `${pluralWord(n, 'evaluation')} rejected`;
      default:
        // NOT "applications" — the unfiltered total is every Passed/
        // Revision-Required/Rejected/Pending DECISION across every stage
        // (see stageResultRecords's own comment on why), so one already-
        // fully-evaluated application contributes up to 5 records here.
        // "15 applications currently in evaluation" read as a real
        // operational backlog on a deployment where every application had
        // already finished evaluation days ago — the true "how many are
        // stuck right now" question is what the Pending filter answers.
        return `evaluation ${pluralWord(n, 'decision')} recorded across all stages`;
    }
  });

  protected openStage(stage: EvaluationStage): void {
    this.router.navigate(['/evaluations'], { queryParams: { stage: STAGE_TO_EVAL_KEY[stage] } });
  }

  /**
   * Whether "overdue" is a question this data can answer at all.
   *
   * The queue endpoint sends no review state (`staff-applications.api.ts`
   * sets `evaluationStage` / `evaluationResult` to null for every server row),
   * but the evaluation queue does: each application's next stage and the
   * decisions so far, with their times. So the answer is known once that has
   * loaded, or with no applications at all (nothing can be overdue), or from
   * the demo data's own review state. When it is not known, the panel is not
   * shown: it said "Overdue work unknown" (recording, 4 Nov 2026).
   */
  protected readonly overdueKnown = computed(() => {
    if (this.evaluationRowsLoaded()) return true;
    const rows = this.store.applications();
    return rows.length === 0 || rows.some((a) => a.evaluationResult !== null);
  });

  // "Overdue" = still actively awaiting review for more than 5 days — a
  // real, derived condition rather than a hardcoded list of 3 names, so it
  // can never reference an application that doesn't exist.
  //
  // The 5- and 10-day thresholds are this component's own invention: no
  // service standard is recorded anywhere in the portal or sent by the API,
  // and these are CALENDAR days, so a weekend alone can age an application
  // into "Overdue". Kept because a visible ageing signal is better than none
  // and the arithmetic is at least real, but it is a local heuristic being
  // displayed as a finding, and it is filed as an LGU input.
  protected readonly overdueItems = computed<OverdueItem[]>(() => {
    const waiting = this.evaluationRowsLoaded() && !this.store.isSeedData()
      ? this.realWaitingReviews()
      : this.store
        .applications()
        .filter((a) => a.evaluationResult === 'Pending' && a.evaluationStage !== null)
        .map((a) => ({
          applicationId: a.id,
          applicant: a.applicant,
          businessId: a.businessId,
          businessName: a.businessName,
          stage: a.evaluationStage as EvaluationStage,
          since: a.dateValue.getTime(),
          // "Nov 4, 2026" (a real row's dateSubmitted is the bare day).
          submittedLabel: formatDate(a.dateSubmitted),
        }));
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    return waiting
      .filter((w) => now - w.since > 5 * dayMs)
      .sort((a, b) => a.since - b.since)
      .slice(0, 5)
      .map((w) => {
        const ageMs = now - w.since;
        const days = Math.floor(ageMs / dayMs);
        const severity: OverdueItem['severity'] =
          ageMs > 10 * dayMs ? 'High' : ageMs > 7.5 * dayMs ? 'Medium' : 'Low';
        const color =
          severity === 'High' ? '#ef4444' : severity === 'Medium' ? '#f59e0b' : '#f5c518';
        return {
          severity,
          color,
          text: `${w.applicant}'s application is waiting at ${STAGE_DISPLAY_LABEL[w.stage]} for ${plural(days, 'day')}`,
          agoLabel: w.submittedLabel,
          applicationId: w.applicationId,
          businessId: w.businessId,
          businessName: w.businessName,
        };
      });
  });

  /**
   * From the evaluation queue: each application waiting on a stage's decision
   * at the office (not one sent back to the applicant), since its last
   * decision, or since it was submitted when no stage has decided yet.
   */
  private realWaitingReviews(): {
    applicationId: string; applicant: string; businessId: string; businessName: string;
    stage: EvaluationStage; since: number; submittedLabel: string;
  }[] {
    const waitingAtOffice = new Set(['Submitted', 'Received', 'Document Verification', 'Under Evaluation', 'Under Review']);
    return this.realEvaluationRows().flatMap((row) => {
      if (row.nextStage === null || !waitingAtOffice.has(row.lifecycleStatus)) return [];
      const decided = row.evaluations
        .map((d) => (d.evaluatedAt ? Date.parse(d.evaluatedAt) : NaN))
        .filter((t) => !Number.isNaN(t));
      const submitted = row.submittedAt ? Date.parse(row.submittedAt) : NaN;
      const since = decided.length > 0 ? Math.max(...decided) : submitted;
      if (Number.isNaN(since)) return [];
      return [{
        applicationId: row.applicationId,
        applicant: row.applicantName,
        businessId: row.businessId ?? '',
        businessName: row.businessName ?? '',
        stage: row.nextStage,
        since,
        submittedLabel: Number.isNaN(submitted)
          ? 'on an unrecorded date'
          : formatDate(new Date(submitted)),
      }];
    });
  }

  protected reviewOverdue(item: OverdueItem): void {
    this.openDetail({ id: item.applicationId } as ApplicationRecord);
  }

  // "Recent Applications" is a live slice of the shared ApplicationStore
  // (the same pool every other page reads) instead of an independently
  // hardcoded array — a status change made anywhere else is reflected
  // here too.
  private static readonly RECENT_COUNT = 7;
  protected readonly recentApplications = computed(() =>
    this.store.applications().slice(0, Dashboard.RECENT_COUNT),
  );

  protected readonly view = signal<'list'>('list');

  openDetail(row: ApplicationRecord): void {
    this.router.navigateByUrl(`/applications/${row.id}`);
  }

  // ---- Filters ------------------------------------------------------

  protected readonly statusFilter = signal<'All' | 'Approved' | 'Under Review' | 'Rejected'>('All');
  protected readonly statusOptions: ('All' | 'Approved' | 'Under Review' | 'Rejected')[] = [
    'All',
    'Approved',
    'Under Review',
    'Rejected',
  ];

  protected readonly searchTerm = signal('');

  protected readonly filteredApplications = computed(() => {
    const status = this.statusFilter();
    const term = this.searchTerm().trim().toLowerCase();
    return this.recentApplications().filter((row) => {
      if (status !== 'All' && row.status !== status) return false;
      if (!term) return true;
      return (
        row.id.toLowerCase().includes(term) ||
        (row.referenceNumber?.toLowerCase().includes(term) ?? false) ||
        row.applicant.toLowerCase().includes(term) ||
        row.businessName.toLowerCase().includes(term) ||
        row.location.toLowerCase().includes(term) ||
        (row.type?.toLowerCase().includes(term) ?? false)
      );
    });
  });

  protected readonly activeFilterCount = computed(() => (this.statusFilter() === 'All' ? 0 : 1));

  // A status filter with no typed term is not a "search" — reusing that
  // wording for a Rejected-only filter with zero matches told an officer
  // to reconsider a query they never typed.
  protected readonly recentApplicationsEmptyMessage = computed(() =>
    this.searchTerm().trim() ? 'No applications match your search.' : 'No applications match this filter.',
  );

  protected clearFilters(): void {
    this.statusFilter.set('All');
  }

  // ---- Export / navigation ---------------------------------------------
  // Dashboard summarizes and links to full modules rather than
  // duplicating their management interfaces — creating, editing,
  // selecting, and deleting applications all live on the Applications
  // page now, not here.

  protected exportVisible(): void {
    const rows = this.filteredApplications();
    // `downloadCsv` writes nothing for an empty set, so "Exported 0 rows."
    // announced a file that was never created.
    if (rows.length === 0) {
      this.toast.info('Nothing to export — no applications match the current view.');
      return;
    }
    downloadCsv(
      'recent-applications',
      // The application no., never the internal id (EV-12); the applicant in
      // sorted form (API change 5); sentence-case headers.
      rows.map((row) => ({
        'Application no.': row.referenceNumber || row.id,
        Applicant: row.applicantNameSort ?? row.applicant,
        'Applying as': applicantLabel(row),
        Location: row.location,
        Type: row.type,
        'Date submitted': row.dateSubmitted,
        Officer: row.officer,
        Status: statusLabel('application', row.lifecycleStatus || row.status),
      })),
    );
    this.toast.success(`Exported ${plural(rows.length, 'row')}.`);
  }

  protected exportQueueReport(): void {
    const rows = this.permitQueueRows();
    if (rows.length === 0) {
      this.toast.info('Nothing to export — the permit queue is empty.');
      return;
    }
    downloadCsv(
      'permit-queue-report',
      rows.map((row) => ({
        'Permit type': row.label,
        Total: row.total,
        ...Object.fromEntries(row.segments.map((s) => [s.label, s.value])),
      })),
    );
    this.toast.success(`Exported ${plural(rows.length, 'row')}.`);
  }

  protected goToAllApplications(): void {
    this.router.navigateByUrl('/applications');
  }

  protected goToEvaluations(): void {
    this.router.navigateByUrl('/evaluations');
  }
}
