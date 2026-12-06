import { applicantLabel } from '../../core/domain/applicant-label';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Topbar } from '../../shared/topbar/topbar';
import { QueueLoadNotice } from '../../shared/queue-load-notice/queue-load-notice';
import { Icon } from '../../shared/icon/icon';
import { Avatar } from '../../shared/avatar/avatar';
import { KpiCard, KpiIllustration, KpiTone } from '../../shared/kpi-card/kpi-card';
import { Pagination } from '../../shared/pagination/pagination';
import { FilterPanel } from '../../shared/filter-panel/filter-panel';
import { ToastService } from '../../shared/toast/toast.service';
import { downloadCsv } from '../../shared/utils/export-csv';
import { ApplicationStore } from '../../core/domain/application-store';
import { SessionService } from '../../core/session/session.service';
import { ACTION_PERMISSIONS } from '../../core/session/permissions';
import {
  ALL_PERMIT_TYPES, ApplicationAction, FILEABLE_PERMIT_TYPES, PermitType, RETIRED_PERMIT_TYPES, ReleaseMethod,
} from '../../core/domain/permit.model';
import { ApplicationLifecycleStatus } from '../../core/domain/status.model';
import { DocumentPreview } from '../../shared/document-preview/document-preview';
import { GeneratedPermitDocumentModal } from '../../shared/generated-document/generated-permit-document-modal';
import { ConfirmDialog } from '../../shared/confirm-dialog/confirm-dialog';
import {
  DocumentDraft, RequirementDocumentDialog, documentDraftProblems, emptyDocumentDraft, hasDocumentDraftProblems,
} from './requirement-document-dialog';
import {
  ApplicantKind, BOTH_APPLICANT_KINDS, CHECKLIST_STAGE_LABELS, RequirementDocument, applicantKindsLabel,
  checklistVariesByAction, departmentForStage, hardCopiesOf, hardCopiesText, requirementsFor, stageOf,
} from '../../core/domain/requirements-catalog';
import { RequirementsConfigStore } from '../../core/domain/requirements-config-store';
import { PaymentConfigStore } from '../../core/domain/payment-config-store';
import { departmentById, departmentName, departments } from '../../core/domain/department.model';
import { FeeApplicability } from '../../core/domain/fee-rule.model';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { QueueLoader } from '../../core/domain/queue-loader';
import { PermitReleaseApi } from '../../core/api/permit-release.api';
import { PermitReleaseSessionCache } from '../../core/domain/permit-release-session-cache';
import { ApplicantPhotoService } from '../../shared/avatar/applicant-photo.service';
import { CapitalizeNameDirective } from '../../shared/utils/capitalize-name.directive';
import { DeliveryCard } from '../../shared/delivery/delivery-card';
import { PermitDeliveryApi } from '../../core/api/permit-delivery.api';
import {
  COURIERS, DeliverySummary, DeliveryView, OTHER_COURIER, ReceiveBy, addressLine, canDispatch, closeState, courierName,
  formatDay, manilaToday, receiveByLabel,
} from '../../core/domain/delivery.model';
import { formatCount, formatPeso } from '../../core/format/money';
import { formatMobile } from '../../core/format/phone';
import { plural } from '../../core/format/plural';
import { choiceLabel, statusTone } from '../../core/status/status-map';

type PermitReleaseTab = 'release' | 'permit-types';

/** "₱1,234.00" (the house formatter); a fee with no fixed amount reads "Requires assessor input". */
function formatPHP(centavos: number | null): string {
  return formatPeso(centavos, 'Requires assessor input');
}

/**
 * The real, staff-drivable stages from `Approved` onward
 * (`applications/domain/lifecycle.ts`): `Approved -> Permit Generated ->
 * Ready for Release -> Released -> Completed`. Every row this queue shows
 * already has a permit by construction (see `rows()` below) — Generate
 * itself lives only on the Applications page, since no role that reaches
 * this page (Super Admin, Administrator, Releasing Officer) holds
 * `staff:approve`.
 */
type PermitStage = 'Permit Generated' | 'Ready for Release' | 'Out for Delivery' | 'Released' | 'Completed';

/** The externally-visible bucket a stage collapses to — Released and Completed read as the same outcome from the release desk's point of view, the same way the shared `PermitReleaseStatus` already does. */
type DisplayStatus = 'Awaiting Preparation' | 'Ready for Release' | 'Out for Delivery' | 'Released';

function displayStatusFor(stage: PermitStage): DisplayStatus {
  if (stage === 'Permit Generated') return 'Awaiting Preparation';
  if (stage === 'Ready for Release') return 'Ready for Release';
  // Migration 070: with the courier — neither waiting at the desk nor handed over yet.
  if (stage === 'Out for Delivery') return 'Out for Delivery';
  return 'Released';
}

const RELEASE_QUEUE_STAGES: ReadonlySet<ApplicationLifecycleStatus> = new Set([
  'Permit Generated',
  'Ready for Release',
  'Out for Delivery',
  'Released',
  'Completed',
]);

/** Where a permit sent by courier is "claimed", on the release record the server writes at dispatch — not a place anyone goes. */
const COURIER_CLAIM_PLACEHOLDER = 'Delivered by courier';

interface ReleaseRow {
  id: string;
  /** The permit reference (E-BPCO-2026-000064) an applicant quotes; empty when the server sent none. */
  referenceNumber: string;
  applicant: string;
  applicantHasPhoto?: boolean;
  /** Canonical relationship — see ApplicationStore.getApplicationContext. Never derived from `applicant`; one applicant can own multiple businesses. */
  businessId: string;
  businessName: string;
  city: string;
  /** `null` when the portal could not name the permit. */
  type: string | null;
  /** The same, typed — for the issuing office's directory entry. */
  permitType: PermitType | null;
  /** Migration 070: picked up at the office, or delivered by courier (and where the delivery stands). */
  receiveBy: ReceiveBy;
  delivery: DeliverySummary | null;
  /** "Pick up at the office", or "Delivery by courier · <city>" (the status map's receiveBy words). */
  receiveByLabel: string;
  /** "Dela Cruz, Juan S. Jr.": the server's applicantNameSort, else the display name; what an export lists. */
  applicantSort: string;
  approvalStatus: string;
  paymentStatus: string;
  permitStage: PermitStage;
  displayStatus: DisplayStatus;
  permitNumber: string;
  /** Optimistic-concurrency token threaded into every transition call in the generate/prepare/release chain. */
  version?: number;
  /** Real submission timestamp — see `ApplicationRecord.dateValue`. Used only to measure Avg. Processing Time below. */
  submittedAt: Date;
  /** Real completion timestamp, or `undefined`/`null` when the server has none yet — see `ApplicationRecord.completedAt`. */
  completedAt?: Date | null;
}

interface RingStat {
  label: string;
  value: string;
  unit?: string;
  icon: string;
  tone: KpiTone;
  illustration: KpiIllustration;
  pct: number;
  isTotal: boolean;
  support?: string;
  bars?: number[];
  /** Real per-item values, oldest first — only ever the released rows' own actual processing durations. Never a fabricated trend. */
  sparkline?: number[];
}

@Component({
  selector: 'app-permit-release',
  imports: [
    Topbar,
    QueueLoadNotice,
    Icon,
    Avatar,
    KpiCard,
    Pagination,
    FormsModule,
    FilterPanel,
    DocumentPreview,
    GeneratedPermitDocumentModal,
    CapitalizeNameDirective,
    ConfirmDialog,
    DeliveryCard,
    RequirementDocumentDialog,
  ],
  templateUrl: './permit-release.html',
  styleUrl: './permit-release.scss',
})
export class PermitRelease implements OnInit {
  /** "Applying as": the business, or "Private individual" (design review, 4 Nov 2026). */
  protected readonly applicantLabel = applicantLabel;
  protected readonly plural = plural;
  protected readonly formatCount = formatCount;
  protected readonly formatMobile = formatMobile;
  protected readonly choiceLabel = choiceLabel;
  /** The courier's address as running text: "Purok 2, Brgy. Poblacion, <city>, <province> <ZIP>" (EV-19). */
  protected readonly deliveryAddressLine = addressLine;

