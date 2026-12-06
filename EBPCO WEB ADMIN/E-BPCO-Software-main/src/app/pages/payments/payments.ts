import { applicantLabel, businessNameOf } from '../../core/domain/applicant-label';
import { formatDate, formatDateTime, manilaDay } from '../../core/format/date';
import { formatCount, formatPeso, parsePeso } from '../../core/format/money';
import { plural } from '../../core/format/plural';
import { statusLabel, statusTone } from '../../core/status/status-map';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ListDatePipe } from '../../shared/utils/list-date.pipe';
import { OverlayModule } from '@angular/cdk/overlay';
import { Router } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { sniffContentType } from '../applications/applications';
import { Topbar } from '../../shared/topbar/topbar';
import { Icon } from '../../shared/icon/icon';
import { Avatar } from '../../shared/avatar/avatar';
import { Pagination } from '../../shared/pagination/pagination';
import { ConfirmDialog } from '../../shared/confirm-dialog/confirm-dialog';
import { ToastService } from '../../shared/toast/toast.service';
import { downloadCsv } from '../../shared/utils/export-csv';
import { ApplicationStore } from '../../core/domain/application-store';
import { PaymentConfigStore } from '../../core/domain/payment-config-store';
import {
  DEFAULT_BANK_INFO, GCASH_CONFIG_LABEL, GCASH_TEST_MODE_NOTE, OfficeBankInfo,
} from '../../core/domain/payment-config.model';
import {
  GCASH_METHOD, gcashPaymentLine, isGcashTestPayment, isOnsitePlaceholder, paymentMethodText, paymentReferenceText,
} from '../../core/domain/payment.model';
import { PayrollStore } from '../../core/domain/payroll-store';
import { PayrollStaffMember } from '../../core/domain/payroll.model';
import { SessionService } from '../../core/session/session.service';
import { ACTION_PERMISSIONS } from '../../core/session/permissions';
import { NavigationHistory } from '../../core/session/navigation-history';
import {
  StaffApplicationsApi,
  type ApplicationPaymentRow,
  type ApplicationOrderOfPayment,
} from '../../core/api/staff-applications.api';
import {
  StaffPaymentsApi,
  Assessment,
  AssessmentStatus,
  FeeLine,
  FEE_LINES,
  PaymentQueueRow,
  PaymentStatus,
} from '../../core/api/staff-payments.api';
import {
  StaffFeeConfigApi,
  FeeSchedule,
  PaymentMethodConfig,
} from '../../core/api/staff-fee-config.api';
import { QueueLoadNotice } from '../../shared/queue-load-notice/queue-load-notice';
import { DocumentPreview } from '../../shared/document-preview/document-preview';
import { ApplicantPhotoService } from '../../shared/avatar/applicant-photo.service';
import { onTick } from '../../core/session/live-refresh';
import { workStateFor } from '../../core/domain/teams';
import { officialReceiptProblem } from '../../core/domain/official-receipt';
import { FeeScheduleEditor } from './fee-schedule/fee-schedule-editor';
import { FeeScheduleTable } from './fee-schedule/fee-schedule-table';
import { LINE_LABELS } from './fee-schedule/fee-schedule-model';

type PaymentsTab = 'transactions' | 'fee-schedule' | 'configuration';
type ConfigSubTab = 'payment-methods' | 'bank-information' | 'payroll';

/**
 * What any payment row on this page may carry beyond its stored status: the
 * queue row has all of it; the application detail's own payment list (the
 * Assessment Workspace) has none yet, so it borrows the queue's copy.
 */
interface PaymentFacts {
  readonly id: string;
  readonly status: string;
  readonly displayStatus?: string | null;
  readonly paidOn?: string | null;
  readonly bankReference?: string | null;
}

interface PaymentRow {
  readonly payment: PaymentQueueRow;
  /** The display name, "Juan S. Dela Cruz Jr.". */
  readonly applicant: string;
  /** The sorted name, "Dela Cruz, Juan S. Jr.": what the export carries (API change 5). */
  readonly applicantSort: string;
  readonly applicantHasPhoto: boolean;
  readonly businessName: string;
  readonly permitType: string;
}

/**
 * Payments, against the real backend.
 *
 * ── Why this page has no browsable "Assessments" list ────────────────────
 *
 * There is no such endpoint. An assessment lives entirely inside one
 * application — opened, edited, submitted, approved and issued from THAT
 * application's own record — and the server has no route that lists every
 * assessment across every application the way `GET /staff/evaluations` lists
 * every evaluation. Applications' own detail header links here with
 * `?applicationId=`, exactly the way it already links to Evaluations, and
 * this page opens straight into that one application's Assessment Workspace.
 *
 * ── The real model, not the one this page used to show ──────────────────
 *
 * Six fixed lines (`FEE_LINES`), flat pesos each, no bracket/percentage/
 * per-unit catalog. No partial payment — one payment settles an Order of
 * Payment's total exactly, or it is refused. Verifying a payment and
 * recording its Official Receipt number are the SAME call; there is no
 * separate "attach OR" step. An onsite payment is recorded already Paid and
 * verified in one call; only a bank-transfer proof (submitted by the
 * applicant, never by staff — see `StaffPaymentsApi.recordOnsitePayment`'s
 * own doc comment) goes through a later verify()/reject().
 */
type AdjustType = 'Void' | 'Reverse' | 'Refund';

/** An application from here on has its permit: payments on it can no longer be undone. */
const PERMIT_ISSUED_STATUSES: ReadonlySet<string> = new Set([
  'Permit Generated', 'Ready for Release', 'Out for Delivery', 'Released', 'Completed',
]);

/** An assessment the server lets an officer withdraw: open, not yet issued as an Order. */
const WITHDRAWABLE_STATUSES: ReadonlySet<AssessmentStatus> = new Set<AssessmentStatus>(['Draft', 'Submitted', 'Approved']);

/** The server's own bounds on a withdrawal reason (`withdrawShape`, staff-assessments.controller.ts). */
const WITHDRAW_REASON_MIN = 10;
const WITHDRAW_REASON_MAX = 2000;

@Component({
  selector: 'app-payments',
  imports: [
    QueueLoadNotice,
    Topbar,
    Icon,
    Avatar,
    Pagination,
    FormsModule,
    ConfirmDialog,
    OverlayModule,
    DocumentPreview,
    FeeScheduleEditor,
    FeeScheduleTable,
    ListDatePipe,
  ],
  templateUrl: './payments.html',
  styleUrl: './payments.scss',
})
export class Payments {
  /** "Applying as": the business, or "Private individual" (design review, 4 Nov 2026). */
  protected readonly applicantLabel = applicantLabel;
  private readonly store = inject(ApplicationStore);
  private readonly applicationsApi = inject(StaffApplicationsApi);
  protected readonly paymentsApi = inject(StaffPaymentsApi);
  protected readonly feeConfigApi = inject(StaffFeeConfigApi);
  protected readonly paymentConfig = inject(PaymentConfigStore);
  protected readonly payrollStore = inject(PayrollStore);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly history = inject(NavigationHistory);
  private readonly toast = inject(ToastService);
  protected readonly photos = inject(ApplicantPhotoService);

  /** Bound to the `?applicationId=` query param — Applications' own detail header links straight to one application's Assessment Workspace here, the same way it already links to Evaluations. */
  readonly applicationId = input<string>();

  /** Bound to the `?tab=` query param — Permit Release's "View Fee Schedule" link deep-links here. Only a recognized tab key is honored; anything else is ignored rather than erroring. */
  readonly tab = input<string>();

