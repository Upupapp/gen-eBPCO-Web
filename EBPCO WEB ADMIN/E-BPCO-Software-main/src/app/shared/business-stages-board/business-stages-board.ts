import { applicantLabel } from '../../core/domain/applicant-label';
import { Component, computed, inject, signal, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { Icon } from '../icon/icon';
import { Pagination } from '../pagination/pagination';
import { ApplicationStore } from '../../core/domain/application-store';
import { ApplicationRecord, AppStatus, barangayOf } from '../../core/domain/application.model';
import {
  ApplicationLifecycleStatus,
  EvaluationStage,
  EVALUATION_STAGE_ORDER,
  EVALUATION_STAGE_TITLES,
  canTransition,
} from '../../core/domain/status.model';
import { ToastService } from '../toast/toast.service';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { QueueLoader } from '../../core/domain/queue-loader';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { formatMonthDay, manilaDayOf, manilaToday } from '../../core/format/date';
import { formatCount } from '../../core/format/money';
import { statusLabel, statusTone } from '../../core/status/status-map';

/** A YYYY-MM-DD day moved by `days` (calendar arithmetic in UTC, so no time zone shifts it). */
function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type StageFilterKey = 'All' | EvaluationStage;

interface StageFilterOption {
  value: StageFilterKey;
  label: string;
}

type PresetKey = 'all' | 'week' | 'month' | 'last7' | 'last30' | 'custom';

type ViewMode = 'board' | 'list';

// The List view's own filter — narrows the flat table to one status,
// independent of the board's own columns (Board always shows all three
// side by side; this only ever affects List's flattened table).
type ListStatusFilterKey = 'All' | AppStatus;

interface ListStatusFilterOption {
  value: ListStatusFilterKey;
  label: string;
}

interface PresetOption {
  value: PresetKey;
  label: string;
}

interface StageColumn {
  status: AppStatus;
  label: string;
  dotClass: string;
  icon: string;
  footerIcon: string;
  emptyLabel: string;
  apps: ApplicationRecord[];
}

// Strictly these three — this board is a status-bucket overview, not the
// full application workflow (see the richer status set already used
// elsewhere, e.g. tenant-permit-release's "Ready for Release"/"Released").
const STAGE_ORDER: Omit<StageColumn, 'apps'>[] = [
  {
    status: 'Under Review',
    label: 'Under Review',
    dotClass: 'under-review',
    icon: 'clock',
    footerIcon: 'logs',
    emptyLabel: 'No applications under review for this period.',
  },
  {
    status: 'Approved',
    label: 'Approved',
    dotClass: 'approved',
    icon: 'check-circle',
    footerIcon: 'check-circle',
    emptyLabel: 'No approved applications for this period.',
  },
  {
    status: 'Rejected',
    label: 'Rejected',
    dotClass: 'rejected',
    icon: 'x-circle',
    footerIcon: 'alert-triangle',
    emptyLabel: 'No rejected applications for this period.',
  },
];

// A tidy two-per-row, three-row grid — enough for a real snapshot of each
// queue without the column growing unbounded. "View all" always hands off
// to the real Applications table instead of growing this card in place.
const PREVIEW_COUNT = 6;

@Component({
  selector: 'app-business-stages-board',
  imports: [Icon, DragDropModule, FormsModule, Pagination],
  templateUrl: './business-stages-board.html',
  styleUrl: './business-stages-board.scss',
})
export class BusinessStagesBoard {
  private readonly store = inject(ApplicationStore);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly applicationsApi = inject(StaffApplicationsApi);
  private readonly loader = inject(QueueLoader);

  readonly selectApplication = output<ApplicationRecord>();

  protected readonly previewCount = PREVIEW_COUNT;

  /** The business, or "Private individual" (applicantLabel). */
  protected businessLine(app: ApplicationRecord): string {
    return applicantLabel(app);
  }

  // Filter choices in sentence case, as every other filter in the portal
  // ("All statuses", "All permit types"); buttons keep Title Case.
  protected readonly presetOptions: PresetOption[] = [
    { value: 'all', label: 'All businesses' },
    { value: 'week', label: 'This week' },
    { value: 'month', label: 'This month' },
    { value: 'last7', label: 'Last 7 days' },
    { value: 'last30', label: 'Last 30 days' },
    { value: 'custom', label: 'Custom range' },
  ];
  /** "1,234" on the column counts (EV-28). */
  protected readonly formatCount = formatCount;
  /** The real status's label and chip colour from the one status map (ED-33). */
  protected readonly statusLabel = statusLabel;
  protected readonly statusTone = statusTone;

  // Filters by which permit-evaluation stage a business currently belongs
  // to (Initial/Zoning/Fire Safety/OBO/Final Approval) — the same stage
  // set the Evaluations page's pipeline cards use — so a stage column can
  // be narrowed down to, say, only the businesses currently at OBO.
  protected readonly stageFilterOptions: StageFilterOption[] = [
    { value: 'All', label: 'All permit stages' },
    ...EVALUATION_STAGE_ORDER.map((stage) => ({ value: stage, label: EVALUATION_STAGE_TITLES[stage] })),
  ];

  // Board (the drag-and-drop Kanban columns) is the default — List is a
  // flat, scannable table of the same filtered applications for anyone
  // who'd rather scan/search a list than drag sticky notes.
  protected readonly viewMode = signal<ViewMode>('board');

  protected setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  // ---- List view's own Status filter ---------------------------------------
  // The board's three columns already separate applications by status, so
  // this has no effect there — it only narrows the List view's own
  // flattened table down to one status at a time.
  protected readonly listStatusFilterOptions: ListStatusFilterOption[] = [
    { value: 'All', label: 'All statuses' },
    { value: 'Under Review', label: 'Under Review' },
    { value: 'Approved', label: 'Approved' },
    { value: 'Rejected', label: 'Rejected' },
  ];

  protected readonly listStatusFilter = signal<ListStatusFilterKey>('All');
  protected readonly listStatusFilterOpen = signal(false);

  protected toggleListStatusFilterMenu(): void {
    this.listStatusFilterOpen.update((open) => !open);
  }

  protected closeListStatusFilterMenu(): void {
    this.listStatusFilterOpen.set(false);
  }

  protected selectListStatusFilter(value: ListStatusFilterKey): void {
    this.listStatusFilter.set(value);
    this.listStatusFilterOpen.set(false);
    this.listPage.set(1);
  }

  protected readonly selectedListStatusFilterLabel = computed(
    () =>
      this.listStatusFilterOptions.find((option) => option.value === this.listStatusFilter())
        ?.label ?? 'All statuses',
  );

  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly filterOpen = signal(false);
  // Defaults to showing every business regardless of when it was
  // submitted — a date-range filter (This Week, etc.) is opt-in rather
  // than silently hiding most of the pool behind "This Week" by default.
  protected readonly preset = signal<PresetKey>('all');

  protected readonly stageFilterOpen = signal(false);
  protected readonly stageFilter = signal<StageFilterKey>('All');

  // Manila days (ED-23), as YYYY-MM-DD: the last 7 days by default.
  protected readonly customStart = signal<string>(shiftDay(manilaToday(), -6));
  protected readonly customEnd = signal<string>(manilaToday());
  protected readonly draftStart = signal<string>(this.customStart());
  protected readonly draftEnd = signal<string>(this.customEnd());

  // Data now comes from the shared ApplicationStore (single source of
  // truth across Dashboard/Tenant Dashboard/Tenant Applications/this
  // board) rather than a locally-generated copy. The loading/error
  // states are kept, simulating the async round-trip this pane is meant
  // to sit in front of once a real endpoint exists.
  private readonly allApplications = computed(() => this.store.applications());

  constructor() {
    this.load();
  }

  private load(): void {
    this.loading.set(true);
    this.error.set(false);
    queueMicrotask(() => {
      this.loading.set(false);
    });
  }

  protected retry(): void {
    this.load();
  }

  protected toggleFilterMenu(): void {
    this.filterOpen.update((open) => !open);
  }

  protected closeFilterMenu(): void {
    this.filterOpen.set(false);
  }

  protected selectPreset(value: PresetKey): void {
    this.preset.set(value);
    this.listPage.set(1);
    if (value !== 'custom') {
      this.filterOpen.set(false);
    } else {
      this.draftStart.set(this.customStart());
      this.draftEnd.set(this.customEnd());
    }
  }

  protected applyCustomRange(): void {
    this.customStart.set(this.draftStart());
    this.customEnd.set(this.draftEnd());
    this.filterOpen.set(false);
    this.listPage.set(1);
  }

  protected clearFilter(): void {
    this.preset.set('all');
    this.stageFilter.set('All');
    this.barangayFilter.set('All');
    this.listStatusFilter.set('All');
    this.filterOpen.set(false);
    this.stageFilterOpen.set(false);
    this.barangayOpen.set(false);
    this.listStatusFilterOpen.set(false);
    this.listPage.set(1);
  }

  protected readonly selectedPresetLabel = computed(() => {
    if (this.preset() === 'custom') {
      return `${formatMonthDay(this.customStart(), '')} – ${formatMonthDay(this.customEnd(), '')}`;
    }
    return (
      this.presetOptions.find((option) => option.value === this.preset())?.label ?? 'All businesses'
    );
  });

  protected toggleStageFilterMenu(): void {
    this.stageFilterOpen.update((open) => !open);
  }

  protected closeStageFilterMenu(): void {
    this.stageFilterOpen.set(false);
  }

  protected selectStageFilter(value: StageFilterKey): void {
    this.stageFilter.set(value);
    this.stageFilterOpen.set(false);
    this.listPage.set(1);
  }

  protected readonly selectedStageFilterLabel = computed(
    () =>
      this.stageFilterOptions.find((option) => option.value === this.stageFilter())?.label ??
      'All permit stages',
  );

  // ---- Barangay filter ----------------------------------------------------
  // The configured LGU's barangays (LGU settings) — the same list
  // the citizen portal's own sign-up/business registration offers.
  // This used to derive its options FROM the local mock application data
  // instead, which is how a city name (the demo seed's own
  // placeholder value, a CITY name standing in for a barangay it never
  // bothered to invent) ended up as a real filter option — not a barangay
  // an applicant could actually have (found live 2026-09-20).
  protected readonly barangayFilter = signal<'All' | string>('All');
  protected readonly barangayOpen = signal(false);

  private readonly lgu = inject(LguSettings);
  protected readonly barangayOptions = computed<readonly string[]>(() => ['All', ...this.lgu.barangays()]);

  protected toggleBarangayMenu(): void {
    this.barangayOpen.update((open) => !open);
  }

  protected closeBarangayMenu(): void {
    this.barangayOpen.set(false);
  }

  protected selectBarangay(value: string): void {
    this.barangayFilter.set(value);
    this.barangayOpen.set(false);
    this.listPage.set(1);
  }

  protected readonly selectedBarangayLabel = computed(() =>
    // "Brgy. X" in a list (EV-19); "Barangay X" is for papers.
    this.barangayFilter() === 'All' ? 'All barangays' : `Brgy. ${this.barangayFilter()}`,
  );

  // The full applicant/business/ID/permit-type/date detail this note
  // represents lives only in this accessible name now (no visual hover
  // tooltip) — screen readers get the complete information either way,
  // per "preserve the full information in the accessible label or
  // tooltip."
  protected noteAriaLabel(app: ApplicationRecord): string {
    return `View application ${app.referenceNumber ?? app.id} for ${app.applicant}, ${this.businessLine(app)}, ${app.permitType}, draggable to another stage`;
  }

  // 'all' is handled directly in `columns()` (skips date filtering
  // entirely) rather than here, since there's no finite Date range that
  // means "every business regardless of submission date."
  //
  // Manila days, as YYYY-MM-DD (ED-23, standards round 6 Dec 2026): the
  // browser's own midnight put an application filed at 1 AM Manila time in
  // the day (and the week or month) before, and "today" read once at page
  // load went stale after midnight. Asked afresh on every recompute.
  private range(): { start: string; end: string } {
    const today = manilaToday();
    switch (this.preset()) {
      case 'month':
        return { start: `${today.slice(0, 8)}01`, end: today };
      case 'last7':
        return { start: shiftDay(today, -6), end: today };
      case 'last30':
        return { start: shiftDay(today, -29), end: today };
      case 'custom':
        return { start: this.customStart() || today, end: this.customEnd() || today };
      case 'week':
      default: {
        const [y, m, d] = today.split('-').map(Number);
        const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        const diffToMonday = weekday === 0 ? 6 : weekday - 1;
        return { start: shiftDay(today, -diffToMonday), end: today };
      }
    }
  }

  protected readonly columns = computed<StageColumn[]>(() => {
    const apps = this.allApplications();
    const inRange =
      this.preset() === 'all'
        ? apps
        : (() => {
            const { start, end } = this.range();
            return apps.filter((app) => {
              const day = manilaDayOf(app.dateValue);
              return day !== null && day >= start && day <= end;
            });
          })();
    const stage = this.stageFilter();
    const inStage =
      stage === 'All' ? inRange : inRange.filter((app) => app.evaluationStage === stage);
    const barangay = this.barangayFilter();
    const inBarangay =
      barangay === 'All' ? inStage : inStage.filter((app) => barangayOf(app) === barangay);
    return STAGE_ORDER.map((column) => ({
      ...column,
      apps: inBarangay.filter((app) => app.status === column.status),
    }));
  });

  protected readonly totalCount = computed(() =>
    this.columns().reduce((sum, column) => sum + column.apps.length, 0),
  );

  // The List view's own flattening of the exact same filtered set the
  // board columns show (same range/stage/barangay filters) — grouped by
  // stage in the same Under Review → Approved → Rejected order rather
  // than re-sorted, so switching views never looks like a different
  // dataset, just a different shape of the same one.
  protected readonly listApps = computed<ApplicationRecord[]>(() => {
    const flat = this.columns().flatMap((column) => column.apps);
    const status = this.listStatusFilter();
    return status === 'All' ? flat : flat.filter((app) => app.status === status);
  });

  // Same page-size convention as every other paginated table in this app
  // (Applications, Payments, Permit Release, …) — the flat List view can
  // easily run to dozens of rows, so it paginates instead of rendering
  // everything at once the way the board's own bounded 6-per-column
  // preview does.
  protected readonly listPageSize = 10;
  protected readonly listPage = signal(1);

  protected readonly pagedListApps = computed<ApplicationRecord[]>(() => {
    const start = (this.listPage() - 1) * this.listPageSize;
    return this.listApps().slice(start, start + this.listPageSize);
  });

  // Mirrors the board's own per-column "View all N" footer button — jumps
  // to the real Applications table instead of growing this pane further.
  // The List view spans every stage at once (not just one column), so it
  // hands off without a `status` filter rather than picking one arbitrarily.
  protected viewAllInApplications(): void {
    this.router.navigateByUrl('/applications');
  }

  // Each stage previews a fixed handful of notes — the board is meant to
  // be a quick visual overview, not a second copy of the Overall
  // Applications Queue's full record list below it. "View all" always
  // hands off to that real table instead of growing this card in place.
  protected visibleApps(column: StageColumn): ApplicationRecord[] {
    return column.apps.slice(0, PREVIEW_COUNT);
  }

  protected select(app: ApplicationRecord): void {
    this.selectApplication.emit(app);
  }

  // Applications' own table (reachable from the sidebar) is the real,
  // paginated, filterable/searchable record list — "View all" here lands
  // there pre-filtered to this exact stage rather than duplicating that
  // list inline.
  protected viewAll(status: AppStatus): void {
    this.router.navigate(['/applications'], { queryParams: { status } });
  }

  // ---- Dragging notes between (and within) stages -----------------------
  // Every column connects to every other column (a self-connection is a
  // harmless no-op), so a note can be dragged from any stage into any
  // other one, or reordered within its own.
  protected readonly dropListIds = STAGE_ORDER.map((stage) => stage.dotClass);

  // This board is a quick, informal overview, not the real per-stage
  // workflow (see Applications/Evaluations/Payments/Permit Release for
  // that) — but a drop is now routed through ApplicationStore's validated
  // `transitionStatus()` rather than the old `updateFields()` bypass.
  // The bypass used to let a card be dragged straight to "Approved"
  // regardless of the application's real evaluation/payment progress,
  // leaving `paymentStatus` untouched — which made `canGeneratePermit()`
  // permanently false (it requires `paymentStatus === 'Paid'`) with no
  // error shown anywhere: the application read "Approved" in every
  // list/badge but could never actually get a permit generated. Each
  // column still resolves to one canonical target status; an illegal drop
  // (e.g. dragging a card into Approved before it has actually reached
  // 'For Approval' — evaluation and payment complete) is now refused and
  // surfaced via `dropError` instead of silently "succeeding" into a dead
  // end.
  private static readonly COLUMN_TARGET: Record<AppStatus, ApplicationLifecycleStatus> = {
    'Under Review': 'Under Evaluation',
    Approved: 'Approved',
    Rejected: 'Rejected',
  };

  // A drop into Rejected pauses on a small "why?" prompt — rejecting is the
  // one move on this board worth a moment's explanation — but the prompt is
  // informational only: typing nothing and clicking OK still completes the
  // move (transitionStatus requires non-empty remarks for a Rejected
  // target, so an empty field falls back to a default note rather than
  // silently failing the transition the user just confirmed).
  protected readonly pendingReject = signal<{
    app: ApplicationRecord;
    targetStatus: AppStatus;
  } | null>(null);
  protected readonly rejectRemarks = signal('');

  /** Set when a drop is refused as an illegal transition — cleared on the next drop attempt or manual dismiss. */
  protected readonly dropError = signal<string | null>(null);

  protected onDrop(event: CdkDragDrop<ApplicationRecord[]>, targetStatus: AppStatus): void {
    const app = event.item.data as ApplicationRecord;
    if (targetStatus === 'Rejected' && app.status !== 'Rejected') {
      this.rejectRemarks.set('');
      this.pendingReject.set({ app, targetStatus });
      return;
    }
    this.moveApp(app, targetStatus);
  }

  protected confirmReject(): void {
    const pending = this.pendingReject();
    if (!pending) return;
    this.moveApp(pending.app, pending.targetStatus);
    this.pendingReject.set(null);
  }

  protected cancelReject(): void {
    this.pendingReject.set(null);
  }

  protected dismissDropError(): void {
    this.dropError.set(null);
  }

  // Moves the dragged app via the real transition endpoint. `canTransition`
  // stays as a same-tick hint — refusing an obviously-illegal drop before a
  // round trip — but the actual result, and its exact reason when refused,
  // always comes from the server.
  private async moveApp(app: ApplicationRecord, targetStatus: AppStatus): Promise<void> {
    this.dropError.set(null);
    const target = BusinessStagesBoard.COLUMN_TARGET[targetStatus];
    if (!canTransition(app.lifecycleStatus, target)) {
      this.dropError.set(
        `Can't move ${app.applicant}'s application straight to "${targetStatus}" from its current stage (${app.lifecycleStatus}) — open it in Applications/Evaluations/Payments to see what's still needed.`,
      );
      return;
    }
    const remarks =
      target === 'Rejected' ? this.rejectRemarks().trim() || 'Rejected via Business Stages board' : undefined;
    const result = await this.applicationsApi.transition(app.id, target, {
      expectedVersion: app.version,
      remarks,
    });
    if (result.kind === 'done') {
      this.toast.success(`${app.applicant}'s application moved to "${targetStatus}".`);
      await this.loader.reload();
      return;
    }
    this.dropError.set(
      result.kind === 'unavailable'
        ? "This deployment cannot change an application's status yet."
        : `Can't move ${app.applicant}'s application to "${targetStatus}" — ${result.message}`,
    );
  }

  // A deterministic per-card tilt (based on the app's own id, not
  // Math.random(), so the board doesn't reshuffle on every re-render or
  // filter change) — kept nearly imperceptible so the grid still reads as
  // orderly rather than scattered.
  protected noteRotation(id: string): string {
    let hash = 0;
    for (let i = 0; i < id.length; i++) {
      hash = (hash * 31 + id.charCodeAt(i)) | 0;
    }
    const normalized = (Math.abs(hash) % 100) / 100; // 0..1
    const degrees = (normalized - 0.5) * 0.6; // -0.3deg..0.3deg
    return `${degrees.toFixed(2)}deg`;
  }

}