  /**
   * The queue status chip's colour, from the status map: the release desk's
   * own family where it has the word ("Awaiting Preparation" is the release
   * record's Not Ready), the application's for Out for Delivery.
   */
  protected displayTone(row: ReleaseRow): string {
    if (row.displayStatus === 'Awaiting Preparation') return statusTone('release', 'Not Ready');
    if (row.displayStatus === 'Out for Delivery') return statusTone('application', 'Out for Delivery');
    return statusTone('release', row.displayStatus);
  }
  private readonly store = inject(ApplicationStore);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly requirementsConfig = inject(RequirementsConfigStore);
  private readonly paymentConfig = inject(PaymentConfigStore);
  private readonly applicationsApi = inject(StaffApplicationsApi);
  private readonly loader = inject(QueueLoader);
  private readonly permitReleaseApi = inject(PermitReleaseApi);
  private readonly sessionCache = inject(PermitReleaseSessionCache);
  private readonly deliveryApi = inject(PermitDeliveryApi);
  protected readonly photos = inject(ApplicantPhotoService);

  /**
   * Forces a fresh queue on every visit rather than trusting whatever
   * `AdminLayout`'s one-time `ensureLoaded()` already put in `store` — the
   * same staleness bug as `applications.ts`'s detail view (see its own
   * comment): an application moved into a release-eligible stage from the
   * Applications, Evaluations or Payments page never reached this queue by
   * navigating back here, only by a full reload or this page's own
   * mutations (which already called `loader.reload()` on success, but
   * never on simply opening the page).
   */
  ngOnInit(): void {
    void this.loader.reload().then(() => this.hydrateFromServer());
  }

  protected readonly canRelease = computed(() => {
    const role = this.session.authority();
    return role ? ACTION_PERMISSIONS.releasePermit(role) : false;
  });

  // ---- Tabs -----------------------------------------------------------------

  protected readonly tabs: { key: PermitReleaseTab; label: string; icon: string }[] = [
    { key: 'release', label: 'Release queue', icon: 'file-check' },
    { key: 'permit-types', label: 'Permit types', icon: 'gear' },
  ];

  protected readonly activeTab = signal<PermitReleaseTab>('release');

  protected selectTab(tab: PermitReleaseTab): void {
    this.activeTab.set(tab);
  }

  // ---- Permit Types: the required-document checklist + a fee-rule summary
  // per permit type. Every one of the 19 permit types is shown here — this
  // office (OBO) is the responsible department for all of them (see
  // department.model.ts), so there is no meaningful subset to filter down
  // to; viewing is open to anyone who can reach Permit Release at all,
  // while editing the checklist is narrowed further (see canConfigureRequirements).

  protected readonly canConfigureRequirements = computed(() => {
    const role = this.session.authority();
    return !!role && ACTION_PERMISSIONS.configureRequirements(role);
  });

  /** The catalog order, with the Certificate of Occupancy beside the Building Permit (as on the citizen side). */
  protected readonly permitTypes = FILEABLE_PERMIT_TYPES.flatMap((type) =>
    type === 'Certificate of Occupancy' ? [] : type === 'Building Permit' ? [type, 'Certificate of Occupancy' as const] : [type]);
  protected readonly departmentOptions = computed(() => departments());

  protected readonly selectedPermitType = signal<PermitType | null>(null);
  protected readonly savingChecklist = signal(false);

  // ---- Which action's checklist (migration 047) ---------------------------
  // Building Permit keeps one checklist per application action, and the
  // server answers for it only when asked for one: read and saved without an
  // action, its New / Renewal / Amendment rows were out of reach and the
  // editor said nothing had been published (LGU findings, 4 Nov 2026). Every
  // other type has one list, read and saved without an action as before.

  protected readonly checklistActions: readonly ApplicationAction[] = ['New', 'Renewal', 'Amendment'];
  protected readonly selectedChecklistAction = signal<ApplicationAction>('New');

  /** True for a permit type with a checklist per action (Building Permit): the editor shows the switch. */
  protected readonly checklistHasActions = computed(() => checklistVariesByAction(this.selectedPermitType()));

  /** The action the editor reads and saves with; undefined for a type with one list. */
  protected readonly checklistAction = computed<ApplicationAction | undefined>(() =>
    this.checklistHasActions() ? this.selectedChecklistAction() : undefined);

  /**
   * Unsaved edits, per permit type and action: each action's draft is its own
   * list in the store, so switching to Renewal and back keeps New's edits,
   * and the dot shows on the list that has them.
   */
  private readonly dirtyChecklists = signal<ReadonlySet<string>>(new Set());

  private checklistKey(): string | null {
    const type = this.selectedPermitType();
    if (!type) return null;
    const action = this.checklistAction();
    return action === undefined ? type : `${type}::${action}`;
  }

  protected readonly checklistDirty = computed(() => {
    const key = this.checklistKey();
    return key !== null && this.dirtyChecklists().has(key);
  });

  /** Whether `action`'s list has unsaved edits: the dot on its tab. */
  protected actionDirty(action: ApplicationAction): boolean {
    const type = this.selectedPermitType();
    return type !== null && this.dirtyChecklists().has(`${type}::${action}`);
  }

  /** "Save New Checklist" on a permit type with a list per action; "Save Checklist" otherwise. */
  protected readonly saveChecklistLabel = computed(() =>
    this.checklistHasActions() ? `Save ${this.checklistAction()} Checklist` : 'Save Checklist');