  constructor() {
    effect(() => {
      const id = this.applicationId();
      if (id) untracked(() => this.loadWorkspace(id));
    });
    effect(() => {
      const requested = this.tab();
      if (requested === 'transactions' || requested === 'fee-schedule' || requested === 'configuration') {
        untracked(() => this.activeTab.set(requested));
      }
    });
  }

  /** The house peso, date and count formats (core/format): "₱1,234.00", "Nov 4, 2026", "1,234". */
  protected readonly formatPeso = formatPeso;
  protected readonly formatDate = formatDate;
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatCount = formatCount;
  /** Status chips read their label and colour from the one status map (GET /public/status-map). */
  protected readonly statusLabel = statusLabel;
  protected readonly statusTone = statusTone;
  protected readonly feeLines = FEE_LINES;
  protected lineLabel(line: FeeLine): string {
    return LINE_LABELS[line];
  }

  /** A line's amount as saved ("₱1,200.00"); the draft holds what the server last sent. */
  protected lineAmountText(line: FeeLine): string {
    return formatPeso(parsePeso(this.lineDrafts[line].amount));
  }

  // ---- What a payment row reads (standards round, 6 Dec 2026) --------------

  /**
   * The queue's copy of each payment, by id. The application detail behind the
   * Assessment Workspace does not send `displayStatus`, `paidOn` or
   * `bankReference` yet; the queue does, so a workspace row borrows them.
   */
  private readonly queueRowById = computed(() => new Map(this.queueRows().map((row) => [row.id, row])));

  private factsOf(payment: PaymentFacts): PaymentFacts {
    const queued = this.queueRowById().get(payment.id);
    // Only a copy that agrees on the stored status: a queue read from before
    // the latest change must not lend an old "Rejected".
    return queued && queued.status === payment.status ? queued : payment;
  }

  /**
   * The status a payment READS (ED-34, API change 3): "Rejected" for a
   * rejected proof the server keeps as "Not Yet Available". Filtering and the
   * action rules stay on the stored `status`; an older server sends no
   * `displayStatus`, and the stored status is shown.
   */
  protected paymentStatusKey(payment: PaymentFacts): string {
    return payment.displayStatus ?? this.factsOf(payment).displayStatus ?? payment.status;
  }

  protected paymentStatusLabel(payment: PaymentFacts): string {
    return statusLabel('payment', this.paymentStatusKey(payment));
  }

  protected paymentStatusTone(payment: PaymentFacts): string {
    return statusTone('payment', this.paymentStatusKey(payment));
  }

  /** "Date paid": the day the citizen says they paid (owner decision ED-25), "—" when not on record. */
  protected paidOnText(payment: PaymentFacts): string {
    return formatDate(payment.paidOn ?? this.factsOf(payment).paidOn);
  }

  /** "Bank reference": the bank's own reference for a transfer (owner decision ED-30); null when none was given. */
  protected bankReferenceOf(payment: PaymentFacts): string | null {
    const reference = payment.bankReference ?? this.factsOf(payment).bankReference;
    return reference?.trim() || null;
  }

  // ---- Permissions ---------------------------------------------------------

  protected readonly canConfigurePayments = computed(() => {
    const role = this.session.authority();
    return !!role && ACTION_PERMISSIONS.configurePayments(role);
  });
  protected readonly canEditAssessment = computed(() => {
    const role = this.session.authority();
    return !!role && ACTION_PERMISSIONS.editAssessment(role);
  });
  protected readonly canApproveAssessment = computed(() => {
    const role = this.session.authority();
    return !!role && ACTION_PERMISSIONS.approveAssessment(role);
  });
  protected readonly canRecordPayment = computed(() => {
    const role = this.session.authority();
    return !!role && ACTION_PERMISSIONS.recordPayment(role);
  });
  /**
   * Whether the signed-in officer drafted or submitted this assessment. They may
   * not approve it (the server refuses a self-approval), so Approve is not
   * offered to them.
   */
  protected preparedByMe(assessment: { createdBy: string; submittedBy: string | null }): boolean {
    const me = this.session.accountId();
    return me !== null && (assessment.createdBy === me || assessment.submittedBy === me);
  }

  /**
   * Whether this officer may work on the open application's assessment now:
   * the team/step rule the server applies to every assessment act (`StepGuard`
   * — the Assessment team's step; once assigned, the assignee or the team
   * lead; a super admin always), mirrored by `workStateFor`. Left to the
   * server, which still decides: an application not in this officer's loaded
   * list, a server that sent no responsibility, and one at nobody's step (the
   * applicant's, or closed), where the server's rule lets an act through.
   */
  protected readonly mayWorkOnWorkspace = computed(() => {
    const responsibility = this.workspaceApp()?.responsibility;
    if (!responsibility || responsibility.team === null) return true;
    return workStateFor(responsibility, this.session.worker()).canWork;
  });

  /**
   * Withdraw (ebpco-api 3f21cd3, 18 Nov 2026): an open assessment — Draft,
   * Submitted or Approved, never Issued — by an assessor who may work on it.
   * Either officer may: the one who prepared it, or the lead who found the
   * problem while reviewing it.
   */
  protected readonly canWithdrawAssessment = computed(() => {
    const assessment = this.workspaceAssessment();
    return (
      !!assessment &&
      WITHDRAWABLE_STATUSES.has(assessment.status) &&
      this.canEditAssessment() &&
      this.mayWorkOnWorkspace()
    );
  });

  protected readonly canVerifyPayment = computed(() => {
    const role = this.session.authority();
    return !!role && ACTION_PERMISSIONS.verifyPayment(role);
  });
  protected readonly canAdjustPayment = computed(() => {
    const role = this.session.authority();
    return !!role && ACTION_PERMISSIONS.adjustPayment(role);
  });

  // ---- Tabs ------------------------------------------------------------

  protected readonly tabs: { key: PaymentsTab; label: string; icon: string }[] = [
    { key: 'transactions', label: 'Payment queue', icon: 'wallet' },
    { key: 'fee-schedule', label: 'Fee schedule', icon: 'grid' },
    { key: 'configuration', label: 'Configuration', icon: 'settings' },
  ];

  protected readonly visibleTabs = computed(() =>
    this.tabs.filter((t) => t.key !== 'configuration' || this.canConfigurePayments()),
  );

  protected readonly activeTab = signal<PaymentsTab>('transactions');

  protected selectTab(tab: PaymentsTab): void {
    if (tab === 'configuration' && !this.canConfigurePayments()) return;
    this.activeTab.set(tab);
    this.page.set(1);
  }

  protected readonly page = signal(1);
  protected readonly pageSize = 10;
  protected readonly searchTerm = signal('');

  protected onSearchChange(): void {
    this.page.set(1);
  }

  /**
   * Who paid and for what. Read from the payment row first: the server sends
   * the citizen and business on it, while the application list only holds
   * applications this officer may read, and the first 100 of those. A cashier
   * could once read no Completed application, so every finished payment read
   * "—" / "Not provided"; the row does not depend on the list either way.
   */
  private applicationLabel(payment: PaymentQueueRow): Omit<PaymentRow, 'payment'> {
    const ctx = this.store.getApplicationContext(payment.applicationId);
    const applicant = payment.applicantName || ctx?.applicant || '—';
    return {
      applicant,
      // An older server sends no sorted name: the display name stands in.
      applicantSort: payment.applicantNameSort?.trim() || applicant,
      applicantHasPhoto: payment.applicantHasPhoto ?? ctx?.applicantHasPhoto ?? false,
      businessName: applicantLabel({ businessName: businessNameOf(payment.businessName) ?? ctx?.businessLabel }),
      permitType: ctx?.permitType ?? '—',
    };
  }

