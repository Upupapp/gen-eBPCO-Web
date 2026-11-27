import { ListDatePipe } from '../../shared/utils/list-date.pipe';
import { TeamsApi } from '../../core/api/teams.api';
import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { displayReference } from '../../core/domain/draft-reference';
import { Topbar } from '../../shared/topbar/topbar';
import { Icon } from '../../shared/icon/icon';
import { Avatar } from '../../shared/avatar/avatar';
import { KpiCard, KpiIllustration, KpiTone } from '../../shared/kpi-card/kpi-card';
import { Pagination } from '../../shared/pagination/pagination';
import { FilterPanel } from '../../shared/filter-panel/filter-panel';
import { ConfirmDialog } from '../../shared/confirm-dialog/confirm-dialog';
import { ViewOnlyNotice } from '../../shared/view-only-notice/view-only-notice';
import { ToastService } from '../../shared/toast/toast.service';
import { SessionService } from '../../core/session/session.service';
import { ACTION_PERMISSIONS } from '../../core/session/permissions';
import { NavigationHistory } from '../../core/session/navigation-history';
import { onTick } from '../../core/session/live-refresh';
import {
  AccountVerificationStatus, CitizenDetail, CitizenRectifyInput, CitizenRow, CitizenMetrics, StaffCitizensApi,
} from '../../core/api/staff-citizens.api';
import {
  ACCOUNT_VERIFICATION_FILTERS, accountVerificationExplainer, accountVerificationLabel,
  accountVerificationPillClass, activityLabel, formatDay, formatTimestamp, isAccountVerificationStatus,
  lifecyclePillClass, profileAddressLine, registeredAsLabel, returnReasonProblem, statusLabel, statusPillClass,
  verificationNoteProblem, verifiedLabel,
} from './citizen-detail-data';
import { ApplicantPhotoService } from '../../shared/avatar/applicant-photo.service';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { CitizenRecords, StaffRecordsApi } from '../../core/api/staff-records.api';
import { CitizenEarlierRecords } from '../../shared/records/citizen-earlier-records';
import { RecordClaimsList } from '../../shared/records/record-claims-list';
import { ViewSwitch, ViewSwitchOption } from '../../shared/records/view-switch';

/**
 * The Citizens module — staff-side administration of a citizen's OWN
 * account, as distinct from Businesses/Applications, which already show a
 * citizen only indirectly. Deliberately real end to end: every value shown
 * comes from `StaffCitizensApi`, and every action is a real
 * `/staff/citizens/*` call recorded in the audit chain. No seed data, no
 * queue store of any kind, no fabricated rows — see the module handoff for
 * the "all data in the database" checklist this page was built against.
 *
 * One component servers both `/citizens` and `/citizens/:id`
 * (`app.routes.ts`), the same shape `pages/applications/applications.ts`
 * already uses for its own list/detail split: `id` is bound to the optional
 * route segment via `withComponentInputBinding`, and its presence alone
 * decides which half of this template renders.
 */

/** `records`: the citizen's records from before eBPCO (migration 069) -- linked, suggested, claimed. */
type DetailTab = 'profile' | 'businesses-applications' | 'records' | 'sessions' | 'activity';

/** The two sides of the citizen's ID as object URLs, once fetched; `failed` when a side the server has could not be shown. */
interface IdImages {
  readonly front: string | null;
  readonly back: string | null;
  readonly loading: boolean;
  readonly failed: boolean;
}

const NO_ID_IMAGES: IdImages = { front: null, back: null, loading: false, failed: false };

/** Same shape `businesses.ts`'s own `RingStat` uses, for the same KPI-card treatment. */
interface KpiTile {
  label: string;
  value: string;
  icon: string;
  tone: KpiTone;
  illustration: KpiIllustration;
  pct: number;
  support: string;
}

type RectifiableField =
  | 'firstName' | 'middleName' | 'lastName' | 'mobileNumber'
  | 'street' | 'barangay' | 'city' | 'province' | 'postalCode';

const RECTIFIABLE_FIELDS: ReadonlyArray<{ value: RectifiableField; label: string }> = [
  { value: 'firstName', label: 'First Name' },
  { value: 'middleName', label: 'Middle Name' },
  { value: 'lastName', label: 'Last Name' },
  { value: 'mobileNumber', label: 'Mobile Number' },
  { value: 'street', label: 'House Number / Street' },
  { value: 'barangay', label: 'Barangay' },
  { value: 'city', label: 'City / Municipality' },
  { value: 'province', label: 'Province' },
  { value: 'postalCode', label: 'Postal Code' },
];