  private setChecklistDirty(dirty: boolean): void {
    const key = this.checklistKey();
    if (key === null) return;
    this.dirtyChecklists.update((keys) => {
      const next = new Set(keys);
      if (dirty) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  protected selectPermitType(type: PermitType): void {
    this.selectedPermitType.set(type);
    this.selectedChecklistAction.set('New');
    this.restrictTarget.set(null);
    this.closeDocumentDialog();
    this.archiveDocumentTarget.set(null);
    void this.requirementsConfig.ensureLoaded(type, this.checklistAction());
  }

  /** Shows another action's checklist (Building Permit); its own draft, if any, is kept. */
  protected selectChecklistAction(action: ApplicationAction): void {
    const type = this.selectedPermitType();
    if (!type || !this.checklistHasActions() || action === this.selectedChecklistAction()) return;
    this.selectedChecklistAction.set(action);
    this.closeDocumentDialog();
    this.archiveDocumentTarget.set(null);
    void this.requirementsConfig.ensureLoaded(type, action);
  }

  protected backToPermitTypesList(): void {
    this.selectedPermitType.set(null);
  }

  protected referenceFor(type: PermitType) {
    return requirementsFor(type);
  }

  protected departmentLabel(id: string): string {
    return departmentName(id);
  }

  protected readonly selectedDocuments = computed<RequirementDocument[]>(() => {
    const type = this.selectedPermitType();
    return type ? this.requirementsConfig.documentsFor(type, this.checklistAction()) : [];
  });

  protected readonly checklistLoadFailed = computed(() => {
    const type = this.selectedPermitType();
    return type ? this.requirementsConfig.loadFailed(type, this.checklistAction()) : false;
  });

  /** The reference default's document count for the list on screen (that action's, for Building Permit). */
  protected referenceCount(type: PermitType): number {
    const action = this.checklistAction();
    const reference = requirementsFor(type);
    return (action === undefined ? reference.documents : reference.documentsByAction?.[action] ?? reference.documents).length;
  }

  /**
   * True when the live checklist genuinely loaded (not a fetch failure —
   * `checklistLoadFailed` covers that) and came back with nothing published
   * for this type yet. The list this page opened FROM shows a document
   * count sourced from the static reference catalog (`referenceFor`), which
   * this same, real, successful GET does not reflect — a real administrator
   * following that count in here otherwise finds a plain "No documents are
   * required for this permit type." with nothing explaining the mismatch
   * or what to do about it.
   */
  protected readonly checklistNothingPublishedYet = computed(() => {
    const type = this.selectedPermitType();
    if (!type) return false;
    return !this.checklistLoadFailed() && this.selectedDocuments().length === 0;
  });

  /** A card's count: the New list for a type with one per action (Building Permit). */
  protected requirementsConfigDocCount(type: PermitType): number {
    return this.requirementsConfig.documentsFor(type, checklistVariesByAction(type) ? 'New' : undefined).length;
  }

  /**
   * The permit types as cards, grouped by the office that issues them (round
   * 2: fifteen identical rows told an officer nothing at a glance).
   */
  protected readonly permitTypeGroups: ReadonlyArray<{ office: string; types: PermitType[] }> = (() => {
    const groups = new Map<string, PermitType[]>();
    for (const type of this.permitTypes) {
      const office = departmentName(requirementsFor(type).responsibleDepartmentId);
      groups.set(office, [...(groups.get(office) ?? []), type]);
    }
    return [...groups].map(([office, types]) => ({ office, types }));
  })();

  /** A card's fee line: how many fee rules apply, and the fixed amounts' sum when every one is fixed. */
  protected feeSummaryFor(type: PermitType): string {
    const rules = this.paymentConfig.feeRulesForPermitType(type).map((e) => e.rule);
    if (rules.length === 0) return 'No fees set yet';
    const fixed = rules.map((r) => r.flatAmountCentavos).filter((c): c is number => c !== null);
    const count = plural(rules.length, 'fee');
    return fixed.length === rules.length && !rules.some((r) => r.requiresAssessorInput)
      ? `${count} · ${formatPHP(fixed.reduce((a, b) => a + b, 0))} in all`
      : `${count} · assessed per application`;
  }

  protected readonly selectedFeeRules = computed(() => {
    const type = this.selectedPermitType();
    return type ? this.paymentConfig.feeRulesForPermitType(type) : [];
  });

  protected feeAmountSummary(ruleId: string): string {
    const entry = this.selectedFeeRules().find((e) => e.rule.id === ruleId);
    if (!entry) return '—';
    const rule = entry.rule;
    // "—", with one note under the table (anyFeeNeedsAssessor), not the same words on every row.
    if (rule.requiresAssessorInput) return '—';
    if (rule.flatAmountCentavos !== null) return formatPHP(rule.flatAmountCentavos);
    return 'Formula-based';
  }

  /** Whether any fee's amount is the assessor's to set: the table's one note says what "—" means. */
  protected readonly anyFeeNeedsAssessor = computed(() =>
    this.selectedFeeRules().some((entry) => entry.rule.requiresAssessorInput));

  /** The documents' words ("If applicable"), not "Conditional" (design review, 4 Nov 2026). */
  protected applicabilityLabel(a: FeeApplicability): string {
    return a === 'required' ? 'Required' : a === 'conditional' ? 'If applicable' : 'Not applicable';
  }

  /** Fee Schedule has no per-permit-type filtering concept anymore (Stage 3 rebuilt it around published schedule *versions*, not a matrix) — this deep-links to the tab only, dropping the dead `permitType` query param. */
  goToFeeMatrix(): void {
    this.router.navigate(['/payments'], { queryParams: { tab: 'fee-schedule' } });
  }

  // ---- Permit Types: add/edit/remove a required document -----------------
  // Local-draft mutators only — the server has no per-document CRUD route,
  // just a full-list-replace PUT (see saveChecklist() below).

  // The Add document / Edit document dialog (owner, 4 Nov 2026: the row used
  // to turn into bare browser inputs). One draft for both; `editingDocumentId`
  // says which row an edit is for.
  protected readonly documentDialog = signal<'add' | 'edit' | null>(null);
  protected readonly editingDocumentId = signal<string | null>(null);
  protected editDraft: DocumentDraft = emptyDocumentDraft();
  protected readonly checklistStageLabels = CHECKLIST_STAGE_LABELS;
  protected readonly stageOf = stageOf;

  protected startAddDocument(): void {
    if (!this.canConfigureRequirements()) return;
    this.editDraft = emptyDocumentDraft();
    this.editingDocumentId.set(null);
    this.documentDialog.set('add');
  }

  protected startEditDocument(doc: RequirementDocument): void {
    if (!this.canConfigureRequirements()) return;
    const copies = hardCopiesOf({ ...doc, stage: stageOf(doc) });
    this.editDraft = {
      label: doc.label,
      required: doc.required,
      description: doc.description ?? '',
      stage: stageOf(doc),
      hardCopies: copies.hardCopies,
      hardCopyNote: copies.hardCopyNote ?? '',
    };
    this.editingDocumentId.set(doc.id);
    this.documentDialog.set('edit');
  }

  protected closeDocumentDialog(): void {
    this.documentDialog.set(null);
    this.editingDocumentId.set(null);
  }

  /** The dialog's Save: its draft becomes the page's, then is added or applied to its row. */
  protected onDocumentDialogSaved(draft: DocumentDraft): void {
    this.editDraft = draft;
    if (this.documentDialog() === 'add') this.confirmAddDocument();
    else this.confirmEditDocument();
  }

  /** "Building Permit · New applications" under the dialog's title. */
  protected documentDialogSubtitle(): string {
    const type = this.selectedPermitType() ?? '';
    const action = this.checklistAction();
    return action === undefined ? type : `${type} · ${action} applications`;
  }

  /** The other documents' names on this checklist (all of them when adding). */
  protected otherDocumentLabels(): string[] {
    const id = this.editingDocumentId();
    return this.selectedDocuments().filter((d) => d.id !== id).map((d) => d.label);
  }

  /** The code a new document gets from its name; the actual code is (re)derived when it is added. */
  protected readonly deriveNewDocumentCode = (label: string): string => {
    const type = this.selectedPermitType();
    return type ? this.requirementsConfig.deriveUniqueCode(type, label, this.checklistAction()) : '';
  };

  /** The first thing wrong with a draft, for the toast when it is refused outside the dialog; null when it can be saved. */
  private draftProblem(): string | null {
    const problems = documentDraftProblems(this.editDraft, this.otherDocumentLabels());
    return hasDocumentDraftProblems(problems)
      ? problems.label ?? problems.hardCopies ?? problems.hardCopyNote ?? null
      : null;
  }

  private hardCopiesPatch(draft: DocumentDraft): { hardCopies: number; hardCopyNote: string | null } {
    const note = draft.hardCopyNote.trim();
    return { hardCopies: Number(draft.hardCopies), hardCopyNote: note === '' ? null : note };
  }

  protected confirmAddDocument(): void {
    const type = this.selectedPermitType();
    if (!type || !this.canConfigureRequirements()) {
      this.toast.error("You don't have permission to configure requirements.");
      return;
    }
    // The dialog shows these under its fields; this guards any other caller.
    // The auto-derived code de-duplicates against this draft (see
    // `deriveUniqueCode`), so the server's duplicate-CODE refusal never
    // triggers; a second document with the same NAME is refused instead.
    const problem = this.draftProblem();
    if (problem) {
      this.toast.error(problem);
      return;
    }
    const label = this.editDraft.label.trim();
    this.requirementsConfig.addDocument(type, {
      label,
      required: this.editDraft.required,
      description: this.editDraft.description.trim() || undefined,
      reviewingDepartmentId: departmentForStage(this.editDraft.stage),
      stage: this.editDraft.stage,
      ...this.hardCopiesPatch(this.editDraft),
    }, this.checklistAction());
    this.setChecklistDirty(true);
    this.toast.success(`"${label}" added to the checklist. Select "${this.saveChecklistLabel()}" to publish it.`);
    this.closeDocumentDialog();
  }

  protected confirmEditDocument(): void {
    const type = this.selectedPermitType();
    const id = this.editingDocumentId();
    if (!type || !id || !this.canConfigureRequirements()) {
      this.toast.error("You don't have permission to configure requirements.");
      return;
    }
    const problem = this.draftProblem();
    if (problem) {
      this.toast.error(problem);
      return;
    }
    const label = this.editDraft.label.trim();
    this.requirementsConfig.updateDocument(type, id, {
      label,
      required: this.editDraft.required,
      description: this.editDraft.description.trim() || undefined,
      stage: this.editDraft.stage,
      reviewingDepartmentId: departmentForStage(this.editDraft.stage),
      ...this.hardCopiesPatch(this.editDraft),
    }, this.checklistAction());
    this.setChecklistDirty(true);
    this.toast.success(`"${label}" updated. Select "${this.saveChecklistLabel()}" to publish it.`);
    this.closeDocumentDialog();
  }

  /** "Hard copies: 2", in the Citizen Portal's words, and the office's note; `online` when none are asked for. */
  protected hardCopiesCell(doc: RequirementDocument): { text: string; note: string | null; online: boolean } {
    const { hardCopies, hardCopyNote } = hardCopiesOf({ ...doc, stage: stageOf(doc) });
    return { text: hardCopiesText(hardCopies), note: hardCopyNote, online: hardCopies === 0 };
  }

  /** Archive asks first (the portal's archive confirm), then takes the row out of the draft. */
  protected readonly archiveDocumentTarget = signal<RequirementDocument | null>(null);

  protected requestArchiveDocument(doc: RequirementDocument): void {
    if (!this.canConfigureRequirements()) return;
    this.archiveDocumentTarget.set(doc);
  }

  protected archiveDocumentMessage(): string {
    const action = this.checklistAction();
    const list = action === undefined ? 'this checklist' : `the ${action} checklist`;
    return `It comes off ${list} for new applications when you select "${this.saveChecklistLabel()}". Applications already filed `
      + 'keep it, and it can be restored from the Archive.';
  }

  protected confirmArchiveDocument(): void {
    const doc = this.archiveDocumentTarget();
    this.archiveDocumentTarget.set(null);
    if (doc) this.removeDocument(doc);
  }

  protected removeDocument(doc: RequirementDocument): void {
    const type = this.selectedPermitType();
    if (!type || !this.canConfigureRequirements()) {
      this.toast.error("You don't have permission to configure requirements.");
      return;
    }
    this.requirementsConfig.removeDocument(type, doc.id, this.checklistAction());
    this.setChecklistDirty(true);
    this.toast.success(
      `"${doc.label}" taken out of the draft. Select "${this.saveChecklistLabel()}" to publish it — it is then archived, `
      + 'not deleted, and can be restored from the Archive.',
    );
  }

  protected resetDocumentsToDefault(): void {
    const type = this.selectedPermitType();
    if (!type || !this.canConfigureRequirements()) {
      this.toast.error("You don't have permission to configure requirements.");
      return;
    }
    this.requirementsConfig.resetToDefault(type, this.checklistAction());
    this.setChecklistDirty(true);
    this.toast.success(`Checklist reset to default in this draft. Select "${this.saveChecklistLabel()}" to publish it.`);
  }

  /**
   * Batches the whole current draft into one `PUT` — there is no per-document
   * write route server-side, and the server archives every row the list
   * leaves out. For Building Permit that is the selected action's whole list
   * (`?applicationAction=`); the other two actions' lists are untouched.
   */
  protected async saveChecklist(): Promise<void> {
    const type = this.selectedPermitType();
    if (!type || !this.canConfigureRequirements()) {
      this.toast.error("You don't have permission to configure requirements.");
      return;
    }
    const action = this.checklistAction();
    const key = this.checklistKey();
    this.savingChecklist.set(true);
    try {
      const result = await this.requirementsConfig.saveDocuments(type, action);
      if (result.kind === 'done') {
        // The list that was saved, even if the officer switched action meanwhile.
        this.dirtyChecklists.update((keys) => new Set([...keys].filter((k) => k !== key)));
        this.toast.success(action === undefined ? 'Checklist saved.' : `Checklist for ${action} applications saved.`);
      } else {
        const message =
          result.kind === 'unavailable' ? 'This deployment cannot save the checklist yet.' : result.message;
        this.toast.error(message);
      }
    } finally {
      this.savingChecklist.set(false);
    }
  }

  // ---- Permit Types: who may apply (server migration 068) -----------------
  // By law (PD 1096) every permit type is open to both a private individual
  // and a business; the LGU restricts one only if a local ordinance does,
  // and the server then refuses the other kind at filing. Saved on its own,
  // straight away — not part of the checklist's batched save — and confirmed
  // first whenever it narrows who may apply.

  protected readonly applicantKindOptions: readonly { kind: ApplicantKind; label: string }[] = [
    { kind: 'residential', label: 'Private individual' },
    { kind: 'business', label: 'Business' },
  ];

  protected readonly savingApplicantKinds = signal(false);
  /** The narrower answer waiting on the officer's confirmation. */
  protected readonly restrictTarget = signal<{ permitType: PermitType; kinds: readonly ApplicantKind[] } | null>(null);

  protected readonly selectedApplicantKinds = computed<readonly ApplicantKind[]>(() => {
    const type = this.selectedPermitType();
    return type ? this.requirementsConfig.applicantKindsFor(type) : BOTH_APPLICANT_KINDS;
  });

  /**
   * Shown once the server has said who may apply for this type — never from
   * an older server (nothing there to change) — and not for a retired BFP
   * type, which nobody files any more.
   */
  protected readonly showWhoMayApply = computed(() => {
    const type = this.selectedPermitType();
    return !!type && !RETIRED_PERMIT_TYPES.has(type) && this.requirementsConfig.applicantKindsKnown(type);
  });

  protected readonly applicantKindsLabel = applicantKindsLabel;

  /** The last box still checked cannot be cleared: someone must be able to apply. */
  protected isLastOpenKind(kind: ApplicantKind): boolean {
    const kinds = this.selectedApplicantKinds();
    return kinds.length === 1 && kinds[0] === kind;
  }

  protected onApplicantKindChange(kind: ApplicantKind, event: Event): void {
    const input = event.target as HTMLInputElement;
    const checked = input.checked;
    // The box shows what the server holds, never an unsaved click: put it back
    // now, and let the store's answer move it once a save lands.
    input.checked = !checked;
    const type = this.selectedPermitType();
    if (!type || !this.canConfigureRequirements()) {
      this.toast.error("You don't have permission to change who may apply.");
      return;
    }
    const current = this.selectedApplicantKinds();
    const next = BOTH_APPLICANT_KINDS.filter((k) => (k === kind ? checked : current.includes(k)));
    if (next.length === 0) {
      this.toast.error('At least one kind of applicant must be able to apply.');
      return;
    }
    if (next.length < current.length) {
      this.restrictTarget.set({ permitType: type, kinds: next });
      return;
    }
    void this.saveApplicantKinds(type, next);
  }

  protected restrictMessage(target: { permitType: PermitType; kinds: readonly ApplicantKind[] }): string {
    const onlyBusiness = target.kinds[0] === 'business';
    return `${onlyBusiness ? 'Only businesses' : 'Only private individuals'} will be able to apply for a `
      + `${target.permitType}. The citizen portal, the mobile app and the counter will refuse an application filed as `
      + `${onlyBusiness ? 'Private individual' : 'Business'}. By law (PD 1096) every permit type is open `
      + 'to both: restrict one only if a local ordinance requires it.';
  }

  protected confirmRestrict(): void {
    const target = this.restrictTarget();
    this.restrictTarget.set(null);
    if (target) void this.saveApplicantKinds(target.permitType, target.kinds);
  }

  private async saveApplicantKinds(type: PermitType, kinds: readonly ApplicantKind[]): Promise<void> {
    if (!this.canConfigureRequirements()) {
      this.toast.error("You don't have permission to change who may apply.");
      return;
    }
    this.savingApplicantKinds.set(true);
    try {
      const result = await this.requirementsConfig.saveApplicantKinds(type, kinds);
      if (result.kind === 'done') {
        this.toast.success(`Who may apply for ${type} saved: ${applicantKindsLabel(result.applicantKinds)}.`);
      } else {
        this.toast.error(
          result.kind === 'unavailable' ? 'This deployment cannot change who may apply yet.' : result.message,
        );
      }
    } finally {
      this.savingApplicantKinds.set(false);
    }
  }

  /**
   * Reads back, from the server, what this browser session did not do itself.
   *
   * `PermitReleaseSessionCache` was written when `GET /staff/applications/:id`
   * carried neither the permit nor the release, so a permit generated by
   * another officer — or in a session before this page was opened — could
   * only be shown as "Not available in this session". The detail route has
   * carried `permit` and `release` since; found live on 2026-09-20, when a
   * permit generated minutes earlier on the Applications page showed that
   * placeholder here after a reload, while FP-2026-000001 sat in the
   * database. The cache stays the single place the template reads from;
   * this just fills it from the record instead of only from this session's
   * own clicks. Best-effort per row: a row whose detail fails keeps showing
   * the honest placeholder rather than blocking the queue.
   */
  private async hydrateFromServer(): Promise<void> {
    const pending = this.rows().filter((row) => this.sessionCache.permitFor(row.id) === undefined);
    await Promise.all(pending.map(async (row) => {
      const result = await this.applicationsApi.detail(row.id);
      if (result.kind !== 'ok') return;
      const { permit, release } = result.detail;
      if (permit) {
        this.sessionCache.recordPermit(row.id, { permitNumber: permit.permitNumber, issuedDate: permit.issuedDate });
      }
      // A permit sent by courier carries the server's own placeholder there
      // ("Delivered by courier"): not a place to claim it, so not kept as one.
      if (release?.claimLocation && release.claimLocation !== COURIER_CLAIM_PLACEHOLDER) {
        this.sessionCache.recordPreparation(row.id, {
          claimLocation: release.claimLocation,
          officeHours: release.officeHours ?? '',
          bringWithYou: release.bringWithYou ?? [],
        });
      }
      if (release?.releasedAt && release.claimantName && release.method) {
        this.sessionCache.recordRelease(row.id, {
          claimantName: release.claimantName, method: release.method, releasedAt: release.releasedAt,
        });
      }
    }));
  }

  // ---- Release Queue -------------------------------------------------------
  // Every row is an application whose permit has actually been generated —
  // read from the same store Applications/Payments/Dashboard read, filtered
  // on the real `lifecycleStatus` values a generated permit can produce.

  protected readonly rows = computed<ReleaseRow[]>(() => {
    return this.store
      .applications()
      .filter((app) => RELEASE_QUEUE_STAGES.has(app.lifecycleStatus))
      .map((app): ReleaseRow => {
        const stage = app.lifecycleStatus as PermitStage;
        const cached = this.sessionCache.permitFor(app.id);
        const seedPermit = this.store.isSeedData() ? this.store.getPermit(app.id) : undefined;
        return {
          id: app.id,
          referenceNumber: app.referenceNumber ?? '',
          applicant: app.applicant,
          applicantSort: app.applicantNameSort?.trim() || app.applicant,
          applicantHasPhoto: app.applicantHasPhoto,
          businessId: app.businessId,
          businessName: app.businessName,
          city: app.location,
          type: app.permitType,
          permitType: app.permitType,
          receiveBy: app.receiveBy === 'delivery' ? 'delivery' : 'pickup',
          delivery: app.delivery ?? null,
          receiveByLabel: receiveByLabel(app.receiveBy, app.delivery),
          approvalStatus: 'Approved',
          paymentStatus: app.paymentStatus,
          permitStage: stage,
          displayStatus: displayStatusFor(stage),
          permitNumber: cached?.permitNumber ?? seedPermit?.permitNumber ?? 'Not available in this session',
          version: app.version,
          submittedAt: app.dateValue,
          completedAt: app.completedAt,
        };
      });
  });

  // Ring totals are derived from the same rows() the table shows.
  protected readonly ringStats = computed<RingStat[]>(() => {
    const rows = this.rows();
    const total = rows.length || 1;
    const awaiting = rows.filter((r) => r.displayStatus === 'Awaiting Preparation').length;
    const ready = rows.filter((r) => r.displayStatus === 'Ready for Release').length;
    const outForDelivery = rows.filter((r) => r.displayStatus === 'Out for Delivery').length;
    const released = rows.filter((r) => r.displayStatus === 'Released').length;
    return [
      {
        label: 'Awaiting Preparation',
        value: formatCount(awaiting),
        icon: 'clock',
        tone: 'warning',
        illustration: 'prep',
        pct: Math.round((awaiting / total) * 100),
        isTotal: false,
        support: `${Math.round((awaiting / total) * 100)}% of total release`,
      },
      {
        label: 'Ready for Release',
        value: formatCount(ready),
        icon: 'clock',
        tone: 'info',
        illustration: 'permit',
        pct: Math.round((ready / total) * 100),
        isTotal: false,
        support: `${Math.round((ready / total) * 100)}% of total release`,
      },
      {
        label: 'Out for Delivery',
        value: formatCount(outForDelivery),
        icon: 'truck',
        tone: 'violet',
        illustration: 'delivery',
        pct: Math.round((outForDelivery / total) * 100),
        isTotal: false,
        support: `${Math.round((outForDelivery / total) * 100)}% of total release`,
      },
      {
        label: 'Released',
        value: formatCount(released),
        icon: 'check-circle',
        tone: 'success',
        illustration: 'success',
        pct: Math.round((released / total) * 100),
        isTotal: false,
        support: `${Math.round((released / total) * 100)}% of total release`,
      },
      this.avgProcessingTimeStat(rows),
    ];
  });

  /**
   * Real elapsed days from submission to release, per released row —
   * `completedAt` is the server's own `application_transitions` timestamp
   * (`staff-queue.service.ts`), not a client-side guess, so this is a real
   * average and a real sparkline, not sample data standing in for one.
   *
   * A row missing `completedAt` (seed/demo data, or a real one the server
   * genuinely has no transition record for) is left out of both the average
   * and the count reported in `support` — never coerced to zero, which would
   * silently understate the real figure.
   */
  private avgProcessingTimeStat(rows: readonly ReleaseRow[]): RingStat {
    const processingDays = rows
      .filter((r): r is ReleaseRow & { completedAt: Date } =>
        r.displayStatus === 'Released' && r.completedAt instanceof Date)
      .map((r) => (r.completedAt.getTime() - r.submittedAt.getTime()) / 86_400_000)
      .filter((days) => days >= 0);

    const average = processingDays.length > 0
      ? processingDays.reduce((sum, d) => sum + d, 0) / processingDays.length
      : null;

    return {
      label: 'Avg. processing time',
      value: average === null ? '—' : average.toFixed(1),
      unit: average === null ? '' : 'days',
      icon: 'clock',
      tone: 'info',
      illustration: 'time',
      pct: 0,
      isTotal: true,
      support: processingDays.length > 0
        ? `Submission to release, across ${plural(processingDays.length, 'released permit')} with a recorded release date`
        : 'No released permit here yet has a recorded release date to measure from',
      // A sparkline needs 2+ points to read as a line rather than a single
      // dot — kpi-card itself already refuses to render one below that.
      sparkline: processingDays.length >= 2 ? processingDays : undefined,
    };
  }

  protected readonly page = signal(1);
  protected readonly pageSize = 10;
  protected readonly searchTerm = signal('');
  protected readonly statusFilter = signal<'All' | DisplayStatus>('All');
  protected readonly statusOptions: DisplayStatus[] = [
    'Awaiting Preparation',
    'Ready for Release',
    'Out for Delivery',
    'Released',
  ];

  protected readonly activeFilterCount = computed(() => (this.statusFilter() === 'All' ? 0 : 1));

  protected clearFilters(): void {
    this.statusFilter.set('All');
  }

  protected readonly filteredRows = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const status = this.statusFilter();
    return this.rows().filter((r) => {
      if (status !== 'All' && r.displayStatus !== status) return false;
      if (!term) return true;
      return (
        r.id.toLowerCase().includes(term) ||
        r.referenceNumber.toLowerCase().includes(term) ||
        r.applicant.toLowerCase().includes(term) ||
        r.businessName.toLowerCase().includes(term) ||
        r.city.toLowerCase().includes(term) ||
        (r.type?.toLowerCase().includes(term) ?? false) ||
        (r.delivery?.trackingNumber?.toLowerCase().includes(term) ?? false)
      );
    });
  });

  protected readonly pagedRows = computed(() => {
    const start = (this.page() - 1) * this.pageSize;
    return this.filteredRows().slice(start, start + this.pageSize);
  });

  protected onSearchChange(): void {
    this.page.set(1);
  }

  openApplicationRecord(row: ReleaseRow): void {
    this.router.navigateByUrl(`/applications/${row.id}`);
  }

  // ---- Selection + bulk export ------------------------------------------

  protected readonly selectedIds = signal<ReadonlySet<string>>(new Set());

  protected isSelected(row: ReleaseRow): boolean {
    return this.selectedIds().has(row.id);
  }

  protected readonly allVisibleSelected = computed(() => {
    const visible = this.filteredRows();
    return visible.length > 0 && visible.every((row) => this.selectedIds().has(row.id));
  });

  protected toggleRowSelected(row: ReleaseRow): void {
    this.selectedIds.update((current) => {
      const next = new Set(current);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  }

  protected toggleSelectAll(): void {
    const visible = this.filteredRows();
    const allSelected = this.allVisibleSelected();
    this.selectedIds.update((current) => {
      const next = new Set(current);
      for (const row of visible) {
        if (allSelected) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  }

  // ---- Export -------------------------------------------------------------

  private releaseCsvRow(row: ReleaseRow) {
    return {
      // "Application no." is the reference an applicant quotes; the internal id is never shown under it (EV-12).
      'Application no.': row.referenceNumber || '—',
      // Exports list people by the sorted name ("Dela Cruz, Juan S. Jr.").
      Applicant: row.applicantSort,
      'Business ID': row.businessId,
      'Applying as': applicantLabel(row),
      Location: row.city,
      Type: row.type,
      'Receive by': row.receiveByLabel,
      'Approval status': row.approvalStatus,
      'Payment status': row.paymentStatus,
      'Permit status': row.displayStatus,
      'Permit no.': row.permitNumber,
    };
  }

  protected exportVisible(): void {
    const rows = this.filteredRows();
    // `downloadCsv` writes nothing for an empty set, so "Exported 0 rows."
    // announced a file that was never created.
    if (rows.length === 0) {
      this.toast.info('Nothing to export — no rows match the current view.');
      return;
    }
    downloadCsv(
      'permit-releases',
      rows.map((row) => this.releaseCsvRow(row)),
    );
    this.toast.success(`Exported ${plural(rows.length, 'row')}.`);
  }

  protected exportSelected(): void {
    const ids = this.selectedIds();
    const rows = this.rows().filter((row) => ids.has(row.id));
    if (rows.length === 0) {
      this.toast.info('Nothing to export — select at least one row first.');
      return;
    }
    downloadCsv(
      'permit-releases-selected',
      rows.map((row) => this.releaseCsvRow(row)),
    );
    this.toast.success(`Exported ${plural(rows.length, 'row')}.`);
  }

  // ---- Print (preview-only; nothing is generated here — see Applications'
  // own Generate action, the only place `staff:approve` is actually held) --

  protected readonly showPrintModal = signal(false);
  protected readonly printTarget = signal<ReleaseRow | null>(null);

  printPermit(row?: ReleaseRow): void {
    // The bulk toolbar button (no row) used to open an empty "Ready for
    // Release batch — printed 0 records" summary whenever nothing was
    // actually ready — a blank print dialog with nothing to explain it
    // (found live 2026-09-20). A specific row's own Print always has
    // exactly one target, so this only ever applies to the bulk case.
    if (!row && this.rows().filter((r) => r.displayStatus === 'Ready for Release').length === 0) {
      this.toast.error('No permits are ready for release right now.');
      return;
    }
    this.printTarget.set(row ?? null);
    this.showPrintModal.set(true);
  }

  /** Permits the bulk Print can print: the Ready for Release rows (see printPermit). */
  protected readonly readyToPrint = computed(() => this.rows().filter((r) => r.displayStatus === 'Ready for Release').length);

  protected readonly printRows = computed(() => {
    const target = this.printTarget();
    if (target) return [target];
    return this.rows().filter((r) => r.displayStatus === 'Ready for Release');
  });

  printPdf(): void {
    window.print();
  }

  closeModal(): void {
    this.showPrintModal.set(false);
    this.printTarget.set(null);
  }

  // ---- Prepare Release ------------------------------------------------------
  // The real precondition to Release below — the server refuses `release`
  // outright without a prior successful `release-preparation` call.

  protected readonly prepareReleaseTarget = signal<ReleaseRow | null>(null);
  protected readonly preparingRelease = signal(false);
  protected readonly prepareReleaseError = signal('');
  protected claimLocation = '';
  protected officeHours = '';
  protected bringWithYouText = '';

  protected requestPrepareRelease(row: ReleaseRow): void {
    if (!this.canRelease() || row.permitStage !== 'Permit Generated') return;
    this.claimLocation = '';
    this.officeHours = '';
    this.bringWithYouText = '';
    this.prepareReleaseError.set('');
    this.prepareReleaseTarget.set(row);
  }

  protected cancelPrepareRelease(): void {
    this.prepareReleaseTarget.set(null);
  }

  /** The last successful act on an application, shown inline in its Release Actions panel — see the template's own comment. */
  protected readonly actionNotice = signal<{ applicationId: string; text: string } | null>(null);

  protected async confirmPrepareRelease(): Promise<void> {
    const row = this.prepareReleaseTarget();
    if (!row) return;
    const claimLocation = this.claimLocation.trim();
    const officeHours = this.officeHours.trim();
    if (!claimLocation || !officeHours) {
      const message = 'Claim location and office hours are required.';
      this.prepareReleaseError.set(message);
      this.toast.error(message);
      return;
    }
    const bringWithYou = this.bringWithYouText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    this.preparingRelease.set(true);
    try {
      const result = await this.permitReleaseApi.prepareRelease(row.id, {
        claimLocation,
        officeHours,
        bringWithYou: bringWithYou.length > 0 ? bringWithYou : undefined,
      });
      if (result.kind !== 'done') {
        const message =
          result.kind === 'unavailable' ? 'This deployment cannot prepare releases yet.' : result.message;
        this.prepareReleaseError.set(message);
        this.toast.error(message);
        return;
      }
      this.sessionCache.recordPreparation(row.id, { claimLocation, officeHours, bringWithYou });
      // The server makes `Permit Generated -> Ready for Release` itself now
      // and reports the status; the hop is a fallback for an older server or
      // a refused move (no `expectedVersion`: the server's own move already
      // advanced the version this row remembers).
      if (result.lifecycleStatus === 'Ready for Release') {
        this.toast.success('Release prepared.');
        this.actionNotice.set({
          applicationId: row.id,
          text: `Release prepared — claim at ${claimLocation}, ${officeHours}. The applicant has been notified and the permit is now Ready for Release.`,
        });
      } else {
        const transitionResult = await this.applicationsApi.transition(row.id, 'Ready for Release');
        if (transitionResult.kind !== 'done') {
          const message =
            transitionResult.kind === 'unavailable'
              ? 'this deployment cannot update it yet.'
              : transitionResult.message;
          this.toast.error(`Release prepared, but the status update failed — ${message} Reload and try again.`);
        } else {
          this.toast.success('Release prepared.');
        }
      }
      this.prepareReleaseTarget.set(null);
      await this.loader.reload();
    } finally {
      this.preparingRelease.set(false);
    }
  }

  // ---- Release (claim) ----------------------------------------------------
  // Requires an existing prepared release — enforced by the server, not this
  // page. On success, chains both remaining real transitions
  // (`Ready for Release -> Released -> Completed`) in the one click, since
  // that already matches how a single "Release" action reads to an officer.

  protected readonly releaseTarget = signal<ReleaseRow | null>(null);
  protected readonly releaseError = signal('');
  protected readonly releasingPermit = signal(false);
  protected claimantName = '';
  protected releaseMethod: ReleaseMethod = 'Physical Claim';
  /**
   * The proof shown at the counter (QA TC-14, 2026-10-03): a name alone did
   * not say the permit went to the right person. The ID presented is always
   * asked; the authorization only for a representative.
   */
  protected releaseIdPresented = '';
  protected releaseAuthorization = '';

  protected requestRelease(row: ReleaseRow): void {
    if (!this.canRelease() || row.permitStage !== 'Ready for Release') return;
    this.claimantName = row.applicant;
    this.releaseMethod = 'Physical Claim';
    this.releaseIdPresented = '';
    this.releaseAuthorization = '';
    this.releaseError.set('');
    this.releaseTarget.set(row);
  }

  protected cancelRelease(): void {
    this.releaseTarget.set(null);
  }

  /**
   * An applicant who asked for delivery but came to the counter (migration
   * 070): the release goes ahead, and the server drops the delivery request.
   * Said before the officer confirms, not discovered after.
   */
  protected releaseDeliveryWarning(row: ReleaseRow): string | null {
    if (row.receiveBy !== 'delivery' || !row.delivery) return null;
    if (row.delivery.status === 'requested') {
      return `The applicant asked for delivery to ${row.delivery.city || 'their address'}. Releasing it here cancels that.`;
    }
    if (row.delivery.status === 'returned') {
      return 'The courier brought this permit back. Releasing it here closes the delivery.';
    }
    return null;
  }

  protected async confirmRelease(): Promise<void> {
    const row = this.releaseTarget();
    if (!row) return;
    const claimant = this.claimantName.trim();
    if (!claimant) {
      const message = 'Claimant name is required.';
      this.releaseError.set(message);
      this.toast.error(message);
      return;
    }
    const idPresented = this.releaseIdPresented.trim();
    const authorization = this.releaseAuthorization.trim();
    const missing = !idPresented
      ? 'Record the ID the claimant presented (type and number).'
      : this.releaseMethod === 'Authorized Representative' && !authorization
        ? "Record the representative's authorization (a letter or SPA, and from whom)."
        : null;
    if (missing !== null) {
      this.releaseError.set(missing);
      this.toast.error(missing);
      return;
    }
    this.releasingPermit.set(true);
    try {
      const result = await this.permitReleaseApi.release(row.id, {
        claimantName: claimant,
        method: this.releaseMethod,
        idPresented,
        ...(this.releaseMethod === 'Authorized Representative' ? { authorization } : {}),
      });
      if (result.kind !== 'done') {
        const message =
          result.kind === 'unavailable' ? 'This deployment cannot release permits yet.' : result.message;
        this.releaseError.set(message);
        this.toast.error(message);
        return;
      }
      this.sessionCache.recordRelease(row.id, {
        claimantName: claimant,
        method: this.releaseMethod,
        releasedAt: result.releasedAt,
      });
      // The server carries the application `Ready for Release -> Released ->
      // Completed` itself now and reports where it landed. Only when it did
      // not (older server, or a refused move) does this page make the hops.
      if (result.lifecycleStatus === 'Completed') {
        this.toast.success(`Permit released to ${claimant}.`);
        this.actionNotice.set({
          applicationId: row.id,
          text: `Permit released to ${claimant} (${choiceLabel('releaseMethod', this.releaseMethod).toLowerCase()}). The application is now Completed and the applicant has been notified.`,
        });
      } else {
        const releasedTransition = result.lifecycleStatus === 'Released'
          ? ({ kind: 'done' } as const)
          : await this.applicationsApi.transition(row.id, 'Released');
        if (releasedTransition.kind !== 'done') {
          const message =
            releasedTransition.kind === 'unavailable'
              ? 'this deployment cannot update it yet.'
              : releasedTransition.message;
          this.toast.error(`Permit released to ${claimant}, but the status update failed — ${message} Reload and try again.`);
        } else {
          const completedTransition = await this.applicationsApi.transition(row.id, 'Completed');
          if (completedTransition.kind !== 'done') {
            const message =
              completedTransition.kind === 'unavailable'
                ? 'this deployment cannot update it yet.'
                : completedTransition.message;
            this.toast.error(
              `Permit released to ${claimant}, but marking it Completed failed — ${message} Reload and try again.`,
            );
          } else {
            this.toast.success(`Permit released to ${claimant}.`);
          }
        }
      }
      this.releaseTarget.set(null);
      await this.loader.reload();
    } finally {
      this.releasingPermit.set(false);
    }
  }

  protected readonly view = signal<'list' | 'detail'>('list');
  /**
   * The open row, read from the live queue rather than kept as the copy the
   * list was showing: after Send by courier, Mark delivered or Prepare
   * Release, the queue reloads and the panel must show where the application
   * now stands, with the next act -- not the act just done, offered again.
   */
  private readonly selectedId = signal<string | null>(null);
  private readonly selectedSnapshot = signal<ReleaseRow | null>(null);
  protected readonly selectedRow = computed<ReleaseRow | null>(() => {
    const id = this.selectedId();
    if (id === null) return null;
    return this.rows().find((row) => row.id === id) ?? this.selectedSnapshot();
  });

  protected readonly previewTarget = signal<ReleaseRow | null>(null);

  protected previewPermit(row: ReleaseRow): void {
    this.previewTarget.set(row);
  }

  protected closePermitPreview(): void {
    this.previewTarget.set(null);
  }

  // Separate from previewTarget/kind="permit" above — <app-document-preview>
  // takes one fixed `kind` per instance, so viewing the payment receipt
  // needs its own target/instance rather than a second value the same
  // signal could hold.
  protected readonly receiptPreviewTarget = signal<ReleaseRow | null>(null);

  protected previewReceipt(row: ReleaseRow): void {
    this.receiptPreviewTarget.set(row);
  }

  protected closeReceiptPreview(): void {
    this.receiptPreviewTarget.set(null);
  }

  openDetail(row: ReleaseRow): void {
    this.selectedSnapshot.set(row);
    this.selectedId.set(row.id);
    this.view.set('detail');
    if (row.receiveBy === 'delivery') void this.loadDelivery(row.id);
  }

  // ---- Delivery by courier (migration 070) ---------------------------------
  // The applicant chose delivery: the releasing officer sends the permit by
  // courier (no release preparation needed), records that the courier
  // delivered it or brought it back, and closes one the applicant never
  // confirmed, from the courier's proof, seven days after it was delivered.
  // A pick-up application is untouched by all of this.

  protected readonly canDeliver = computed(() => {
    const role = this.session.authority();
    return role ? ACTION_PERMISSIONS.deliverPermit(role) : false;
  });

  /** The open application's full delivery record (recipient, address, courier, dates), read from its detail. */
  protected readonly deliveryRecord = signal<{ applicationId: string; delivery: DeliveryView | null } | null>(null);
  protected readonly deliveryLoadError = signal('');

  protected deliveryFor(row: ReleaseRow): DeliveryView | null {
    const record = this.deliveryRecord();
    return record !== null && record.applicationId === row.id ? record.delivery : null;
  }

  private async loadDelivery(applicationId: string): Promise<void> {
    this.deliveryLoadError.set('');
    const result = await this.applicationsApi.detail(applicationId);
    if (this.selectedId() !== applicationId && this.dispatchTarget()?.id !== applicationId
      && this.deliveredTarget()?.id !== applicationId) {
      return;
    }
    if (result.kind !== 'ok') {
      this.deliveryLoadError.set(result.kind === 'failed'
        ? `The delivery address could not be read: ${result.message}`
        : 'The delivery address could not be read.');
      return;
    }
    this.deliveryRecord.set({ applicationId, delivery: result.detail.delivery ?? null });
  }

  /** Whether the permit can go to a courier now: delivery chosen, generated, not already out. */
  protected canSendByCourier(row: ReleaseRow): boolean {
    return this.canDeliver() && row.receiveBy === 'delivery' && canDispatch(row.permitStage, row.delivery);
  }

  protected canMarkDelivered(row: ReleaseRow): boolean {
    return this.canDeliver() && row.permitStage === 'Out for Delivery' && row.delivery?.status === 'out-for-delivery';
  }

  protected canMarkReturned(row: ReleaseRow): boolean {
    return this.canDeliver() && row.permitStage === 'Out for Delivery'
      && (row.delivery?.status === 'out-for-delivery' || row.delivery?.status === 'delivered');
  }

  /** Close delivery: offered once delivered; enabled from `closableFrom` (read from the full record). */
  protected closeDeliveryState(row: ReleaseRow): { applies: boolean; canClose: boolean; message: string | null } {
    if (!this.canDeliver() || row.permitStage !== 'Out for Delivery' || row.delivery?.status !== 'delivered') {
      return { applies: false, canClose: false, message: null };
    }
    const full = this.deliveryFor(row);
    // Not read yet: shown, but not offered until the date is known.
    if (full === null) return { applies: true, canClose: false, message: 'Reading the delivery date…' };
    return closeState(full, manilaToday());
  }

  /** The status block's sentence for a delivery, in place of the pick-up one. */
  protected deliveryNote(row: ReleaseRow): string {
    const d = row.delivery;
    if (!d) return '';
    const full = this.deliveryFor(row);
    switch (d.status) {
      case 'requested':
        return `The applicant asked for delivery to ${d.city}. Send it by courier once it is ready; no release preparation is needed.`;
      case 'out-for-delivery':
        return `With ${d.courier ?? 'the courier'}, tracking no. ${d.trackingNumber ?? '—'}`
          + `${full?.sentOn ? `, sent ${formatDay(full.sentOn)}` : ''}. `
          + 'Mark it delivered when the courier’s tracking shows it arrived.';
      case 'delivered':
        return `The courier delivered it${full?.deliveredOn ? ` on ${formatDay(full.deliveredOn)}` : ''}. `
          + 'Waiting for the applicant to confirm they received it.';
      case 'returned':
        return `The courier brought it back${full?.returnReason ? `: ${full.returnReason}` : ''}. `
          + 'It can be claimed at the office, or sent again.';
      case 'received':
        return 'The applicant confirmed they received it.';
      case 'closed':
        return 'Closed by the office from the courier’s proof of delivery.';
      default:
        return '';
    }
  }

  /** After a delivery act: the queue and the open record, read again. */
  private async afterDeliveryAct(row: ReleaseRow, notice: string, toast: string): Promise<void> {
    this.toast.success(toast);
    this.actionNotice.set({ applicationId: row.id, text: notice });
    await this.loader.reload();
    await this.loadDelivery(row.id);
  }

  // Send by courier -----------------------------------------------------------

  protected readonly couriers = COURIERS;
  protected readonly otherCourier = OTHER_COURIER;
  protected readonly dispatchTarget = signal<ReleaseRow | null>(null);
  protected readonly dispatching = signal(false);
  protected readonly dispatchError = signal('');
  protected dispatchCourier = COURIERS[0];
  protected dispatchOtherCourier = '';
  protected dispatchTracking = '';
  protected dispatchSentOn = '';
  /** Today in the Philippines: the latest date a permit can have been sent or delivered. */
  protected maxDeliveryDate = manilaToday();

  protected requestDispatch(row: ReleaseRow): void {
    if (!this.canSendByCourier(row)) return;
    this.maxDeliveryDate = manilaToday();
    this.dispatchCourier = COURIERS[0];
    this.dispatchOtherCourier = '';
    this.dispatchTracking = '';
    this.dispatchSentOn = this.maxDeliveryDate;
    this.dispatchError.set('');
    this.dispatchTarget.set(row);
    if (this.deliveryFor(row) === null) void this.loadDelivery(row.id);
  }

  protected cancelDispatch(): void {
    this.dispatchTarget.set(null);
  }

  protected async confirmDispatch(): Promise<void> {
    const row = this.dispatchTarget();
    if (!row || this.dispatching()) return;
    const courier = courierName(this.dispatchCourier, this.dispatchOtherCourier);
    const tracking = this.dispatchTracking.trim();
    const problem = courier.length < 2
      ? (this.dispatchCourier === OTHER_COURIER ? 'Name the courier.' : 'Choose the courier.')
      : tracking.length < 3
        ? 'Record the tracking number: the applicant follows the parcel with it.'
        : !this.dispatchSentOn
          ? 'Give the date it was sent.'
          : this.dispatchSentOn > manilaToday()
            ? 'The date sent cannot be in the future.'
            : null;
    if (problem !== null) {
      this.dispatchError.set(problem);
      return;
    }
    this.dispatching.set(true);
    try {
      const result = await this.deliveryApi.dispatch(row.id, {
        courier, trackingNumber: tracking, sentOn: this.dispatchSentOn,
      });
      if (result.kind !== 'done') {
        const message = result.kind === 'unavailable' ? 'This deployment cannot send permits by courier yet.' : result.message;
        this.dispatchError.set(message);
        this.toast.error(message);
        return;
      }
      this.dispatchTarget.set(null);
      await this.afterDeliveryAct(
        row,
        `Sent by ${courier}, tracking no. ${tracking}. The applicant has been told, and the application is now Out for Delivery.`,
        `Sent by courier: ${courier}, tracking no. ${tracking}.`,
      );
    } finally {
      this.dispatching.set(false);
    }
  }

  // Mark delivered --------------------------------------------------------------

  protected readonly deliveredTarget = signal<ReleaseRow | null>(null);
  protected readonly markingDelivered = signal(false);
  protected readonly deliveredError = signal('');
  protected deliveredOn = '';
  protected deliveredProof = '';

  protected requestMarkDelivered(row: ReleaseRow): void {
    if (!this.canMarkDelivered(row)) return;
    this.maxDeliveryDate = manilaToday();
    this.deliveredOn = this.maxDeliveryDate;
    this.deliveredProof = '';
    this.deliveredError.set('');
    this.deliveredTarget.set(row);
    if (this.deliveryFor(row) === null) void this.loadDelivery(row.id);
  }

  protected cancelMarkDelivered(): void {
    this.deliveredTarget.set(null);
  }

  protected async confirmMarkDelivered(): Promise<void> {
    const row = this.deliveredTarget();
    if (!row || this.markingDelivered()) return;
    const sentOn = this.deliveryFor(row)?.sentOn ?? null;
    const problem = !this.deliveredOn
      ? 'Give the date the courier delivered it.'
      : this.deliveredOn > manilaToday() || (sentOn !== null && this.deliveredOn < sentOn)
        ? 'The delivery date must be between the date sent and today.'
        : null;
    if (problem !== null) {
      this.deliveredError.set(problem);
      return;
    }
    this.markingDelivered.set(true);
    try {
      const proof = this.deliveredProof.trim();
      const result = await this.deliveryApi.markDelivered(row.id, {
        deliveredOn: this.deliveredOn, ...(proof ? { proofReference: proof } : {}),
      });
      if (result.kind !== 'done') {
        const message = result.kind === 'unavailable' ? 'This deployment cannot record deliveries yet.' : result.message;
        this.deliveredError.set(message);
        this.toast.error(message);
        return;
      }
      this.deliveredTarget.set(null);
      const until = result.delivery.closableFrom
        ? ` If they do not, it can be closed from ${formatDay(result.delivery.closableFrom)}.`
        : '';
      await this.afterDeliveryAct(
        row,
        `Delivered on ${formatDay(this.deliveredOn)}. The applicant has been asked to confirm they received it.${until}`,
        'Marked delivered.',
      );
    } finally {
      this.markingDelivered.set(false);
    }
  }

  // Mark returned ---------------------------------------------------------------

  protected readonly returnedTarget = signal<ReleaseRow | null>(null);
  protected readonly markingReturned = signal(false);
  protected readonly returnedError = signal('');
  protected returnedReason = '';
  protected returnedClaimLocation = '';
  protected returnedOfficeHours = '';
  protected returnedBringText = '';

  /**
   * Where and when to claim it instead, filled in as the office last said it:
   * this permit's own release preparation if it had one, else the issuing
   * office and its hours from the office directory. The officer corrects it.
   */
  protected requestMarkReturned(row: ReleaseRow): void {
    if (!this.canMarkReturned(row)) return;
    const prepared = this.sessionCache.preparationFor(row.id);
    const office = departmentById(requirementsFor(row.permitType).responsibleDepartmentId);
    this.returnedReason = '';
    this.returnedClaimLocation = prepared?.claimLocation ?? office?.name ?? '';
    this.returnedOfficeHours = prepared?.officeHours ?? office?.officeHours ?? '';
    this.returnedBringText = (prepared?.bringWithYou ?? []).join('\n');
    this.returnedError.set('');
    this.returnedTarget.set(row);
  }

  protected cancelMarkReturned(): void {
    this.returnedTarget.set(null);
  }

  protected async confirmMarkReturned(): Promise<void> {
    const row = this.returnedTarget();
    if (!row || this.markingReturned()) return;
    const reason = this.returnedReason.trim();
    const claimLocation = this.returnedClaimLocation.trim();
    const officeHours = this.returnedOfficeHours.trim();
    const problem = reason.length < 5
      ? 'Say why the courier brought it back.'
      : !claimLocation || !officeHours
        ? 'Say where and when the applicant can claim it instead.'
        : null;
    if (problem !== null) {
      this.returnedError.set(problem);
      return;
    }
    const bringWithYou = this.returnedBringText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    this.markingReturned.set(true);
    try {
      const result = await this.deliveryApi.returned(row.id, {
        reason, claimLocation, officeHours, ...(bringWithYou.length > 0 ? { bringWithYou } : {}),
      });
      if (result.kind !== 'done') {
        const message = result.kind === 'unavailable' ? 'This deployment cannot record a returned permit yet.' : result.message;
        this.returnedError.set(message);
        this.toast.error(message);
        return;
      }
      this.sessionCache.recordPreparation(row.id, { claimLocation, officeHours, bringWithYou });
      this.returnedTarget.set(null);
      await this.afterDeliveryAct(
        row,
        `Returned by the courier. The applicant has been told to claim it at ${claimLocation}, ${officeHours}, `
          + 'or to ask for delivery again. The permit is Ready for Release.',
        'Marked returned.',
      );
    } finally {
      this.markingReturned.set(false);
    }
  }

  // Close delivery --------------------------------------------------------------

  protected readonly closeTarget = signal<ReleaseRow | null>(null);
  protected readonly closingDelivery = signal(false);
  protected readonly closeError = signal('');
  protected closeNote = '';

  protected requestCloseDelivery(row: ReleaseRow): void {
    if (!this.closeDeliveryState(row).canClose) return;
    const proof = this.deliveryFor(row)?.proofReference;
    this.closeNote = proof ? `Courier’s proof of delivery: ${proof}` : '';
    this.closeError.set('');
    this.closeTarget.set(row);
  }

  protected cancelCloseDelivery(): void {
    this.closeTarget.set(null);
  }

  protected async confirmCloseDelivery(): Promise<void> {
    const row = this.closeTarget();
    if (!row || this.closingDelivery()) return;
    const note = this.closeNote.trim();
    if (note.length < 5) {
      this.closeError.set('Say what shows it was delivered (the courier’s proof of delivery).');
      return;
    }
    this.closingDelivery.set(true);
    try {
      const result = await this.deliveryApi.close(row.id, note);
      if (result.kind !== 'done') {
        const message = result.kind === 'unavailable' ? 'This deployment cannot close deliveries yet.' : result.message;
        this.closeError.set(message);
        this.toast.error(message);
        return;
      }
      this.closeTarget.set(null);
      await this.afterDeliveryAct(
        row,
        `Delivery closed from the courier’s proof of delivery. The application is now ${result.lifecycleStatus ?? 'Completed'}.`,
        'Delivery closed.',
      );
    } finally {
      this.closingDelivery.set(false);
    }
  }

  backToList(): void {
    this.view.set('list');
  }
}