  // ============================================================
  // Assessment Workspace — one application at a time (?applicationId=)
  // ============================================================

  protected readonly workspaceApp = computed(() => {
    const id = this.applicationId();
    return id ? this.store.getById(id) : undefined;
  });

  protected readonly workspaceLoading = signal(false);
  protected readonly workspaceWorking = signal(false);
  protected readonly workspaceError = signal<string | null>(null);
  protected readonly workspaceAssessment = signal<Assessment | null>(null);
  protected readonly workspaceOrder = signal<ApplicationOrderOfPayment | null>(null);
  protected readonly workspacePayments = signal<readonly ApplicationPaymentRow[]>([]);

  /**
   * The one in-progress (Draft/Submitted/Approved) assessment id THIS
   * session has drafted or touched, per application — an optimization only.
   * `loadWorkspace` no longer depends on it to find an existing assessment
   * (it now asks the server directly via `getOpenAssessment`, which is what
   * lets a second officer — the normal case for approval, since the drafter
   * may not approve their own work — find and act on an assessment they
   * never personally opened). This map still exists so `startAssessment`'s
   * `already-open` branch can immediately show what was just drafted in
   * this same call without a second round trip.
   */
  private readonly knownAssessmentId = new Map<string, string>();

  /**
   * The editable draft for each of the six lines, kept as a plain mutable
   * object rather than a signal — the same reasoning as `application-intake.
   * ts`'s form state: this binds to `ngModel` across six rows, and nothing
   * here needs to be reactively derived FROM. Reset from the server's own
   * values every time an assessment is loaded or one line is saved, so an
   * unsaved edit to a DIFFERENT line is never silently discarded by that
   * save's response.
   */
  protected lineDrafts: Record<FeeLine, { amount: string; basis: string; included: boolean }> =
    this.emptyLineDrafts();

  private emptyLineDrafts(): Record<FeeLine, { amount: string; basis: string; included: boolean }> {
    return {
      filing: { amount: '0.00', basis: '', included: true },
      processing: { amount: '0.00', basis: '', included: true },
      architectural: { amount: '0.00', basis: '', included: true },
      structural: { amount: '0.00', basis: '', included: true },
      electrical: { amount: '0.00', basis: '', included: true },
      others: { amount: '0.00', basis: '', included: true },
    };
  }

  /**
   * Moves on every load and every assessment this screen is given, so a quiet
   * refresh that started before either knows its answer is older than the
   * screen and drops it.
   */
  private workspaceStamp = 0;

  private setWorkspaceAssessment(assessment: Assessment | null): void {
    this.workspaceStamp += 1;
    this.workspaceAssessment.set(assessment);
    const drafts = this.emptyLineDrafts();
    if (assessment) {
      for (const line of assessment.lines) {
        drafts[line.line] = {
          amount: (line.amountCentavos / 100).toFixed(2),
          basis: line.basis,
          included: line.included,
        };
      }
    }
    this.lineDrafts = drafts;
  }

  private async loadWorkspace(applicationId: string): Promise<void> {
    this.workspaceLoading.set(true);
    this.workspaceError.set(null);
    this.setWorkspaceAssessment(null);
    this.workspaceOrder.set(null);
    this.workspacePayments.set([]);
    try {
      const detail = await this.applicationsApi.detail(applicationId);
      if (detail.kind === 'ok') {
        this.workspaceOrder.set(detail.detail.orderOfPayment);
        this.workspacePayments.set(detail.detail.payments);
      } else if (detail.kind === 'failed') {
        this.workspaceError.set(detail.message);
      }

      const open = await this.paymentsApi.getOpenAssessment(applicationId);
      if (open.kind === 'ok' && open.assessment) {
        this.knownAssessmentId.set(applicationId, open.assessment.id);
        this.setWorkspaceAssessment(open.assessment);
      } else {
        this.knownAssessmentId.delete(applicationId);
      }
    } finally {
      this.workspaceLoading.set(false);
    }
  }

  /**
   * The open workspace follows the portal's pulse (LiveRefresh) on the
   * payments topic — assessments, their lines, Orders and payments — so
   * another officer's submit, approval, withdrawal or Order shows here within
   * a second, without a reload. Skipped while a load or this officer's own
   * action is running; that action's own change brings the next pulse.
   */
  private readonly followWorkspace = onTick(() => {
    const id = this.applicationId();
    if (id && !this.workspaceLoading() && !this.workspaceWorking()) void this.refreshWorkspaceQuietly(id);
  }, ['payments']);

  private async refreshWorkspaceQuietly(applicationId: string): Promise<void> {
    const stamp = this.workspaceStamp;
    const [detail, open] = await Promise.all([
      this.applicationsApi.detail(applicationId),
      this.paymentsApi.getOpenAssessment(applicationId),
    ]);
    // Navigated away, reloaded, or changed by this officer meanwhile: the
    // answer is older than the screen. A failed read leaves the screen as it is.
    if (
      stamp !== this.workspaceStamp || this.applicationId() !== applicationId ||
      this.workspaceLoading() || this.workspaceWorking()
    ) return;
    if (detail.kind === 'ok') {
      this.workspaceOrder.set(detail.detail.orderOfPayment);
      this.workspacePayments.set(detail.detail.payments);
    }
    if (open.kind !== 'ok') return;
    const before = this.workspaceAssessment();
    const after = open.assessment;
    // Unchanged on the server: the line editor stays as it is, unsaved edits included.
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    // An open assessment that is gone with no Order in its place was withdrawn.
    if (before && !after && detail.kind === 'ok' && detail.detail.orderOfPayment === null) {
      this.withdrawnFor.set(applicationId);
    }
    if (after) this.knownAssessmentId.set(applicationId, after.id);
    else this.knownAssessmentId.delete(applicationId);
    this.setWorkspaceAssessment(after);
  }

  protected backFromWorkspace(): void {
    const id = this.applicationId();
    if (id) this.history.back(`/applications/${id}`);
  }