/** The server floor for every citizens mutation's reason (`z.string().min(5)`). Matching it here avoids a round trip just to be told the same thing. */
const REASON_MIN_LENGTH = 5;

@Component({
  selector: 'app-citizens',
  imports: [ListDatePipe, 
    FormsModule, RouterLink, Topbar, Icon, Avatar, KpiCard, Pagination, FilterPanel, ConfirmDialog, ViewOnlyNotice,
    CitizenEarlierRecords, RecordClaimsList, ViewSwitch,
  ],
  templateUrl: './citizens.html',
  styleUrl: './citizens.scss',
})
export class Citizens {
  /** A walk-in draft's DRAFT- placeholder is not a number (QA TC-37). */
  protected readonly displayReference = displayReference;
  private readonly api = inject(StaffCitizensApi);
  private readonly toast = inject(ToastService);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  protected readonly history = inject(NavigationHistory);
  protected readonly photos = inject(ApplicantPhotoService);

  readonly id = input<string>();

  /**
   * Bound to the `?verification=` query param (withComponentInputBinding), so
   * the Dashboard's waiting-accounts notice and the "Account to verify" staff
   * notification can open this list already filtered, e.g.
   * `/citizens?verification=pending`. Untrusted text: anything but one of the
   * four statuses is ignored.
   */
  readonly verification = input<string>();

  // ── Records before eBPCO (migration 069) ─────────────────────────────────
  //
  // The citizens' claims to an earlier permit are a view of this page
  // (`?view=claims`), not a sidebar entry; the "Earlier permit claimed" staff
  // notification opens it. A citizen's own earlier records are a tab of their
  // page.

  private readonly records = inject(StaffRecordsApi);

  /** Bound to the `?view=` query param: `claims` opens the claims. */
  readonly view = input<string>();
  protected readonly listView = computed<'citizens' | 'claims'>(() => (this.view() === 'claims' ? 'claims' : 'citizens'));
  /** Claims waiting for an officer, for the switch; null until known. */
  protected readonly claimsWaiting = signal<number | null>(null);
  protected readonly listViews = computed<readonly ViewSwitchOption[]>(() => [
    { value: 'citizens', label: 'Citizens' },
    { value: 'claims', label: 'Earlier-permit claims', count: this.claimsWaiting() },
  ]);

  /** Linking, unlinking and deciding claims: the Records Officer, an Administrator, the Super Admin. */
  protected readonly canKeepRecords = computed(() => {
    const who = this.session.authority();
    return !!who && ACTION_PERMISSIONS.keepRecords(who);
  });

  protected readonly earlierRecords = signal<CitizenRecords | null>(null);
  protected readonly earlierRecordsError = signal<string | null>(null);
  /** How many register entries may be this citizen's: the hint in the ID check. */
  protected readonly suggestedCount = computed(() =>
    (this.earlierRecords()?.suggestions ?? []).reduce((n, s) => n + s.permits.length + s.businesses.length, 0));

  protected setListView(view: string): void {
    void this.router.navigate(['/citizens'], {
      queryParams: { view: view === 'claims' ? 'claims' : null },
      queryParamsHandling: 'merge',
    });
  }

  protected async loadClaimsWaiting(): Promise<void> {
    const result = await this.records.summary();
    this.claimsWaiting.set(result.kind === 'ok' ? result.value.claimsPending : null);
  }

  private async loadEarlierRecords(accountId: string): Promise<void> {
    this.earlierRecordsError.set(null);
    const result = await this.records.forCitizen(accountId);
    if (this.id() !== accountId) return;
    if (result.kind === 'ok') {
      this.earlierRecords.set(result.value);
    } else {
      this.earlierRecords.set(null);
      if (result.kind === 'failed') this.earlierRecordsError.set(`Records before eBPCO could not be loaded: ${result.message}`);
    }
  }

  protected async reloadEarlierRecords(): Promise<void> {
    const id = this.id();
    if (id) await this.loadEarlierRecords(id);
  }

  protected readonly role = this.session.role;

  // Same shape `applications.ts` uses throughout: computed here, never
  // `ACTION_PERMISSIONS.x(role()!)` inline in the template — a signed-out
  // instant between a session ending and this page's own redirect is a
  // real state a template-level non-null assertion would crash on.
  protected readonly canDisable = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.disable'](r);
  });
  protected readonly canEnable = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.enable'](r);
  });

  // ── Archive (2026-09-29): out of the list, kept on record, restorable ──
  // The same authority as disabling (`staff:administer`); the server decides.
  private readonly teamsApi = inject(TeamsApi);
  protected readonly archiveTarget = signal<{ id: string; label: string } | null>(null);

  protected async confirmArchive(reason: string): Promise<void> {
    const target = this.archiveTarget();
    if (!target) return;
    this.archiveTarget.set(null);
    const result = await this.teamsApi.archive('citizen', target.id, reason);
    if (result.kind === 'done') {
      this.toast.success(`${target.label}: ${result.detail}`);
      this.backToList();
    } else {
      this.toast.error(result.kind === 'unavailable' ? 'This server cannot archive citizen accounts yet.' : result.message);
    }
  }
  protected readonly canSignOutSessions = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.signOutSessions'](r);
  });
  protected readonly canSendResetLink = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.sendResetLink'](r);
  });
  protected readonly canRectify = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.rectify'](r);
  });
  protected readonly canErase = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.erase'](r);
  });
  protected readonly canActOnStatus = computed(() => this.canDisable() || this.canEnable());
  /** Verifying an account or returning its ID (migration 067) — `staff:administer`, as the server checks. */
  protected readonly canVerify = computed(() => {
    const r = this.session.authority();
    return !!r && ACTION_PERMISSIONS['citizen.verify'](r);
  });

  protected readonly statusPillClass = statusPillClass;
  protected readonly statusLabel = statusLabel;
  protected readonly activityLabel = activityLabel;
  protected readonly formatTimestamp = formatTimestamp;
  protected readonly formatDay = formatDay;
  protected readonly lifecyclePillClass = lifecyclePillClass;
  protected readonly verifiedLabel = verifiedLabel;
  protected readonly accountVerificationLabel = accountVerificationLabel;
  protected readonly accountVerificationPillClass = accountVerificationPillClass;
  protected readonly accountVerificationExplainer = accountVerificationExplainer;
  protected readonly registeredAsLabel = registeredAsLabel;
  protected readonly profileAddressLine = profileAddressLine;
  protected readonly verificationFilters = ACCOUNT_VERIFICATION_FILTERS;
  protected readonly verificationNoteProblem = verificationNoteProblem;
  protected readonly returnReasonProblem = returnReasonProblem;

  /** The whole application row opens it, not only the reference number. */
  protected openApplication(applicationId: string): void {
    void this.router.navigate(['/applications', applicationId]);
  }
  protected readonly rectifiableFields = RECTIFIABLE_FIELDS;
  // A citizen's own address is within the LGU this portal serves (the
  // server enforces the same, from the LGU settings).
  private readonly lgu = inject(LguSettings);
  protected readonly barangays = this.lgu.barangays;
  protected readonly lguCity = this.lgu.lguName;
  protected readonly lguProvince = this.lgu.provinceName;

  // ── List state ──────────────────────────────────────────────────────
  // Never null: an empty array both before the first load resolves and
  // after one that found nothing, so `@for` in the template always has a
  // real iterable rather than a case `listLoading()` has to gate perfectly
  // in time — the constructor's own `effect()` does not run before this
  // component's first render, and the template must survive that gap.
  protected readonly rows = signal<readonly CitizenRow[]>([]);
  protected readonly total = signal(0);
  protected readonly metrics = signal<CitizenMetrics | null>(null);

  /**
   * Same treatment as businesses.ts's own `ringStats`: a support line and a
   * percent-of-total bar on every tile, Total Citizens included — leaving
   * its bar out (via `isTotal`, now removed) gave its footer band a
   * shorter, differently-shaped band than its siblings, the same bug the
   * Applications KPI row had (found live 2026-09-20).
   */
  protected readonly kpiTiles = computed<readonly KpiTile[]>(() => {
    const m = this.metrics();
    if (!m) return [];
    const pctOfTotal = (n: number) => (m.total ? Math.round((n / m.total) * 100) : 0);
    return [
      {
        label: 'Total citizens', value: m.total.toLocaleString(), icon: 'users',
        tone: 'brand', illustration: 'users', pct: 100,
        support: 'Registered in the citizen register',
      },
      {
        label: 'Active', value: m.active.toLocaleString(), icon: 'check-circle',
        tone: 'success', illustration: 'active', pct: pctOfTotal(m.active),
        support: `${pctOfTotal(m.active)}% of total citizens`,
      },
      {
        label: 'Disabled', value: m.disabled.toLocaleString(), icon: 'slash',
        tone: 'danger', illustration: 'warning', pct: pctOfTotal(m.disabled),
        support: `${pctOfTotal(m.disabled)}% of total citizens`,
      },
      {
        label: 'Verified email', value: m.emailVerified.toLocaleString(), icon: 'check',
        tone: 'info', illustration: 'success', pct: pctOfTotal(m.emailVerified),
        support: `${pctOfTotal(m.emailVerified)}% of total citizens`,
      },
      {
        label: 'New this month', value: m.newLast30Days.toLocaleString(), icon: 'user-check',
        tone: 'violet', illustration: 'pending', pct: pctOfTotal(m.newLast30Days),
        support: `${pctOfTotal(m.newLast30Days)}% of total citizens`,
      },
    ];
  });

  protected readonly listError = signal<string | null>(null);
  protected readonly listUnavailable = signal(false);
  protected readonly listLoading = signal(false);

  protected readonly searchTerm = signal('');
  protected readonly statusFilter = signal<'active' | 'disabled' | ''>('');
  /** Email verification — the citizen's own code check, secondary since migration 067. */
  protected readonly verifiedFilter = signal<'verified' | 'unverified' | ''>('');
  /** Account verification — the officer's ID check that filing depends on. */
  protected readonly verificationFilter = signal<AccountVerificationStatus | ''>('');
  protected readonly page = signal(1);
  protected readonly pageSize = 10;
  protected readonly activeFilterCount = computed(
    () => (this.statusFilter() ? 1 : 0) + (this.verifiedFilter() ? 1 : 0) + (this.verificationFilter() ? 1 : 0),
  );
  /** The "Waiting for verification (N)" chip's count; `null` from a server that does not report it, which hides the chip. */
  protected readonly pendingVerificationCount = computed(() => this.metrics()?.pendingVerification ?? null);
  protected readonly openMenuFor = signal<string | null>(null);
  private searchDebounce: ReturnType<typeof setTimeout> | null = null;

  // ── Detail state ────────────────────────────────────────────────────
  protected readonly detail = signal<CitizenDetail | null>(null);
  protected readonly detailError = signal<string | null>(null);
  protected readonly detailNotFound = signal(false);
  protected readonly detailUnavailable = signal(false);
  protected readonly detailLoading = signal(false);
  protected readonly detailTab = signal<DetailTab>('profile');

  // ── Dialogs: sessions / disable / enable / reset link ──────────────
  protected readonly revokeTarget = signal<CitizenDetail | null>(null);
  protected readonly disableTarget = signal<CitizenDetail | null>(null);
  protected readonly enableTarget = signal<CitizenDetail | null>(null);
  protected readonly resetLinkTarget = signal<CitizenDetail | null>(null);
  protected readonly working = signal(false);

  // ── Rectification: one field at a time ─────────────────────────────
  protected readonly rectifyField = signal<RectifiableField | ''>('');
  protected readonly rectifyValue = signal('');
  protected readonly rectifyConfirming = signal(false);

  // ── Erasure: two-step confirm + a request reference ────────────────
  protected readonly eraseReference = signal('');
  protected readonly eraseStep = signal<0 | 1 | 2>(0);
  private pendingEraseReason = '';

  // ── Account verification (migration 067) ───────────────────────────
  // The ID the citizen sent, the officer's decision on it, and the two
  // actions. Viewing is anyone who reaches this page (`citizens:read`);
  // deciding is `canVerify()`.

  protected readonly verificationDetail = computed(() => this.detail()?.verification ?? null);
  /** The detail's own record first; the row's summary field for a server that sends only that. */
  protected readonly verificationStatus = computed<AccountVerificationStatus | null>(
    () => this.verificationDetail()?.status ?? this.detail()?.accountVerification ?? null,
  );
  /**
   * Whether this account can be verified now: not already verified, and an
   * account that can act at all — an erased or disabled one cannot file, so
   * verifying it would decide nothing. `null` status (an older server) offers
   * nothing.
   */
  protected readonly verifiable = computed(() => {
    const row = this.detail();
    const status = this.verificationStatus();
    return !!row && !row.erasedAt && row.status === 'active' && status !== null && status !== 'verified';
  });
  /** Returning an ID needs one waiting: the server refuses any other status (409). */
  protected readonly returnable = computed(() => this.verifiable() && this.verificationStatus() === 'pending');
  /** "Verify Account" decides the ID that was sent; with none waiting, the officer is vouching for one seen at the counter. */
  protected readonly verifyInPerson = computed(() => this.verificationStatus() !== 'pending');

  protected readonly verifyTarget = signal<CitizenDetail | null>(null);
  protected readonly returnTarget = signal<CitizenDetail | null>(null);

  protected readonly idImages = signal<IdImages>(NO_ID_IMAGES);
  /** The side shown full size, or null. */
  protected readonly enlargedId = signal<{ url: string; label: string } | null>(null);
  /** Same guard `applications.ts`'s `previewToken` is: a slow fetch for a citizen already left must not land on the next one. */
  private idImageToken = 0;

  /**
   * Erasure removes sign-in and contact details, never the application
   * itself — `ErasureService`'s own module comment explains why a permit
   * record has to outlive the account it was filed under (PD 1096). An
   * application already Rejected, Cancelled or Completed needs no officer
   * left to act on it, so only the statuses still awaiting an officer are
   * surfaced here — a heads-up before erasing, not a block: the citizen's
   * right to erasure does not depend on whether staff have finished with
   * their filing yet.
   */
  protected readonly ongoingApplications = computed(() => {
    const terminal = new Set(['Rejected', 'Cancelled', 'Completed']);
    return (this.detail()?.applications ?? []).filter((a) => !terminal.has(a.lifecycleStatus));
  });

  constructor() {
    effect(() => {
      const id = this.id();
      const verification = this.verification();
      untracked(() => {
        this.openMenuFor.set(null);
        if (id) {
          this.detailTab.set('profile');
          this.rectifyField.set('');
          this.rectifyValue.set('');
          this.eraseReference.set('');
          this.eraseStep.set(0);
          void this.loadDetail(id);
        } else {
          this.detail.set(null);
          this.page.set(1);
          // A link that names a status opens the list filtered to it; the
          // plain `/citizens` (the sidebar) opens it unfiltered, even when
          // this same instance had been showing a filtered link before.
          this.verificationFilter.set(isAccountVerificationStatus(verification) ? verification : '');
          void this.loadList();
          void this.loadMetrics();
          void this.loadClaimsWaiting();
        }
      });
    });
    inject(DestroyRef).onDestroy(() => this.releaseIdImages());
  }

  // ── List loading ────────────────────────────────────────────────────

  /** Bumped by every list load the officer asks for, so a quiet refresh already on its way never lands over it. */
  private listSeq = 0;

  /** The list as the officer has it: search, filters and page. */
  private listQuery() {
    return {
      ...(this.searchTerm().trim() ? { search: this.searchTerm().trim() } : {}),
      ...(this.statusFilter() ? { status: this.statusFilter() as 'active' | 'disabled' } : {}),
      ...(this.verifiedFilter() ? { verified: this.verifiedFilter() === 'verified' } : {}),
      ...(this.verificationFilter() ? { accountVerification: this.verificationFilter() as AccountVerificationStatus } : {}),
      page: this.page(),
      pageSize: this.pageSize,
    };
  }

  private async loadList(): Promise<void> {
    this.listSeq += 1;
    this.listLoading.set(true);
    this.listError.set(null);
    this.listUnavailable.set(false);
    const result = await this.api.list(this.listQuery());
    this.listLoading.set(false);
    if (result.kind === 'ok') {
      this.rows.set(result.rows);
      this.total.set(result.total);
      return;
    }
    this.rows.set([]);
    this.total.set(0);
    if (result.kind === 'unavailable') {
      this.listUnavailable.set(true);
    } else if (result.kind === 'forbidden') {
      this.listError.set('Your account does not hold permission to view the citizen register.');
    } else {
      this.listError.set(`Could not load citizens: ${result.message}`);
    }
  }

  private async loadMetrics(): Promise<void> {
    const result = await this.api.metrics();
    this.metrics.set(result.kind === 'ok' ? result.metrics : null);
  }

  /**
   * Live updates (LiveRefresh): an account registered, verified, disabled or
   * linked to earlier records elsewhere shows on the list, its figures and the
   * claims count without a reload. Quiet: no loading state, the rows stay
   * until the new ones arrive (and stay if a fetch fails), and the search,
   * filters, page and an open row menu are left as they are.
   *
   * The list only. An open citizen is never read again on its own: each read
   * of `GET /staff/citizens/:id` writes an audit entry (`citizen.viewed`), and
   * a timer must not put an officer's name on views they did not make.
   */
  private readonly followPulse = onTick(() => this.refreshListQuietly(), ['citizens', 'records']);

  private async refreshListQuietly(): Promise<void> {
    if (this.id() || this.listLoading()) return;
    const seq = this.listSeq;
    const [list, metrics, claims] = await Promise.all([
      this.api.list(this.listQuery()),
      this.api.metrics(),
      this.records.summary(),
    ]);
    if (this.id()) return;
    if (seq === this.listSeq && list.kind === 'ok') {
      this.rows.set(list.rows);
      this.total.set(list.total);
    }
    if (metrics.kind === 'ok') this.metrics.set(metrics.metrics);
    if (claims.kind === 'ok') this.claimsWaiting.set(claims.value.claimsPending);
  }

  protected onSearchChange(): void {
    if (this.searchDebounce !== null) clearTimeout(this.searchDebounce);
    this.searchDebounce = setTimeout(() => {
      this.page.set(1);
      void this.loadList();
    }, 350);
  }

  protected applyFilters(): void {
    this.page.set(1);
    void this.loadList();
  }

  protected clearFilters(): void {
    this.statusFilter.set('');
    this.verifiedFilter.set('');
    this.verificationFilter.set('');
    this.page.set(1);
    void this.loadList();
  }

  /** The "Waiting for verification (N)" chip: on, the list is the accounts an officer has to decide; off, everyone again. */
  protected toggleWaitingFilter(): void {
    this.verificationFilter.update((current) => (current === 'pending' ? '' : 'pending'));
    this.applyFilters();
  }

  /** The pager's page: the server pages this list, so a new page is a new load (it only set the number before, 15 Nov 2026). */
  protected onPageChange(page: number): void {
    this.page.set(page);
    void this.loadList();
  }

  // ── Detail loading ──────────────────────────────────────────────────

  private async loadDetail(citizenId: string): Promise<void> {
    this.detailLoading.set(true);
    this.detailError.set(null);
    this.detailNotFound.set(false);
    this.detailUnavailable.set(false);
    this.earlierRecords.set(null);
    this.earlierRecordsError.set(null);
    const result = await this.api.detail(citizenId);
    this.detailLoading.set(false);
    if (result.kind === 'ok') {
      this.detail.set(result.detail);
      void this.loadIdImages(result.detail);
      if (!result.detail.erasedAt) void this.loadEarlierRecords(citizenId);
      return;
    }
    this.detail.set(null);
    this.idImageToken++;
    this.releaseIdImages();
    if (result.kind === 'not-found') this.detailNotFound.set(true);
    else if (result.kind === 'unavailable') this.detailUnavailable.set(true);
    else if (result.kind === 'forbidden') this.detailError.set('Your account does not hold permission to view this citizen.');
    else this.detailError.set(`Could not load this citizen: ${'message' in result ? result.message : 'unknown error'}`);
  }

  protected async reloadDetail(): Promise<void> {
    const id = this.id();
    if (id) await this.loadDetail(id);
  }

  protected openDetail(row: CitizenRow): void {
    this.openMenuFor.set(null);
    this.router.navigateByUrl(`/citizens/${row.id}`);
  }

  protected backToList(): void {
    this.router.navigateByUrl('/citizens');
  }

  /** Back to the screen this citizen was opened from, or the register. */
  protected goBack(): void {
    this.history.back('/citizens');
  }

  protected selectDetailTab(tab: DetailTab): void {
    this.detailTab.set(tab);
  }

  protected toggleRowMenu(citizenId: string): void {
    this.openMenuFor.update((current) => (current === citizenId ? null : citizenId));
  }

  protected closeRowMenu(): void {
    this.openMenuFor.set(null);
  }

  // ── Sign out all sessions ──────────────────────────────────────────

  protected async confirmRevoke(reason: string): Promise<void> {
    const target = this.revokeTarget();
    this.revokeTarget.set(null);
    if (!target || this.working()) return;
    this.working.set(true);
    try {
      const result = await this.api.revokeAllSessions(target.id, reason);
      if (result.kind === 'done') {
        this.toast.success(`${target.firstName} ${target.lastName} was signed out of every session.`);
        await this.reloadDetail();
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
    } finally {
      this.working.set(false);
    }
  }

  // ── Disable / enable ────────────────────────────────────────────────

  protected async confirmDisable(reason: string): Promise<void> {
    const target = this.disableTarget();
    this.disableTarget.set(null);
    if (!target || this.working()) return;
    this.working.set(true);
    try {
      const result = await this.api.disable(target.id, reason);
      if (result.kind === 'done') {
        this.toast.success(`${target.firstName} ${target.lastName}’s account is disabled.`);
        await this.reloadDetail();
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
    } finally {
      this.working.set(false);
    }
  }

  protected async confirmEnable(reason: string): Promise<void> {
    const target = this.enableTarget();
    this.enableTarget.set(null);
    if (!target || this.working()) return;
    this.working.set(true);
    try {
      const result = await this.api.enable(target.id, reason);
      if (result.kind === 'done') {
        this.toast.success(`${target.firstName} ${target.lastName}’s account is active again.`);
        await this.reloadDetail();
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
    } finally {
      this.working.set(false);
    }
  }

  // ── Password-reset link ─────────────────────────────────────────────

  protected async confirmResetLink(reason: string): Promise<void> {
    const target = this.resetLinkTarget();
    this.resetLinkTarget.set(null);
    if (!target || this.working()) return;
    this.working.set(true);
    try {
      const result = await this.api.sendPasswordResetLink(target.id, reason);
      if (result.kind === 'done') {
        if (result.delivery === 'sent') this.toast.success(result.detail);
        else this.toast.info(result.detail);
        await this.reloadDetail();
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
    } finally {
      this.working.set(false);
    }
  }

  // ── Rectification (one field at a time) ─────────────────────────────

  protected readonly rectifyValueValid = computed(() => {
    const field = this.rectifyField();
    const value = this.rectifyValue().trim();
    if (field === '') return false;
    if (field === 'mobileNumber') return /^(09\d{9}|\+639\d{9})$/.test(value);
    if (field === 'postalCode') return /^\d{4}$/.test(value);
    // Middle name is the one field a citizen may genuinely have none of —
    // an empty value there means "clear it," not "invalid."
    if (field === 'middleName') return true;
    // Selects, not free text — the backend enforces the same allow-list
    // (the LGU settings' barangays there), so a value outside it would 400 anyway;
    // checked here too so the button disables instead of round-tripping.
    if (field === 'barangay') return this.barangays().includes(value);
    if (field === 'city') return value !== '' && value === this.lguCity();
    if (field === 'province') return value !== '' && value === this.lguProvince();
    return value.length > 0;
  });

  protected readonly rectifyConfirmMessage = computed(() => {
    const field = this.rectifyField();
    if (field === '') return '';
    const label = RECTIFIABLE_FIELDS.find((f) => f.value === field)?.label ?? field;
    const value = this.rectifyValue().trim();
    return field === 'middleName' && value === ''
      ? `${label} will be cleared.`
      : `${label} will be set to "${value}".`;
  });

  protected requestRectify(): void {
    if (this.rectifyValueValid()) this.rectifyConfirming.set(true);
  }

  protected cancelRectify(): void {
    this.rectifyConfirming.set(false);
  }

  protected async confirmRectify(reason: string): Promise<void> {
    const target = this.detail();
    const field = this.rectifyField();
    this.rectifyConfirming.set(false);
    if (!target || field === '' || this.working()) return;
    this.working.set(true);
    try {
      const trimmed = this.rectifyValue().trim();
      const changes: CitizenRectifyInput = field === 'middleName' && trimmed === ''
        ? { middleName: null }
        : { [field]: trimmed };
      const result = await this.api.rectify(target.id, reason, changes);
      if (result.kind === 'done') {
        this.toast.success('The correction was saved.');
        this.rectifyField.set('');
        this.rectifyValue.set('');
        await this.reloadDetail();
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
    } finally {
      this.working.set(false);
    }
  }

  // ── Erasure (two-step confirm + a request reference) ───────────────

  protected readonly eraseReferenceValid = computed(() => this.eraseReference().trim().length > 0);

  protected startErase(): void {
    if (this.eraseReferenceValid()) this.eraseStep.set(1);
  }

  protected cancelErase(): void {
    this.eraseStep.set(0);
  }

  /** Step 1: collects the reason, then advances to a final, no-going-back confirmation rather than erasing immediately. */
  protected onEraseStep1Confirmed(reason: string): void {
    this.pendingEraseReason = reason;
    this.eraseStep.set(2);
  }

  protected async onEraseStep2Confirmed(): Promise<void> {
    const target = this.detail();
    const reference = this.eraseReference().trim();
    this.eraseStep.set(0);
    if (!target || this.working()) return;
    this.working.set(true);
    try {
      const result = await this.api.erase(target.id, this.pendingEraseReason, reference);
      if (result.kind === 'done') {
        this.toast.success('The erasure was recorded. This account no longer appears in the register.');
        this.router.navigateByUrl('/citizens');
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
    } finally {
      this.working.set(false);
    }
  }

  // ── Account verification (migration 067) ───────────────────────────

  /**
   * Fetches each side of the ID the server says it holds — Bearer-
   * authenticated, then shown from an object URL, the route
   * `ApplicantPhotoService` takes to the profile photo. Every detail load
   * fetches again rather than keeping a URL for an image the citizen may have
   * replaced since (a resubmission replaces both sides).
   */
  private async loadIdImages(detail: CitizenDetail): Promise<void> {
    const token = ++this.idImageToken;
    this.releaseIdImages();
    const v = detail.verification;
    if (!v || (!v.hasFront && !v.hasBack)) return;
    this.idImages.set({ ...NO_ID_IMAGES, loading: true });
    const [front, back] = await Promise.all([
      v.hasFront ? this.api.verificationImage(detail.id, 'front') : Promise.resolve(null),
      v.hasBack ? this.api.verificationImage(detail.id, 'back') : Promise.resolve(null),
    ]);
    // Superseded while in flight (another citizen opened, or a reload): the
    // blobs are dropped before they ever become URLs, so nothing leaks.
    if (token !== this.idImageToken) return;
    this.idImages.set({
      front: front ? URL.createObjectURL(front) : null,
      back: back ? URL.createObjectURL(back) : null,
      loading: false,
      failed: (v.hasFront && !front) || (v.hasBack && !back),
    });
  }

  private releaseIdImages(): void {
    const { front, back } = this.idImages();
    if (front) URL.revokeObjectURL(front);
    if (back) URL.revokeObjectURL(back);
    this.idImages.set(NO_ID_IMAGES);
    this.enlargedId.set(null);
  }

  protected enlargeId(side: 'front' | 'back'): void {
    const url = this.idImages()[side];
    if (url) this.enlargedId.set({ url, label: side === 'front' ? 'Front of the ID' : 'Back of the ID' });
  }

  protected closeEnlargedId(): void {
    this.enlargedId.set(null);
  }

  /**
   * Verifies the account — from the ID that was sent, or in person from one
   * shown at the counter. The note is optional. Afterwards the detail is read
   * again, so the chip, the decider and the note are the server's; the list
   * and its "waiting" count are read fresh when the officer goes back to them
   * (a separate route, so a separate load).
   */
  protected async confirmVerify(note: string): Promise<void> {
    const target = this.verifyTarget();
    this.verifyTarget.set(null);
    if (!target || this.working()) return;
    this.working.set(true);
    try {
      const result = await this.api.verify(target.id, note.trim() || null);
      if (result.kind === 'done') {
        this.toast.success(`${target.firstName} ${target.lastName}’s account is verified. They can file applications now.`);
        await this.reloadDetail();
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
      // Refused is usually a colleague deciding first (409): show what stands now.
      if (result.kind === 'refused') await this.reloadDetail();
    } finally {
      this.working.set(false);
    }
  }

  /** Returns the ID with the reason, which the citizen reads word for word, and they upload again. */
  protected async confirmReturn(reason: string): Promise<void> {
    const target = this.returnTarget();
    this.returnTarget.set(null);
    if (!target || this.working()) return;
    this.working.set(true);
    try {
      const result = await this.api.rejectVerification(target.id, reason.trim());
      if (result.kind === 'done') {
        this.toast.success(`The ID was returned to ${target.firstName} ${target.lastName}, with your reason. They can upload one again.`);
        await this.reloadDetail();
        return;
      }
      this.toast.error(this.actionFailureMessage(result));
      if (result.kind === 'refused') await this.reloadDetail();
    } finally {
      this.working.set(false);
    }
  }

  private actionFailureMessage(result: { kind: string; message?: string }): string {
    if (result.kind === 'refused' || result.kind === 'failed') return result.message ?? 'The request was refused.';
    if (result.kind === 'forbidden') return 'Your account does not hold permission to do this.';
    if (result.kind === 'not-found') return 'This citizen account could not be found. It may have just been erased.';
    if (result.kind === 'unavailable') return 'This deployment cannot perform this action yet.';
    return 'Something went wrong. Please try again.';
  }
}