  protected async startAssessment(): Promise<void> {
    const id = this.applicationId();
    if (!id || !this.canEditAssessment()) return;
    this.workspaceWorking.set(true);
    try {
      const result = await this.paymentsApi.draftAssessment(id);
      if (result.kind === 'done') {
        this.knownAssessmentId.set(id, result.assessment.id);
        this.setWorkspaceAssessment(result.assessment);
        this.toast.success('Assessment drafted from the fee schedule in force today.');
        return;
      }
      // `already-open` lands here too — a race between this workspace's own
      // load and someone else drafting one in between. Fetch and show the
      // real one rather than leaving the officer looking at a toast and a
      // "Start Assessment" button that would just fail the same way again.
      if (result.kind === 'refused' && result.message.includes('already')) {
        const open = await this.paymentsApi.getOpenAssessment(id);
        if (open.kind === 'ok' && open.assessment) {
          this.knownAssessmentId.set(id, open.assessment.id);
          this.setWorkspaceAssessment(open.assessment);
          return;
        }
      }
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot draft assessments yet.' : result.message,
      );
    } finally {
      this.workspaceWorking.set(false);
    }
  }

  protected async saveLine(line: FeeLine): Promise<void> {
    const assessment = this.workspaceAssessment();
    if (!assessment || !this.canEditAssessment()) return;
    const draft = this.lineDrafts[line];
    // The one amount parser (ED-28): a cleared box is not 0, and 3 or more
    // decimals are refused rather than rounded, the same rule as the fee
    // schedule. The number box hands over a number, or null when cleared.
    const amountCentavos = parsePeso(draft.amount);
    if (amountCentavos === null) {
      this.toast.error(
        `Enter the ${this.lineLabel(line)} in pesos, with no more than 2 decimals, like 500 or 1200.50. ` +
          'Type 0 if nothing is charged.',
      );
      return;
    }
    this.workspaceWorking.set(true);
    try {
      const result = await this.paymentsApi.setAssessmentLine(assessment.id, line, {
        amountCentavos,
        included: draft.included,
        basis: draft.basis.trim(),
      });
      if (result.kind === 'done') {
        this.setWorkspaceAssessment(result.assessment);
        this.toast.success(`${this.lineLabel(line)} updated.`);
        return;
      }
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot edit assessment lines yet.' : result.message,
      );
    } finally {
      this.workspaceWorking.set(false);
    }
  }

  protected async submitAssessment(): Promise<void> {
    const assessment = this.workspaceAssessment();
    if (!assessment || !this.canEditAssessment()) return;
    this.workspaceWorking.set(true);
    try {
      const result = await this.paymentsApi.submitAssessment(assessment.id);
      if (result.kind === 'done') {
        this.setWorkspaceAssessment(result.assessment);
        this.toast.success('Assessment submitted for approval.');
        return;
      }
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot submit assessments yet.' : result.message,
      );
    } finally {
      this.workspaceWorking.set(false);
    }
  }

  protected async approveWorkspaceAssessment(): Promise<void> {
    const assessment = this.workspaceAssessment();
    if (!assessment || !this.canApproveAssessment()) return;
    this.workspaceWorking.set(true);
    try {
      const result = await this.paymentsApi.approveAssessment(assessment.id);
      if (result.kind === 'done') {
        this.setWorkspaceAssessment(result.assessment);
        this.toast.success('Assessment approved.');
        return;
      }
      // Self-approval surfaces here as the server's own wording — the same
      // account drafted or submitted it, and a DIFFERENT officer has to
      // approve it instead.
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot approve assessments yet.' : result.message,
      );
    } finally {
      this.workspaceWorking.set(false);
    }
  }

  // ---- Withdrawing an open assessment -----------------------------------
  // A wrong figure on a Submitted or Approved assessment could only go
  // forward before: approved by an officer who knew it was wrong, issued, and
  // corrected by a revision afterwards. Withdrawing it keeps it on record as
  // Withdrawn and frees the application for a corrected draft.

  /** The assessment the Withdraw dialog is open for; null when it is closed. */
  protected readonly withdrawTarget = signal<Assessment | null>(null);
  /** The application whose assessment this officer has just withdrawn, so its empty state says so. */
  protected readonly withdrawnFor = signal<string | null>(null);

  protected openWithdraw(): void {
    const assessment = this.workspaceAssessment();
    if (!assessment || !this.canWithdrawAssessment()) return;
    this.withdrawTarget.set(assessment);
  }

  protected cancelWithdraw(): void {
    this.withdrawTarget.set(null);
  }

  protected withdrawMessage(assessment: Assessment): string {
    return (
      `This ${statusLabel('assessment', assessment.status)} assessment (${formatPeso(assessment.totalCentavos)}) is kept on record as Withdrawn, ` +
      'with your reason and your name. It no longer counts, and a new assessment can be drafted for this application.'
    );
  }

  protected async confirmWithdraw(reason: string): Promise<void> {
    const assessment = this.withdrawTarget();
    const appId = this.applicationId();
    this.withdrawTarget.set(null);
    if (!assessment || !appId) return;
    const trimmed = reason.trim();
    if (trimmed.length < WITHDRAW_REASON_MIN || trimmed.length > WITHDRAW_REASON_MAX) {
      this.toast.error('State why the assessment is being withdrawn: at least 10 characters, and no more than 2,000.');
      return;
    }
    this.workspaceWorking.set(true);
    try {
      const result = await this.paymentsApi.withdrawAssessment(assessment.id, trimmed);
      if (result.kind === 'done') {
        this.knownAssessmentId.delete(appId);
        this.toast.success('Assessment withdrawn. It is kept on record; a new one can be drafted.');
        await this.loadWorkspace(appId);
        this.withdrawnFor.set(appId);
        return;
      }
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot withdraw assessments yet.' : result.message,
      );
      // Issued or withdrawn by another officer in the meantime: show where it
      // stands now rather than the assessment the refusal was about.
      if (result.kind === 'refused') await this.loadWorkspace(appId);
    } finally {
      this.workspaceWorking.set(false);
    }
  }

  /**
   * The date the applicant must pay by, printed on the Order (QA TC-05,
   * 2026-10-03: every Order read "Due Date: —"). The assessor sets it as the
   * Order is issued; the office's own deadline, so nothing is prefilled.
   */
  protected orderDueDate = '';
  protected readonly tomorrowIso = (() => {
    return manilaDay(new Date(Date.now() + 86_400_000));
  })();

  protected async issueOrder(): Promise<void> {
    const assessment = this.workspaceAssessment();
    const appId = this.applicationId();
    if (!assessment || !appId || !this.canApproveAssessment()) return;
    if (!this.orderDueDate || this.orderDueDate < this.tomorrowIso) {
      this.toast.error('Set the date the applicant must pay by. It must be after today.');
      return;
    }
    this.workspaceWorking.set(true);
    try {
      const result = await this.paymentsApi.issueOrderOfPayment(appId, { dueDate: this.orderDueDate });
      if (result.kind === 'done') {
        // The server makes `Under Evaluation -> Assessed` itself as part of
        // issuing the Order (the Order is what "Assessed" means) and reports
        // where the application now stands. Before this, nothing did: every
        // stage passed, a real Order in force, and the application still
        // read "Under Evaluation" everywhere until an officer found "Send to
        // Assessed" in a menu — found live. The fallback below is for an
        // older server that does not report a status, or a refused move;
        // against the current server it never runs.
        let status = result.lifecycleStatus ?? null;
        if (status !== 'Assessed') {
          const moved = await this.applicationsApi.transition(appId, 'Assessed');
          if (moved.kind === 'done') status = moved.status;
        }
        this.toast.success(
          status === 'Assessed'
            ? `Order of Payment ${result.number} issued — the application is now Assessed and the applicant has been notified.`
            : `Order of Payment ${result.number} issued, but the application could not be moved to Assessed. Check its status.`,
        );
        this.knownAssessmentId.delete(appId);
        this.orderDueDate = '';
        await this.loadWorkspace(appId);
        return;
      }
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot issue an Order of Payment yet.' : result.message,
      );
    } finally {
      this.workspaceWorking.set(false);
    }
  }

  // ---- Recording an onsite payment against the issued Order --------------
  // No partial payment exists server-side: the amount must equal the
  // Order's total exactly, so this form has nothing to compute — only an OR
  // number to key in. There is no way for staff to originate a bank-transfer
  // payment on an applicant's behalf (see StaffPaymentsApi's own doc
  // comment) — a bank-transfer proof only ever arrives already submitted,
  // and shows up in `workspacePayments` for staff to verify/reject.

  protected readonly showPaymentForm = signal(false);
  protected paymentForm = { officialReceiptNumber: '' };

  protected openPaymentForm(): void {
    if (!this.canRecordPayment()) {
      this.toast.error("You don't have permission to record a payment.");
      return;
    }
    this.paymentForm = { officialReceiptNumber: '' };
    this.showPaymentForm.set(true);
  }

  protected cancelPaymentForm(): void {
    this.showPaymentForm.set(false);
  }

  protected async submitPaymentForm(): Promise<void> {
    const appId = this.applicationId();
    const order = this.workspaceOrder();
    if (!appId || !order || !this.canRecordPayment()) return;
    const receiptProblem = officialReceiptProblem(this.paymentForm.officialReceiptNumber);
    if (receiptProblem !== null) {
      this.toast.error(receiptProblem);
      return;
    }
    if (!this.paymentForm.officialReceiptNumber.trim()) {
      this.toast.error('Enter the Official Receipt number.');
      return;
    }
    this.workspaceWorking.set(true);
    try {
      const result = await this.paymentsApi.recordOnsitePayment(appId, {
        officialReceiptNumber: this.paymentForm.officialReceiptNumber.trim(),
        amountCentavos: order.totalCentavos,
      });
      if (result.kind === 'done') {
        this.toast.success('Onsite payment recorded and verified.');
        this.showPaymentForm.set(false);
        await this.loadWorkspace(appId);
        return;
      }
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot record onsite payments yet.' : result.message,
      );
    } finally {
      this.workspaceWorking.set(false);
    }
  }

  /** Adapts one row of the Assessment Workspace's own payment list (`ApplicationPaymentRow`, from the application detail) into the shape `openVerify`/`openReject`/`openAdjust`/`openCorrectReceipt` expect (`PaymentQueueRow`, from the global queue) — same underlying `payments` table row, two different read shapes, one set of write actions. */
  protected toQueueRow(payment: ApplicationPaymentRow, applicationId: string): PaymentQueueRow {
    const app = this.workspaceApp();
    return {
      id: payment.id,
      applicationId,
      applicationReference: app?.referenceNumber ?? applicationId,
      referenceNumber: payment.referenceNumber,
      applicantName: app?.applicant ?? '—',
      amountCentavos: payment.amountCentavos,
      method: payment.method,
      status: payment.status,
      submittedAt: payment.submittedAt,
      officialReceiptNumber: payment.officialReceiptNumber,
      proofDocumentId: payment.proofDocumentId,
    };
  }

  // ============================================================
  // Payment Queue tab — GET /staff/payments (real bulk endpoint)
  // ============================================================

  // Defaults to 'All', not 'Pending Verification': an officer landing here
  // after recording an Onsite payment (already 'Paid', never passes through
  // verification) found it simply missing, with nothing on screen to say the
  // queue was filtered rather than empty.
  protected readonly queueStatusFilter = signal<PaymentStatus | 'All'>('All');
  protected readonly queueStatusOptions: (PaymentStatus | 'All')[] = [
    'All',
    'Pending Verification',
    'Paid',
    'Not Yet Available',
    'Overdue',
  ];
  protected readonly queueLoading = signal(false);
  protected readonly queueUnavailable = signal(false);
  protected readonly queueError = signal<string | null>(null);
  protected readonly queueRows = signal<readonly PaymentQueueRow[]>([]);

  // ---- GCash (server migration 071) ------------------------------------------
  /** "Paid through GCash (test mode) · ref GC-TEST-…" for a GCash payment; null otherwise. */
  protected gcashLine(payment: { method: string; referenceNumber: string }): string | null {
    return gcashPaymentLine(payment.method, payment.referenceNumber);
  }

  /** The method under a list row's reference ("GCash (test mode)" for a test checkout). */
  protected methodText(payment: { method: string; referenceNumber: string }): string {
    return paymentMethodText(payment.method, payment.referenceNumber);
  }

  /** The reference as the Cashier reads it: "Onsite · OR no. at verification", never "ONSITE-<ms>". */
  protected referenceText(payment: { referenceNumber: string; officialReceiptNumber?: string | null }): string {
    return paymentReferenceText(payment.referenceNumber, payment.officialReceiptNumber);
  }

  /** The detail's title: "Payment GC-…", or "Onsite payment" for one with only the stand-in reference. */
  protected paymentTitle(payment: { referenceNumber: string }): string {
    return isOnsitePlaceholder(payment.referenceNumber) ? 'Onsite payment' : `Payment ${payment.referenceNumber}`;
  }

  /** A payment made on the GCash test checkout: its method shows a "Test mode" chip. */
  protected gcashTestMode(payment: { method: string; referenceNumber: string }): boolean {
    return isGcashTestPayment(payment.method, payment.referenceNumber);
  }

  /** What the verify dialog says it confirms; a GCash payment says so once, with its test mode and reference. */
  protected verifyMessage(payment: PaymentQueueRow): string {
    const amount = formatPeso(payment.amountCentavos);
    if (payment.method === GCASH_METHOD) {
      const test = this.gcashTestMode(payment) ? ' (test mode)' : '';
      const ref = payment.referenceNumber?.trim();
      return `Confirms ${amount} paid through GCash${test} for ${payment.applicationReference}`
        + `${ref ? `, reference ${ref}` : ''}.`;
    }
    // The bank's reference and the day the citizen says they paid, when on
    // record (ED-25, ED-30): what the cashier matches against the bank statement.
    const bankReference = this.bankReferenceOf(payment);
    const paidOn = payment.paidOn ?? this.factsOf(payment).paidOn;
    return `Confirms ${amount} received via ${payment.method} for ${payment.applicationReference}`
      + `${bankReference ? `, bank reference ${bankReference}` : ''}`
      + `${paidOn ? `, paid on ${formatDate(paidOn)}` : ''}.`;
  }

  /** The Configuration tab's name for a server payment-methods row: GCash says it is in test mode. */
  protected methodConfigLabel(method: { method: string; label: string }): string {
    return method.method === GCASH_METHOD ? GCASH_CONFIG_LABEL : method.label;
  }

  protected readonly gcashTestModeNote = GCASH_TEST_MODE_NOTE;
  protected readonly gcashMethod = GCASH_METHOD;

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadQueue(), this.loadSchedules(), this.loadPaymentMethods()]);
  }

  /**
   * A payment a citizen submits while this page is open appears without a
   * reload: fetched again on the portal's pulse (LiveRefresh), within a
   * second of a change while the tab is visible, and on returning to it.
   * Skipped while a load is already running.
   */
  private readonly followPulse = onTick(() => {
    if (!this.queueLoading()) void this.loadQueue({ quiet: true });
  });

  protected async loadQueue(options: { quiet?: boolean } = {}): Promise<void> {
    // A background refresh keeps the rows on screen and does not show the
    // loading state; a failed one leaves the last good list in place.
    if (!options.quiet) {
      this.queueLoading.set(true);
      this.queueUnavailable.set(false);
      this.queueError.set(null);
    }
    try {
      const filter = this.queueStatusFilter();
      const result = await this.paymentsApi.queue({
        status: filter === 'All' ? undefined : filter,
        limit: 100,
      });
      if (result.kind === 'ok') {
        this.queueRows.set(result.rows);
        return;
      }
      if (options.quiet) return;
      this.queueRows.set([]);
      if (result.kind === 'unavailable') this.queueUnavailable.set(true);
      else this.queueError.set(result.message);
    } finally {
      if (!options.quiet) this.queueLoading.set(false);
    }
  }

  protected onQueueStatusChange(): void {
    this.page.set(1);
    void this.loadQueue();
  }

  protected readonly queueTableRows = computed<PaymentRow[]>(() =>
    this.queueRows().map((payment) => ({
      payment,
      ...this.applicationLabel(payment),
    })),
  );

  /**
   * Word by word (API change 5): "juan dela cruz" and "dela cruz juan" both
   * find "Juan S. Dela Cruz", as a reference number still finds its payment.
   * Every word typed has to appear somewhere in the row.
   */
  protected readonly filteredQueueRows = computed(() => {
    const words = this.searchTerm().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return this.queueTableRows();
    return this.queueTableRows().filter((r) => {
      const haystack = [
        r.payment.referenceNumber,
        r.payment.applicationReference,
        r.applicant,
        r.applicantSort,
        r.businessName,
        r.payment.bankReference ?? '',
      ].join(' ').toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  });

  protected readonly pagedQueueRows = computed(() => {
    const start = (this.page() - 1) * this.pageSize;
    return this.filteredQueueRows().slice(start, start + this.pageSize);
  });

  /** The Action column only shows when a row on this page has an action (Verify / Reject). */
  protected readonly queueHasActions = computed(
    () => this.canVerifyPayment() && this.pagedQueueRows().some((r) => r.payment.status === 'Pending Verification'),
  );

  protected readonly queueView = signal<'list' | 'detail'>('list');
  protected readonly selectedPaymentId = signal<string | null>(null);
  protected readonly selectedPayment = computed(() => {
    const id = this.selectedPaymentId();
    return id ? this.queueRows().find((r) => r.id === id) ?? null : null;
  });

  protected openPayment(row: PaymentRow): void {
    this.selectedPaymentId.set(row.payment.id);
    this.queueView.set('detail');
  }

  protected backToQueue(): void {
    this.queueView.set('list');
    this.selectedPaymentId.set(null);
  }

  openApplicationRecord(applicationId: string): void {
    this.router.navigateByUrl(`/applications/${applicationId}`);
  }

  // ---- Verify / reject / void / reverse / refund / correct-receipt -------
  // Verifying and recording the Official Receipt number are the SAME real
  // call — there is no separate "attach OR" step (see StaffPaymentsApi).

  protected readonly verifyTarget = signal<PaymentQueueRow | null>(null);

  protected openVerify(payment: PaymentQueueRow): void {
    if (!this.canVerifyPayment()) {
      this.toast.error("You don't have permission to verify this payment.");
      return;
    }
    this.verifyTarget.set(payment);
  }

  protected cancelVerify(): void {
    this.verifyTarget.set(null);
  }

  protected async confirmVerify(officialReceiptNumber: string): Promise<void> {
    const payment = this.verifyTarget();
    this.verifyTarget.set(null);
    if (!payment || !officialReceiptNumber.trim()) {
      this.toast.error('Enter the Official Receipt number before verifying.');
      return;
    }
    const result = await this.paymentsApi.verifyPayment(payment.id, officialReceiptNumber.trim());
    if (result.kind === 'done') {
      this.toast.success('Payment verified.');
      await this.afterPaymentChange(payment.applicationId);
    } else {
      // Self-verification (the officer who submitted/recorded this payment
      // may not also confirm it) comes back here as the server's own wording.
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot verify payments yet.' : result.message,
      );
    }
  }

  protected readonly rejectTarget = signal<PaymentQueueRow | null>(null);

  protected openReject(payment: PaymentQueueRow): void {
    if (!this.canVerifyPayment()) {
      this.toast.error("You don't have permission to reject this payment.");
      return;
    }
    this.rejectTarget.set(payment);
  }

  protected cancelReject(): void {
    this.rejectTarget.set(null);
  }

  protected async confirmReject(reason: string): Promise<void> {
    const payment = this.rejectTarget();
    this.rejectTarget.set(null);
    if (!payment || !reason.trim()) {
      this.toast.error('Add a reason before rejecting this payment.');
      return;
    }
    const result = await this.paymentsApi.rejectPayment(payment.id, reason.trim());
    if (result.kind === 'done') {
      this.toast.success('Payment rejected.');
      await this.afterPaymentChange(payment.applicationId);
    } else {
      this.toast.error(result.kind === 'unavailable' ? 'This deployment cannot reject payments yet.' : result.message);
    }
  }

  protected readonly adjustTarget = signal<{ payment: PaymentQueueRow; type: AdjustType } | null>(null);

  /**
   * The three ways to undo a payment, in the server's own words
   * (payment.service.ts): one "Undo Payment…" button and a choice in the
   * dialog, not three equal red buttons a cashier has to guess between
   * (design review, 4 Nov 2026). Each still calls its own route.
   */
  protected readonly adjustOptions: readonly { type: AdjustType; label: string; hint: string }[] = [
    { type: 'Void', label: 'Void', hint: 'Recorded by mistake: the wrong application, or twice.' },
    { type: 'Reverse', label: 'Reverse', hint: 'The money never arrived: a bounced cheque or a failed transfer. The fee is still owed.' },
    { type: 'Refund', label: 'Refund', hint: 'The money is returned to the applicant: a lower fee, or a withdrawn application.' },
  ];

  /**
   * Whether the payment's application already has its permit: the server
   * refuses every undo then, so the screen says so instead of offering it.
   * Unknown (the application is not in this officer's list) offers it, and
   * the server still decides.
   */
  protected permitGenerated(applicationId: string): boolean {
    const status = this.store.getById(applicationId)?.lifecycleStatus;
    return !!status && PERMIT_ISSUED_STATUSES.has(status);
  }

  protected openAdjust(payment: PaymentQueueRow, type: AdjustType = 'Void'): void {
    if (!this.canAdjustPayment()) {
      this.toast.error("You don't have permission to adjust this payment.");
      return;
    }
    this.adjustTarget.set({ payment, type });
  }

  protected chooseAdjust(type: AdjustType): void {
    this.adjustTarget.update((target) => (target ? { ...target, type } : target));
  }

  protected cancelAdjust(): void {
    this.adjustTarget.set(null);
  }

  protected async confirmAdjust(reason: string): Promise<void> {
    const target = this.adjustTarget();
    this.adjustTarget.set(null);
    if (!target || !reason.trim()) {
      this.toast.error('Add a reason before continuing.');
      return;
    }
    const { payment, type } = target;
    const trimmed = reason.trim();
    const result =
      type === 'Void'
        ? await this.paymentsApi.voidPayment(payment.id, trimmed)
        : type === 'Reverse'
          ? await this.paymentsApi.reversePayment(payment.id, trimmed)
          : await this.paymentsApi.refundPayment(payment.id, trimmed);
    if (result.kind === 'done') {
      this.toast.success(`Payment ${type === 'Void' ? 'voided' : type === 'Reverse' ? 'reversed' : 'refunded'}.`);
      await this.afterPaymentChange(payment.applicationId);
    } else {
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot adjust payments yet.' : result.message,
      );
    }
  }

  /**
   * A printable view of a real, verified payment — every field on it (OR
   * number, reference, amount, method, payer, application) already lives on
   * this same `PaymentQueueRow`, fetched from `GET /staff/payments`/
   * `GET /staff/applications/:id`. Nothing here is generated or stored server
   * side; it is a formatted read of the one real payment row, the same way
   * `openCorrectReceipt` below opens a form over that row rather than a copy
   * of it.
   */
  protected readonly receiptTarget = signal<PaymentQueueRow | null>(null);

  /**
   * The citizen's own uploaded bank-transfer proof — until now there was no
   * button anywhere that let a verifying officer actually see it (found live
   * 2026-09-25): `proofDocumentId` sat on the payment row unread, and the
   * upload that produced it never even carried an `applicationId`, so the
   * file didn't surface on the application's own Documents tab either. Same
   * real fetch-and-blob pattern as `applications.ts`'s `loadRealDocPreview`
   * (shares its `sniffContentType`), sourced from the raw `documentId`
   * rather than a `DocumentRow` — this screen has no requirements catalog
   * to join against, only the id the payment record itself carries.
   */
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly proofPreview = signal<{
    real: { objectUrl: string; safeUrl: SafeResourceUrl; contentType: string } | null;
    loading: boolean;
  } | null>(null);

  private proofPreviewToken = 0;

  protected openProof(payment: PaymentQueueRow): void {
    const documentId = payment.proofDocumentId;
    if (!documentId) return;
    const token = ++this.proofPreviewToken;
    this.proofPreview.set({ real: null, loading: true });
    void this.loadProofPreview(token, documentId);
  }

  private async loadProofPreview(token: number, documentId: string): Promise<void> {
    const content = await this.applicationsApi.documentContent(documentId);
    if (content.kind !== 'ok') {
      this.toast.error('Could not open the proof of payment. Try again.');
      if (this.proofPreviewToken === token) this.proofPreview.set(null);
      return;
    }
    try {
      const response = await fetch(content.url);
      if (!response.ok) throw new Error(`fetch failed: ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const contentType = sniffContentType(bytes) ?? 'application/octet-stream';
      const objectUrl = URL.createObjectURL(new Blob([bytes], { type: contentType }));
      if (this.proofPreviewToken !== token) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      this.proofPreview.set({
        real: { objectUrl, safeUrl: this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl), contentType },
        loading: false,
      });
    } catch {
      this.toast.error('Could not open the proof of payment. Try again.');
      if (this.proofPreviewToken === token) this.proofPreview.set(null);
    }
  }

  protected closeProof(): void {
    const objectUrl = this.proofPreview()?.real?.objectUrl;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    this.proofPreview.set(null);
  }

  protected openReceipt(payment: PaymentQueueRow): void {
    this.receiptTarget.set(payment);
  }

  protected closeReceipt(): void {
    this.receiptTarget.set(null);
  }

  protected printReceipt(): void {
    window.print();
  }

  /** The receipt-number check the Verify dialog runs as the cashier types (QA TC-03, TC-08). */
  protected readonly officialReceiptProblem = officialReceiptProblem;

  protected readonly correctReceiptTarget = signal<PaymentQueueRow | null>(null);
  protected correctReceiptForm = { officialReceiptNumber: '', reason: '' };

  protected openCorrectReceipt(payment: PaymentQueueRow): void {
    if (!this.canVerifyPayment()) return;
    this.correctReceiptForm = { officialReceiptNumber: payment.officialReceiptNumber ?? '', reason: '' };
    this.correctReceiptTarget.set(payment);
  }

  protected cancelCorrectReceipt(): void {
    this.correctReceiptTarget.set(null);
  }

  protected async confirmCorrectReceipt(): Promise<void> {
    const payment = this.correctReceiptTarget();
    if (!payment || !this.correctReceiptForm.officialReceiptNumber.trim() || !this.correctReceiptForm.reason.trim()) {
      this.toast.error('Enter both the corrected OR number and a reason.');
      return;
    }
    const problem = officialReceiptProblem(this.correctReceiptForm.officialReceiptNumber);
    if (problem !== null) {
      this.toast.error(problem);
      return;
    }
    const result = await this.paymentsApi.correctReceipt(
      payment.id,
      this.correctReceiptForm.officialReceiptNumber.trim(),
      this.correctReceiptForm.reason.trim(),
    );
    if (result.kind === 'done') {
      this.toast.success('Official Receipt number corrected.');
      await this.afterPaymentChange(payment.applicationId);
    } else {
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot correct a receipt yet.' : result.message,
      );
    }
    this.correctReceiptTarget.set(null);
  }

  /** Reloads whichever real data just changed underneath — the global queue always, and the Assessment Workspace too when the payment belonged to the application currently open there. */
  private async afterPaymentChange(applicationId: string): Promise<void> {
    await this.loadQueue();
    if (this.applicationId() === applicationId) await this.loadWorkspace(applicationId);
    if (this.queueView() === 'detail') this.backToQueue();
  }

  // ============================================================
  // Fee Schedule tab — GET/POST /staff/config/fee-schedules
  // ============================================================

  protected readonly schedulesLoading = signal(false);
  protected readonly schedulesUnavailable = signal(false);
  protected readonly schedulesError = signal<string | null>(null);
  protected readonly schedules = signal<readonly FeeSchedule[]>([]);

  protected async loadSchedules(): Promise<void> {
    this.schedulesLoading.set(true);
    this.schedulesUnavailable.set(false);
    this.schedulesError.set(null);
    try {
      const result = await this.feeConfigApi.schedules();
      if (result.kind === 'ok') {
        this.schedules.set(result.schedules);
        return;
      }
      this.schedules.set([]);
      if (result.kind === 'unavailable') this.schedulesUnavailable.set(true);
      else this.schedulesError.set(result.message);
    } finally {
      this.schedulesLoading.set(false);
    }
  }

  protected readonly expandedScheduleVersion = signal<string | null>(null);
  protected toggleSchedule(version: string): void {
    this.expandedScheduleVersion.update((current) => (current === version ? null : version));
  }

  // ---- Changing fees: see fee-schedule/fee-schedule-editor.ts --------------

  protected readonly showFeeEditor = signal(false);
  protected readonly feeScheduleInForce = computed(() => this.schedules().find((s) => s.status === 'In force') ?? null);
  protected readonly feeScheduleScheduled = computed(() => this.schedules().find((s) => s.status === 'Scheduled') ?? null);

  protected openFeeEditor(): void {
    if (!this.canConfigurePayments()) return;
    this.showFeeEditor.set(true);
  }

  protected async onFeeSchedulePublished(): Promise<void> {
    this.showFeeEditor.set(false);
    await this.loadSchedules();
  }

  // ============================================================
  // Configuration tab
  // ============================================================

  protected readonly configSubTabs: { key: ConfigSubTab; label: string }[] = [
    { key: 'payment-methods', label: 'Payment methods' },
    { key: 'bank-information', label: 'Bank information' },
    { key: 'payroll', label: 'Payroll' },
  ];
  protected readonly configSubTab = signal<ConfigSubTab>('payment-methods');

  // ---- Payment Methods sub-tab — GET/PUT /staff/config/payment-methods ---

  protected readonly methodsLoading = signal(false);
  protected readonly methodsUnavailable = signal(false);
  protected readonly methodsError = signal<string | null>(null);
  protected readonly paymentMethods = signal<readonly PaymentMethodConfig[]>([]);

  protected async loadPaymentMethods(): Promise<void> {
    this.methodsLoading.set(true);
    this.methodsUnavailable.set(false);
    this.methodsError.set(null);
    try {
      const result = await this.feeConfigApi.methods();
      if (result.kind === 'ok') {
        this.paymentMethods.set(result.methods);
        return;
      }
      this.paymentMethods.set([]);
      if (result.kind === 'unavailable') this.methodsUnavailable.set(true);
      else this.methodsError.set(result.message);
    } finally {
      this.methodsLoading.set(false);
    }
  }

  protected async toggleMethodActive(method: PaymentMethodConfig, event: Event): Promise<void> {
    const checkbox = event.target as HTMLInputElement;
    if (!this.canConfigurePayments()) {
      // The click already flipped the checkbox's own DOM state before this
      // handler ran (native checkbox behavior) — revert it immediately
      // rather than leaving it showing the attempted, refused value.
      checkbox.checked = method.active;
      this.toast.error("You don't have permission to change payment methods.");
      return;
    }
    const result = await this.feeConfigApi.setMethod(method.method, { active: !method.active });
    if (result.kind === 'done') {
      this.toast.success(`"${method.label}" ${result.active ? 'activated' : 'deactivated'}.`);
      await this.loadPaymentMethods();
    } else {
      // Real refusal (e.g. turning off the last active method would leave
      // applicants with no way to pay at all) — `method.active` never
      // changed, but the checkbox's own DOM property already flipped as
      // soon as it was clicked. Angular's `[checked]="method.active"`
      // binding only rewrites the DOM `checked` property when the BOUND
      // VALUE changes since it last wrote it; here the value is still the
      // same `true`/`false` it always was, so Angular sees nothing to
      // update and leaves the browser's own already-flipped state in
      // place — the checkbox is left showing exactly the attempted (and
      // rejected) value. Setting the DOM property back explicitly is the
      // only thing that actually corrects it.
      checkbox.checked = method.active;
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot change payment methods yet.' : result.message,
      );
    }
  }

  protected readonly editingMethodInstructions = signal<string | null>(null);
  protected instructionsDraft = '';

  protected openEditInstructions(method: PaymentMethodConfig): void {
    if (!this.canConfigurePayments()) return;
    this.instructionsDraft = method.instructions;
    this.editingMethodInstructions.set(method.method);
  }

  protected cancelEditInstructions(): void {
    this.editingMethodInstructions.set(null);
  }

  protected async saveInstructions(method: PaymentMethodConfig): Promise<void> {
    const result = await this.feeConfigApi.setMethod(method.method, { instructions: this.instructionsDraft });
    if (result.kind === 'done') {
      this.toast.success(`Instructions for "${method.label}" saved.`);
      this.editingMethodInstructions.set(null);
      await this.loadPaymentMethods();
    } else {
      this.toast.error(
        result.kind === 'unavailable' ? 'This deployment cannot change payment methods yet.' : result.message,
      );
    }
  }

  // ---- Bank Information sub-tab -------------------------------------------
  // Left as a clearly-labeled local-only mock — see the note in the
  // template. The real, wired equivalent is the free-text "instructions" on
  // the Bank Transfer payment method above; the backend has no structured
  // bank-account record at all.

  protected readonly bankInfo = this.paymentConfig.bankInfo;
  protected readonly editingBankInfo = signal(false);
  protected bankInfoForm: OfficeBankInfo = { ...DEFAULT_BANK_INFO };

  protected openEditBankInfo(): void {
    if (!this.canConfigurePayments()) return;
    this.bankInfoForm = { ...this.bankInfo() };
    this.editingBankInfo.set(true);
  }

  protected cancelEditBankInfo(): void {
    this.editingBankInfo.set(false);
  }

  protected saveBankInfo(): void {
    if (!this.canConfigurePayments()) {
      this.toast.error("You don't have permission to edit bank information.");
      return;
    }
    const { bankName, accountName, accountNumber, branch } = this.bankInfoForm;
    if (!bankName.trim() || !accountName.trim() || !accountNumber.trim()) {
      this.toast.error('Enter the bank name, account name and account number.');
      return;
    }
    this.paymentConfig.updateBankInfo(
      { bankName: bankName.trim(), accountName: accountName.trim(), accountNumber: accountNumber.trim(), branch: branch.trim() },
      this.session.personName() || 'Super Admin',
    );
    this.editingBankInfo.set(false);
    this.toast.success('Bank information saved (local only — not sent anywhere real; see the note above).');
  }

  // ---- Payroll sub-tab — untouched, out of scope for this pass -----------

  protected readonly payrollRows = this.payrollStore.staff;
  protected readonly editingPayrollId = signal<string | null>(null);
  protected payrollForm: {
    name: string;
    position: string;
    monthlySalary: string;
    dateHired: string;
  } = { name: '', position: '', monthlySalary: '', dateHired: '' };

  protected openAddPayroll(): void {
    if (!this.canConfigurePayments()) return;
    this.payrollForm = { name: '', position: '', monthlySalary: '', dateHired: '' };
    this.editingPayrollId.set('new');
  }

  protected openEditPayroll(staff: PayrollStaffMember): void {
    if (!this.canConfigurePayments()) return;
    this.payrollForm = {
      name: staff.name,
      position: staff.position,
      monthlySalary:
        staff.monthlySalaryCentavos !== null ? (staff.monthlySalaryCentavos / 100).toFixed(2) : '',
      dateHired: staff.dateHired ?? '',
    };
    this.editingPayrollId.set(staff.id);
  }

  protected cancelEditPayroll(): void {
    this.editingPayrollId.set(null);
  }

  protected savePayroll(): void {
    if (!this.canConfigurePayments()) {
      this.toast.error("You don't have permission to edit payroll.");
      return;
    }
    const id = this.editingPayrollId();
    if (!id) return;
    if (!this.payrollForm.name.trim() || !this.payrollForm.position.trim()) {
      this.toast.error('Enter the name and position.');
      return;
    }
    // The one amount parser: blank is "no salary on record"; anything else
    // must be pesos with at most 2 decimals, never rounded silently. The
    // number box hands over a number, or null when cleared.
    const salaryInput: unknown = this.payrollForm.monthlySalary;
    const salaryBlank = salaryInput === null || salaryInput === undefined || String(salaryInput).trim() === '';
    const monthlySalaryCentavos = salaryBlank ? null : parsePeso(String(salaryInput));
    if (!salaryBlank && monthlySalaryCentavos === null) {
      this.toast.error('Enter the monthly salary in pesos, with no more than 2 decimals, like 25000 or 25000.50.');
      return;
    }
    const actor = this.session.personName() || 'Super Admin';
    const patch = {
      name: this.payrollForm.name.trim(),
      position: this.payrollForm.position.trim(),
      monthlySalaryCentavos,
      dateHired: this.payrollForm.dateHired || null,
    };
    if (id === 'new') {
      this.payrollStore.addStaff(patch, actor);
      this.toast.success(`"${patch.name}" added to the payroll roster.`);
    } else {
      this.payrollStore.updateStaff(id, patch, actor);
      this.toast.success(`"${patch.name}" updated.`);
    }
    this.editingPayrollId.set(null);
  }

  protected togglePayrollStatus(staff: PayrollStaffMember): void {
    if (!this.canConfigurePayments()) {
      this.toast.error("You don't have permission to change payroll status.");
      return;
    }
    const nextStatus = staff.status === 'Active' ? 'Inactive' : 'Active';
    this.payrollStore.setStaffStatus(staff.id, nextStatus, this.session.personName() || 'Super Admin');
    this.toast.success(`"${staff.name}" marked ${nextStatus}.`);
  }

  // ---- Export ---------------------------------------------------------------

  protected exportQueue(): void {
    const rows = this.filteredQueueRows();
    // `downloadCsv` writes nothing for an empty set, so "Exported 0
    // payments." announced a file that was never created.
    if (rows.length === 0) {
      this.toast.info('Nothing to export — no payments match the current view.');
      return;
    }
    downloadCsv(
      'payments',
      rows.map((r) => ({
        'Payment ID': r.payment.id,
        'Application no.': r.payment.applicationReference,
        // The sorted name, so the spreadsheet sorts by last name (API change 5).
        Applicant: r.applicantSort,
        'Applying as': r.businessName,
        Amount: formatPeso(r.payment.amountCentavos),
        Method: r.payment.method,
        Status: this.paymentStatusLabel(r.payment),
        'OR no.': r.payment.officialReceiptNumber ?? '',
        // Days and moments as machine-readable text, so the columns sort.
        'Date paid': r.payment.paidOn ?? '',
        'Bank reference': r.payment.bankReference?.trim() ?? '',
        'Submitted at': r.payment.submittedAt,
      })),
    );
    this.toast.success(`Exported ${plural(rows.length, 'payment')}.`);
  }
}
