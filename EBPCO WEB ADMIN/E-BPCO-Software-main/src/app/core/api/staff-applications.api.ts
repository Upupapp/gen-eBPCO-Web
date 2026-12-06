import { Responsibility, assignedToLabel } from '../domain/responsibility';
import { Injectable, inject } from '@angular/core';

import { ApiClient } from './api.client';
import { API_BASE_URL } from './api.config';
import { ApiError, TakenBusiness, registrationTakenBy } from './problem';
import { ApplicationRecord, ImportedMark, withProjectedFields } from '../domain/application.model';
import { visibleEmail } from '../domain/record-import';
import { DeliverySummary, DeliveryView, ReceiveBy } from '../domain/delivery.model';
import { DocumentStatus } from '../domain/document.model';
import { displayReference } from '../domain/draft-reference';
import {
  ApplicationLifecycleStatus,
  PermitReleaseStatus,
  isValidEvaluationStage,
  isValidLifecycleStatus,
} from '../domain/status.model';
import {
  ApplicationAction,
  PermitType,
  isValidApplicationAction,
  isValidPermitType,
} from '../domain/permit.model';
import { manilaDay } from '../format/date';

/**
 * The staff queue, from the server.
 *
 * ── What the server sends, and what this screen renders ─────────────────
 *
 * These are not the same list, and the difference is the first field-level
 * measurement this portal has ever had. `QueueRow` carries the application, its
 * status, its applicant and business names, its location and its assessed
 * amount. `ApplicationRecord` additionally expects:
 *
 *   businessId           the row has the NAME but not the id; the detail
 *                        endpoint has it. Rendering a link from a name would
 *                        be wrong the moment two businesses share one.
 *   evaluationResult     the detail endpoint carries the per-stage evaluation
 *                        rows; the queue row does not, and has no single
 *                        result to summarise across up to 5 of them.
 *
 * `evaluationStage` USED to be on this list — the queue row was genuinely
 * silent about it, so every row defaulted to a guessed 'Initial' and any
 * screen that filtered by stage (the Dashboard's Business Stages Board)
 * matched real rows almost never. `QUEUE_SQL`'s own evaluation_stage
 * subquery closed that gap: the queue row now carries the same "first stage
 * with no Passed row yet" value `EvaluationService.of()` computes for a
 * single application, so this screen reads it instead of guessing.
 *
 * `evaluationResult` is still a closed union with no "unknown" member, so it
 * still takes its first-step default — that IS a guess, and the honest fix
 * is a widened type or a queue row that carries it too.
 *
 * Three fields ARE derivable and are derived rather than defaulted:
 *
 *   paymentStatus        the row carries `paymentVerified` and an assessed amount.
 *   permitReleaseStatus  follows from `lifecycleStatus`. Hardcoding 'Not Ready'
 *                        made every server row invisible to the Permit Release
 *                        Queue, which filters on `permitReleaseStatus !== 'Not
 *                        Ready'` — the same defect ApplicationStore had already
 *                        found and fixed on its own write path.
 *   type / status        via `withProjectedFields`, the one place those two
 *                        migration-bridge fields are built. Writing them by hand
 *                        here set `status` to the raw lifecycleStatus instead of
 *                        the 3-value CoarseStatus, so server rows matched none of
 *                        the 'Approved'/'Under Review'/'Rejected' buckets and the
 *                        dashboard counters silently under-counted them. An
 *                        `as unknown as` cast was hiding the mismatch.
 */

export interface QueueRow {
  readonly id: string;
  readonly referenceNumber: string;
  readonly permitType: string;
  /**
   * The PUBLISHED name, which the service is adding alongside `permitType`.
   * Optional until it lands; preferred the moment it does, with no further
   * change here.
   */
  readonly permitTypeName?: string | null;
  readonly applicationAction: string;
  readonly lifecycleStatus: string;
  readonly businessName: string | null;
  /**
   * Migration 067: a private individual's own property, or for a business.
   * The server derives it for older rows (a business named → 'business').
   * Absent from an older server.
   */
  readonly applyingAs?: 'residential' | 'business';
  /**
   * The lot owner a residential application filed before the 2026-10-28 owner
   * ruling named, when the applicant was not the owner; `null` otherwise. Shown
   * as history only: an applicant now files for their own property. Absent
   * from an older server.
   */
  readonly propertyOwner?: string | null;
  /** "Juan S. Dela Cruz Jr." — shown as is. */
  readonly applicantName: string;
  /** "Dela Cruz, Juan S. Jr.": for sorting and exports (API change 5). Absent from an older server. */
  readonly applicantNameSort?: string;
  /** Whether the applicant's account has a profile photo on file — the flag, never the bytes. Absent from an older server. */
  readonly applicantHasPhoto?: boolean;
  readonly location: string | null;
  /** The site's barangay (one of the LGU's barangays) and street/purok (API change 11), if a server ever lists them; absent today. */
  readonly siteBarangay?: string | null;
  readonly siteStreet?: string | null;
  readonly submittedAt: string | null;
  /** When this application last reached Released, Completed, or Rejected — see `ApplicationRecord.completedAt`. */
  readonly completedAt?: string | null;
  readonly assessedAmountCentavos: number | null;
  readonly paymentVerified: boolean;
  /** Optimistic-concurrency token — threaded back as `expectedVersion` on a transition so a stale edit is refused rather than silently overwriting a decision made elsewhere in the meantime. */
  readonly version?: number;
  /** The first of this application's evaluation stages with no Passed row yet, or `null` once all have passed. Absent from an older server; see this file's own doc comment above for the gap this closed. */
  readonly evaluationStage?: string | null;
  /** The stages this application goes through, in order — fewer than five when nothing on its checklist is checked at a stage (see `applicableStages`). Absent from an older server. */
  readonly evaluationStages?: readonly string[];
  /** The permit a Renewal/Amendment names, verified against a real eBPCO-issued permit. `null` for New, and also null on the unverified path — see `priorPermitClaim`. Absent from an older server (053). */
  readonly renewsPermitNumber?: string | null;
  /** The permit a Renewal/Amendment names, self-reported and never verified, for a permit predating eBPCO. Absent from an older server (053). */
  readonly priorPermitClaim?: string | null;
  /** Who it is waiting on — the officers holding the current step (officer positions). Absent from an older server. */
  readonly responsibility?: Responsibility | null;
  /** Set on a record imported from before eBPCO (migration 069), null otherwise. Absent from an older server. */
  readonly imported?: ImportedMark | null;
  /**
   * Migration 070: how the applicant receives the permit — picked up at the
   * office, or delivered by courier — and, for a delivery, where it stands.
   * Absent from an older server, which knows only pick-up.
   */
  readonly receiveBy?: ReceiveBy;
  readonly delivery?: DeliverySummary | null;
}

interface QueuePage {
  readonly items: readonly QueueRow[];
  readonly nextCursor: string | null;
}

/** One row of the `payments` array on `GET /staff/applications/:id` — every payment ever submitted against this application, any status, in submission order. Distinct from `StaffPaymentsApi.PaymentQueueRow`, which is the cashier's global Pending-Verification-first worklist, not scoped to one application. */
export interface ApplicationPaymentRow {
  readonly id: string;
  readonly referenceNumber: string;
  readonly amountCentavos: number;
  readonly method: string;
  readonly status: string;
  readonly submittedAt: string;
  readonly verifiedAt: string | null;
  readonly officialReceiptNumber: string | null;
  /** The citizen's own bank-transfer proof upload, when this payment carries one — `POST /documents`'s id, absent for Onsite (no file picker shown for that method on the Citizen Portal). */
  readonly proofDocumentId: string | null;
  /** The cashier who verified it: the Official Receipt's collecting officer (QA TC-09). Absent from an older server. */
  readonly verifiedByName?: string | null;  /** "Rejected" for a rejected proof stored "Not Yet Available" (API changes 3 and 27); absent from an older server: show `status`. */
  readonly displayStatus?: string | null;
  /** The day the citizen says they paid, YYYY-MM-DD (owner decision ED-25, API 27); null for older payments, absent from an older server. */
  readonly paidOn?: string | null;
  /** The bank's own reference for a transfer (owner decision ED-30, API 27); absent from an older server. */
  readonly bankReference?: string | null;
}

/** The most recent non-superseded Order of Payment, or `null` before one is issued. Never an in-progress Draft/Submitted/Approved assessment — see `StaffPaymentsApi.getAssessment`'s own doc comment for why that has no per-application lookup at all. */
export interface ApplicationOrderOfPayment {
  readonly id: string;
  readonly number: string;
  readonly totalCentavos: number;
  readonly filingCentavos: number;
  readonly processingCentavos: number;
  readonly architecturalCentavos: number;
  readonly structuralCentavos: number;
  readonly electricalCentavos: number;
  readonly othersCentavos: number;
  readonly feeScheduleVersion: string;
  readonly assessedAt: string;
  readonly dueDate: string | null;
}

/**
 * One row of the `timeline` array on `GET /staff/applications/:id` — the
 * record's own transition history, written by the database trigger on
 * every committed transition (never the security/audit log, which also
 * records refused attempts).
 *
 * `actorName` names the specific person, not just their office — real
 * staff `full_name` where set, else the acting applicant's own name, else
 * an email, else `null` for a transition with no recorded actor at all.
 * Added alongside `office` rather than replacing it: they answer different
 * questions ("who" vs. "which desk"), and Archive is the first screen to
 * need the former.
 */
export interface ApplicationTimelineEvent {
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly occurredAt: string;
  readonly office: string | null;
  readonly actorName: string | null;
  /** The capacity they acted in -- "Receiving Officer", "Applicant", "Super Admin" (QA TC-02). Absent from an older server. */
  readonly actorPosition?: string | null;
  readonly remarks: string | null;
}

/**
 * One row of the `documents` array on `GET /staff/applications/:id`.
 *
 * `status` is the malware scanner's verdict on the bytes themselves
 * ('Pending'/'Approved'/'Rejected'/'Missing') — NOT a staff decision.
 * `reviewStatus` (migration 027) is the staff verdict, sharing this same
 * portal's own `DocumentStatus` vocabulary by design (see that migration's
 * own comment), `null` until an officer records one. Conflating the two is
 * exactly the bug this type exists to prevent: the old code read `status`
 * as though it meant "an officer accepted this," which no server-side
 * concept had ever supported until this endpoint started sending it.
 */
export interface ApplicationDocumentRow {
  readonly id: string;
  readonly label: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly status: string;
  readonly scanCleared: boolean;
  /** Which checklist entry this answers — `null` means not attributed (see migration 035). */
  readonly requirementCode: string | null;
  readonly reviewStatus: DocumentStatus | null;
  readonly reviewRemark: string | null;
  readonly expiresOn: string | null;
  readonly certifiedOn: string | null;
  /** Issue date as printed on the document (`YYYY-MM-DD`, server migration 051) — `null` means not recorded. Absent from an older server. */
  readonly issuedOn?: string | null;
  /** Which office issued it, as the uploader described it. `null` means not recorded. Absent from an older server. */
  readonly issuingOffice?: string | null;
  readonly uploadedAt: string;
  readonly reviewedAt: string | null;
}

/** The `business` object on `GET /staff/applications/:id` — the linked Business's own record, not the application's denormalized `businessName`. */
export interface ApplicationBusiness {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly street: string;
  readonly barangay: string;
  readonly city: string;
  readonly province: string;
  readonly registrationNumber: string;
  readonly dateRegistered: string;
  readonly status: string;
}

/** The `permit` object on `GET /staff/applications/:id` — `null` until `POST /staff/applications/:id/permit` has actually run. `expiresOn`/`approvingOfficial`/`approvingOffice` since server migration 064 (QA TC-04); null on a permit issued before it. */
export interface ApplicationGeneratedPermit {
  readonly permitNumber: string;
  readonly issuedDate: string;
  /**
   * The Manila day it was issued (YYYY-MM-DD, standards round 6 Dec 2026, API
   * change 13): screens show it as "Dec 6, 2026". Absent from an older server,
   * which sends only `issuedDate`.
   */
  readonly issuedOn?: string | null;
  /** "December 6, 2026", as papers print it (API change 18). Absent from an older server. */
  readonly issuedOnText?: string | null;
  readonly scope: string;
  readonly conditions: readonly string[] | null;
  readonly expiresOn?: string | null;
  readonly approvingOfficial?: string | null;
  readonly approvingOffice?: string | null;
  /**
   * The Owner / Applicant block as the permit was issued, kept on the permit
   * since server migration 073 so a citizen's later profile edit does not
   * rewrite it. Null where nothing was on file; absent from an older server.
   */
  readonly ownerName?: string | null;
  readonly ownerAddress?: string | null;
  readonly ownerContact?: string | null;
}

/**
 * The `permit_releases` row, camelCased by the server (`staff-queue.service.ts`
 * `detail()`): present from "Prepare Release" onward, with `claimantName`,
 * `method` and `releasedAt` filled in only once the permit has actually been
 * handed over. Every field independently nullable for that reason.
 */
export interface ApplicationReleaseRecord {
  readonly status: string | null;
  /** 'Courier Delivery' for a permit delivered by courier (migration 070): the recipient is the claimant. */
  readonly method: 'Physical Claim' | 'Authorized Representative' | 'Courier Delivery' | null;
  readonly claimantName: string | null;
  /** The ID the claimant presented, and a representative's authorization (QA TC-14, migration 064). */
  readonly idPresented?: string | null;
  readonly authorizationReference?: string | null;
  readonly releasedAt: string | null;
  readonly claimLocation: string | null;
  readonly officeHours: string | null;
  readonly bringWithYou: readonly string[] | null;
}

export interface ApplicationDetail {
  /** The same queue row `GET /staff/applications` lists — the record's own current lifecycle status and particulars. */
  readonly summary?: QueueRow;
  readonly payments: readonly ApplicationPaymentRow[];
  readonly orderOfPayment: ApplicationOrderOfPayment | null;
  /** The applicant's real email, from their account — never fabricated from the display name. */
  readonly applicantEmail: string;
  /**
   * When the applicant confirmed the code sent to that address (at sign-up,
   * or later from their Profile), or `null` if they never have. The account's
   * own answer — this page used to show a verification state from its local
   * mock, with Confirm / Mark Failed buttons that wrote nowhere. Absent from
   * an older server. Mobile numbers are recorded, never verified (no SMS
   * provider, by decision), so there is no mobile counterpart.
   */
  readonly applicantEmailVerifiedAt?: string | null;
  /** The applicant's real mobile number, from their account, or `null` when the account has none on file. */
  readonly applicantMobile: string | null;
  /**
   * The structured name behind `summary.applicantName` — needed to refill
   * EDITABLE first/middle/last inputs (resuming a staff-authored Draft),
   * since a joined "First Last" cannot be split back apart reliably: either
   * part may itself contain a space. Absent from an older server.
   */
  readonly applicantFirstName?: string;
  readonly applicantMiddleName?: string | null;
  readonly applicantLastName?: string;
  /**
   * Where to send correspondence about this application — the applicant's
   * OWN address (migration 036, backend), distinct from `business`'s own
   * address below (where the business operates) and from wherever the work
   * itself is happening. Every field independently `null`: most applicants
   * have never been asked.
   */
  readonly applicantAddress: {
    readonly street: string | null;
    readonly barangay: string | null;
    readonly city: string | null;
    readonly province: string | null;
    readonly postalCode: string | null;
  };
  readonly business: ApplicationBusiness | null;
  /**
   * The free-form answers filed with the application (`applications.form`):
   * the citizen wizard's `scopeOfWork` / `professionalName` / `prcNumber`,
   * or the counter intake's `scopeOfWork` / `applicantType` /
   * `ownerOrRepresentative` / `landlineNumber` / `tradeName` /
   * `dateReceived` / `filedAtCounter`. Empty for an application filed with
   * none; absent from an older server.
   */
  readonly form?: Readonly<Record<string, unknown>>;
  readonly permit: ApplicationGeneratedPermit | null;
  /** See `ApplicationReleaseRecord`. `null` until a release has been prepared; absent from an older server. */
  readonly release?: ApplicationReleaseRecord | null;
  /**
   * Migration 070: the courier delivery in full (recipient, address, courier,
   * tracking number, dates), or `null` for a pick-up. Absent from an older
   * server.
   */
  readonly delivery?: DeliveryView | null;
  readonly timeline: readonly ApplicationTimelineEvent[];
  readonly documents: readonly ApplicationDocumentRow[];
  /**
   * Every evaluation stage decided so far — the same real rows the
   * Evaluations page's own `GET /staff/evaluations` reads
   * (`EvaluationService.of()`), already sent here (`staff-queue.service.ts`'s
   * `detail()`) but never declared on this client's shape until this field
   * was added, so `canAssessFee()` had no way to know an evaluation was
   * still incomplete and let the Assess Fee action show regardless.
   */
  readonly evaluations: readonly ApplicationEvaluation[];
  /**
   * The checklist this application is judged against, snapshotted when it was
   * filed, with the stage that checks each document (QA TC-01, 2026-10-03).
   * Read for the stage a document is accepted at, instead of guessing it from
   * the code. Absent from an older server; `stage` null on a pre-060 snapshot.
   */
  readonly checklist?: readonly ApplicationChecklistEntry[];
}

export interface ApplicationChecklistEntry {
  readonly code: string;
  readonly label: string;
  readonly required: boolean;
  readonly stage: string | null;
  /** Paper copies the citizen was asked to bring (migration 071); a pre-071 snapshot reads as 071's defaults. Absent from an older server. */
  readonly hardCopies?: number;
  readonly hardCopyNote?: string | null;
}

export interface ApplicationEvaluation {
  readonly id: string;
  readonly stage: 'Initial' | 'Zoning' | 'Fire Safety' | 'OBO' | 'Final Approval';
  readonly result: string;
  readonly remarks: string | null;
  readonly evaluatedAt: string | null;
}

export type ApplicationDetailResult =
  | { readonly kind: 'ok'; readonly detail: ApplicationDetail }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** Absent, not empty. A blank cell reads as "none"; this reads as "not sent". */
export const NOT_SENT = '—';

/** `POST /staff/applications` — the assisted/onsite filing an officer submits on an applicant's behalf. */
export interface FileOnBehalfInput {
  applicant: {
    firstName: string;
    /** Kept on a new applicant record, as the citizen sign-up keeps it. */
    middleName?: string;
    lastName: string;
    /** Jr., Sr., II, III, IV or V (API change 4); left out when none is chosen. */
    suffix?: string;
    email: string;
    /** 09XXXXXXXXX (the server accepts any PH shape and stores this one). */
    mobileNumber?: string;
    /** The applicant's OWN address — kept on a new applicant record; the server leaves a returning applicant's alone. */
    street?: string;
    barangay?: string;
  };
  /** Give exactly one of `business`/`businessId` — a new business, or an existing one this same applicant already owns. */
  business?: {
    name: string;
    category: string;
    street: string;
    barangay: string;
    city: string;
    province: string;
    registrationNumber: string;
    /** `YYYY-MM-DD` */
    dateRegistered: string;
  };
  businessId?: string;
  permitType: string;
  applicationAction: ApplicationAction;
  renewsPermitNumber?: string | null;
  /** The unverified alternative to `renewsPermitNumber`, for a permit that predates eBPCO. Give one or the other, never both. */
  priorPermitClaim?: string | null;
  location?: string;
  /**
   * The site's barangay (one of the LGU's barangays) and street/purok (API change 11,
   * ED-12), sent beside `location`: a server that knows them builds the
   * location text itself and keeps the barangay in its own column; an older
   * one reads `location` alone.
   */
  siteBarangay?: string;
  siteStreet?: string;
  /** Free-form answers kept on the application (`applications.form`), the same place the citizen wizard puts its scope of work. */
  form?: Record<string, unknown>;
  /** Files at Draft instead of Submitted — a real, resumable row with a real reference number, just not yet filed. */
  saveAsDraft?: boolean;
}

export type ApplicationEditResult =
  | { readonly kind: 'done'; readonly changed: readonly string[] }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type FileOnBehalfResult =
  | {
      readonly kind: 'done'; readonly applicationId: string; readonly referenceNumber: string; readonly applicantId: string;
      /** The address already had an account (same name — see `name-mismatch`), and the filing went under it. Absent from an older server. */
      readonly returningApplicant?: boolean;
      /** Whether the address is confirmed — by the code just read back at the counter, or before. Absent from an older server. */
      readonly emailVerified?: boolean;
    }
  /**
   * The address is registered to a DIFFERENT person. Nothing was filed:
   * the officer has to decide whether the email or the name is wrong, so
   * this is kept apart from the general `refused` an intake screen can
   * only display.
   */
  | { readonly kind: 'name-mismatch'; readonly message: string }
  | {
      readonly kind: 'refused'; readonly message: string;
      /** A new business whose registration number is already on record (409, API 28): the business holding it, to link to. Absent otherwise and from an older server. */
      readonly takenBusiness?: TakenBusiness | null;
    }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * Every distinct reason `POST /staff/applications/:id/transitions` refuses,
 * kept apart rather than flattened into one message — `stale-version` means
 * "reload and look again", `precondition-unmet` means "something is still
 * missing", and the two call for different next actions from whoever reads
 * them.
 */
export type TransitionRefusalReason =
  | 'not-permitted'
  | 'illegal-transition'
  | 'precondition-unmet'
  | 'stale-version'
  | 'not-found'
  | 'other';

export type TransitionResult =
  | { readonly kind: 'done'; readonly status: string; readonly version: number }
  | { readonly kind: 'refused'; readonly reason: TransitionRefusalReason; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type ArchiveResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** `POST /staff/applications/:id/documents/:documentId/review` — migration 027's columns, staff-side. */
export type DocumentReviewResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** `GET /documents/:documentId/content` — a signed URL for the document's real bytes, `documents:read` (every staff role that can open an application). */
export type DocumentContentResult =
  | { readonly kind: 'ok'; readonly url: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * What the document says about its own origin — the office that issued it and
 * the dates printed on it (`YYYY-MM-DD`). The server keeps them with the
 * document (its migration 051) and shows them back on the staff detail view.
 */
export interface DocumentProvenance {
  readonly issuingOffice?: string;
  readonly issuedOn?: string;
  readonly expiresOn?: string;
}

/** `POST /documents` — a first file for a still-Missing requirement, `documents:write` only (`records-officer`/`super-admin`). */
export type DocumentAttachResult =
  | { readonly kind: 'done'; readonly documentId: string }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * `POST /staff/applications/:id/documents/:documentId/resubmit` — the
 * staff-namespaced equivalent of the applicant's own resubmit route, for a
 * walk-in citizen with no portal access. `documents:write` only.
 */
export type DocumentResubmitResult =
  | { readonly kind: 'done'; readonly documentId: string }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** One row of `GET/POST /staff/applications/:id/notes` — an internal, staff-only annotation, never shown to the applicant. */
export interface ApplicationNote {
  readonly id: string;
  readonly applicationId: string;
  readonly authorAccountId: string;
  /** The server has no name column for a staff account — the email stands in, same convention `staff-directory.api.ts` uses. */
  readonly authorEmail: string;
  readonly parentNoteId: string | null;
  readonly depth: 0 | 1 | 2;
  readonly body: string;
  readonly createdAt: string;
}

export type ListNotesResult =
  | { readonly kind: 'ok'; readonly notes: readonly ApplicationNote[] }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export type AddNoteResult =
  | { readonly kind: 'done'; readonly note: ApplicationNote }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

@Injectable({ providedIn: 'root' })
export class StaffApplicationsApi {
  private readonly api = inject(ApiClient);
  private readonly apiBaseUrl = inject(API_BASE_URL);

  /**
   * `source` (migration 069): the working queue is live applications only,
   * the server's default, and every loader of it leaves `source` out so the
   * dashboard and the queue counts never include a record imported from
   * before eBPCO. `imported` asks for those records alone (the Applications
   * page's "Records before eBPCO" view); `q` matches the register's own permit
   * number there too.
   */
  async page(options: {
    limit?: number; cursor?: string; status?: string; source?: 'imported' | 'all'; q?: string;
  } = {}): Promise<{
    rows: ApplicationRecord[];
    nextCursor: string | null;
  }> {
    const page = await this.api.get<QueuePage>('/staff/applications', {
      limit: options.limit ?? 50,
      cursor: options.cursor,
      status: options.status,
      source: options.source,
      q: options.q?.trim() ? options.q.trim() : undefined,
    });
    return { rows: page.items.map(toRecord), nextCursor: page.nextCursor };
  }

  /**
   * `GET /staff/applications/:id` — the one place an issued Order of Payment
   * and every payment ever submitted against this application can be read.
   * The queue row (`page()` above) carries neither: `orderOfPayment` is
   * `null` until an Order has actually been issued, and holds only the
   * issued snapshot — not an in-progress Draft/Submitted/Approved assessment,
   * which has no per-application lookup at all (see `StaffPaymentsApi`'s own
   * doc comment on `getAssessment`).
   */
  async detail(applicationId: string): Promise<ApplicationDetailResult> {
    try {
      const detail = await this.api.get<ApplicationDetail>(
        `/staff/applications/${encodeURIComponent(applicationId)}`,
      );
      // A record imported from before eBPCO and not yet linked belongs to the
      // person the register names, who has no account: the server's
      // placeholder address is not an address and is never shown (migration 069).
      return { kind: 'ok', detail: { ...detail, applicantEmail: visibleEmail(detail.applicantEmail) ?? '' } };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 || error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `POST /staff/applications` — files a new application for someone who
   * came in at the counter/by phone rather than through their own account.
   * The server creates the applicant's account too (with an unusable
   * password — they set one later through account recovery).
   */
  async fileOnBehalf(input: FileOnBehalfInput): Promise<FileOnBehalfResult> {
    try {
      const result = await this.api.post<{
        applicationId: string;
        referenceNumber: string;
        applicantId: string;
        returningApplicant?: boolean;
        emailVerified?: boolean;
      }>('/staff/applications', input, crypto.randomUUID());
      return { kind: 'done', ...result };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 || error.status === 501) return { kind: 'unavailable' };
        // 409 with this title = the address belongs to somebody else (the
        // server names them in `detail`). Told apart from the other 409 —
        // an Idempotency-Key collision — by the title, which is the only
        // thing that differs on the wire.
        if (error.status === 409 && /different applicant/i.test(error.problem.title)) {
          return { kind: 'name-mismatch', message: error.message };
        }
        // 409 = the Idempotency-Key collided with a different request; 422 =
        // the server's own SubmissionService refused the filing itself
        // (e.g. staff filing under their own address, a business that isn't
        // this applicant's). Both are answers this screen can act on.
        // A 409 naming a business = the new business's registration number
        // is already on record (API 28); the server's sentence says so.
        if (error.status === 409 || error.status === 422) {
          return { kind: 'refused', message: error.message, takenBusiness: registrationTakenBy(error) };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `PATCH /staff/applications/:id` — the record's own editable particulars
   * (`applications:write`). The server refuses once a permit has been
   * generated, once the application is terminal, and — for the fields an
   * order of payment was computed from — once one has been assessed; each
   * refusal comes back as a sentence written for the officer.
   */
  async edit(
    applicationId: string,
    patch: {
      location?: string | null;
      /** The site's barangay (one of the LGU's barangays) and street/purok (API change 11); the server builds `location` from them. */
      siteBarangay?: string | null;
      siteStreet?: string | null;
      form?: Record<string, unknown>;
      permitType?: string;
      applicationAction?: ApplicationAction;
      businessId?: string | null;
      /** Resent together with applicationAction, always — see the server's own EditableFields doc comment. Either without the other is refused, not silently ignored. */
      renewsPermitNumber?: string | null;
      priorPermitClaim?: string | null;
    },
  ): Promise<ApplicationEditResult> {
    try {
      const result = await this.api.patch<{ changed: string[] }>(
        `/staff/applications/${encodeURIComponent(applicationId)}`, patch,
      );
      return { kind: 'done', changed: result.changed };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 404 || error.status === 422 || error.status === 403) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `POST /staff/applications/:id/transitions` — the one real place an
   * application's lifecycle status moves. `expectedVersion` is the row's own
   * `version` (see `QueueRow`/`ApplicationRecord`) — omit it and the server
   * accepts any current state; send it and a `stale-version` refusal comes
   * back if somebody else changed the row first.
   */
  async transition(
    applicationId: string,
    to: ApplicationLifecycleStatus,
    options: { expectedVersion?: number; remarks?: string } = {},
  ): Promise<TransitionResult> {
    try {
      const result = await this.api.post<{ status: string; version: number }>(
        `/staff/applications/${encodeURIComponent(applicationId)}/transitions`,
        {
          to,
          ...(options.expectedVersion === undefined ? {} : { expectedVersion: options.expectedVersion }),
          ...(options.remarks === undefined ? {} : { remarks: options.remarks }),
        },
        crypto.randomUUID(),
      );
      return { kind: 'done', ...result };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        // The visibility check answers a not-found/not-yours application
        // with the same 404 a genuinely missing one gets — either way,
        // there is nothing this screen can act on but tell the caller so.
        if (error.status === 404) return { kind: 'refused', reason: 'not-found', message: error.message };
        if (error.status === 403) return { kind: 'refused', reason: 'not-permitted', message: error.message };
        if (error.status === 409) return { kind: 'refused', reason: 'illegal-transition', message: error.message };
        if (error.status === 422) return { kind: 'refused', reason: 'precondition-unmet', message: error.message };
        if (error.status === 412) return { kind: 'refused', reason: 'stale-version', message: error.message };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `POST /staff/applications/:id/documents/:documentId/review` — a staff
   * verdict on one document, writing the columns migration 027 added
   * (separate from the malware scanner's own `status`). A reason (code or
   * remark) is required when rejecting or requesting revision — enforced
   * server-side too, but checked there for a clear refusal rather than a
   * raw 422.
   */
  async reviewDocument(
    applicationId: string,
    documentId: string,
    status: 'Under Review' | 'Accepted' | 'Rejected' | 'Revision Required',
    remark?: string,
  ): Promise<DocumentReviewResult> {
    try {
      await this.api.post<{ ok: true }>(
        `/staff/applications/${encodeURIComponent(applicationId)}/documents/${encodeURIComponent(documentId)}/review`,
        { status, ...(remark === undefined ? {} : { remark }) },
        crypto.randomUUID(),
      );
      return { kind: 'done' };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 404 || error.status === 422) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `GET /documents/:documentId/content` — a signed URL (120s TTL) for the
   * document's actual bytes. `documents:read`, held by every staff role that
   * can open an application at all — this is the call the Documents tab's
   * "Preview" action never made: it drew a fabricated placeholder sheet
   * (hardcoded "Apr 14, 2021", a nonsense document number derived from the
   * filename's length) for every citizen-uploaded document instead of
   * showing the file itself.
   */
  /**
   * `GET /staff/applications/:id/applicant-photo` — the applicant's own
   * profile photo, as bytes. `null` for 404 (no photo, or not visible to this
   * officer — the server does not distinguish) and for any other failure:
   * an avatar falls back to initials, it never blocks a screen.
   */
  async applicantPhoto(applicationId: string): Promise<Blob | null> {
    try {
      return await this.api.getBlob(`/staff/applications/${encodeURIComponent(applicationId)}/applicant-photo`);
    } catch {
      return null;
    }
  }

  async documentContent(documentId: string): Promise<DocumentContentResult> {
    try {
      const result = await this.api.get<{ url: string }>(
        `/documents/${encodeURIComponent(documentId)}/content`,
      );
      // The server signs a PATH — `/documents/content?key=…&sig=…` — to be
      // redeemed on ITS origin (`signed-url.ts`, backend). Handed to `fetch`
      // as-is, the browser resolves it against THIS site's origin instead:
      // fine under `ng serve`, whose proxy forwards `/documents` to the API,
      // but on the deployed portal that is Netlify, which answers every
      // unknown path with index.html — so "Preview" got an HTML page back,
      // reported its type as unshowable, and no uploaded file could ever be
      // seen from the real site. Resolved here, once, against the same base
      // every other call uses; an empty base (same-origin gateway) resolves
      // against the page, which is what it always did.
      return { kind: 'ok', url: new URL(result.url, this.apiBaseUrl || globalThis.location.origin).toString() };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `POST /documents` — a first file for a still-Missing requirement.
   * `documents:write` server-side, held by `records-officer`/`super-admin`
   * only among staff roles — call sites gate the control itself on that
   * scope rather than relying on the server's 403 to explain it after the
   * fact.
   */
  async attachDocument(
    applicationId: string, requirementCode: string, label: string,
    fileName: string, contentBase64: string,
    provenance: DocumentProvenance = {},
  ): Promise<DocumentAttachResult> {
    try {
      const result = await this.api.post<{ documentId: string }>(
        '/documents', {
          fileName, label, applicationId, requirementCode, contentBase64,
          // Omitted rather than sent null when the officer left them blank, so
          // an older server's strict body schema is not tripped by keys it
          // does not know.
          ...(provenance.issuingOffice ? { issuingOffice: provenance.issuingOffice } : {}),
          ...(provenance.issuedOn ? { issuedOn: provenance.issuedOn } : {}),
          ...(provenance.expiresOn ? { expiresOn: provenance.expiresOn } : {}),
        },
      );
      return { kind: 'done', documentId: result.documentId };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 403 || error.status === 404 || error.status === 422) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `POST /staff/applications/:id/documents/:documentId/resubmit` — the
   * staff-namespaced resubmit for a walk-in citizen with no portal access.
   * `documents:write` server-side, same gate as `attachDocument` above.
   */
  async resubmitDocument(
    applicationId: string, documentId: string, label: string,
    fileName: string, contentBase64: string,
  ): Promise<DocumentResubmitResult> {
    try {
      const result = await this.api.post<{ documentId: string }>(
        `/staff/applications/${encodeURIComponent(applicationId)}/documents/${encodeURIComponent(documentId)}/resubmit`,
        { fileName, label, contentBase64 },
        crypto.randomUUID(),
      );
      return { kind: 'done', documentId: result.documentId };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 403 || error.status === 404 || error.status === 409) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `GET /staff/applications/:id/notes` — internal staff notes, oldest first.
   * `applications:read`, held by every staff role, same as `detail` above.
   */
  async listNotes(applicationId: string): Promise<ListNotesResult> {
    try {
      const result = await this.api.get<{ notes?: readonly ApplicationNote[] }>(
        `/staff/applications/${encodeURIComponent(applicationId)}/notes`,
      );
      return { kind: 'ok', notes: result.notes ?? [] };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 || error.status === 501) return { kind: 'unavailable' };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /** `POST /staff/applications/:id/notes` — a reply nests under `parentNoteId`; a top-level note passes `null`. */
  async addNote(applicationId: string, body: string, parentNoteId: string | null): Promise<AddNoteResult> {
    try {
      const result = await this.api.post<{ note: ApplicationNote }>(
        `/staff/applications/${encodeURIComponent(applicationId)}/notes`,
        { body, parentNoteId },
      );
      return { kind: 'done', note: result.note };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 404 || error.status === 422) return { kind: 'refused', message: error.message };
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }

  /**
   * `POST /staff/applications/archive` — moves one or more applications to
   * Cancelled. There is no delete on a filed application anywhere in this
   * system (see `ApplicationStore`'s own note); this is the only way one
   * leaves the active queue.
   */
  async archive(applicationIds: readonly string[], remarks: string): Promise<ArchiveResult> {
    try {
      await this.api.post<{ archived: unknown }>(
        '/staff/applications/archive',
        { applicationIds: [...applicationIds], remarks },
        crypto.randomUUID(),
      );
      return { kind: 'done' };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 501) return { kind: 'unavailable' };
        if (error.status === 404 || error.status === 422) {
          return { kind: 'refused', message: error.message };
        }
        return { kind: 'failed', message: error.message };
      }
      throw error;
    }
  }
}

/**
 * The queue row has no release field, but `lifecycleStatus` already implies it —
 * and leaving every row at 'Not Ready' hid all server data from the release
 * queue. Mirrors ApplicationStore's own rule so the two paths cannot disagree.
 */
function releaseStatusFor(status: ApplicationLifecycleStatus): PermitReleaseStatus {
  // Out for Delivery (migration 070): the permit has left the office, with a courier.
  if (status === 'Released' || status === 'Completed' || status === 'Out for Delivery') return 'Released';
  if (status === 'Ready for Release') return 'Ready for Release';
  return 'Not Ready';
}

/**
 * The permit type as a name this portal's vocabulary contains — or `null`.
 *
 * **The wire and this union speak different vocabularies.** The service keys its
 * records on short internal names (`'Civil/Structural'`, `'Fencing'`);
 * `PermitType` holds the published names a citizen reads (`'Civil / Structural
 * Permit'`, `'Fencing Permit'`, and — since backend migration 047 consolidated
 * three separate Building Permit sub-type names into one — plain `'Building
 * Permit'`). They are two vocabularies on purpose, not a mismatch to repair
 * here.
 *
 * This used to be `row.permitType as PermitType`. The cast silenced the
 * compiler and put an internal key into a typed field, where
 * `REQUIREMENTS_CATALOG[permitType]` returns `undefined` and its callers
 * dereference it — **a TypeError on real data**, not merely a silent miss.
 *
 * No mapping is done here on purpose. Translating internal keys to published
 * names would put a third copy of a vocabulary that already exists in the
 * service, and it cannot be done honestly anyway: two internal keys have no
 * agreed published name. The service is adding `permitTypeName`; this prefers
 * it the moment it arrives.
 */
function publishedPermitType(row: QueueRow): PermitType | null {
  const published = row.permitTypeName;
  if (typeof published === 'string' && isValidPermitType(published)) return published;
  // A row that already speaks the published vocabulary (seeded or legacy).
  if (isValidPermitType(row.permitType)) return row.permitType;
  return null;
}

function toRecord(row: QueueRow): ApplicationRecord {
  const submitted = row.submittedAt === null ? null : new Date(row.submittedAt);
  const completed = row.completedAt === null || row.completedAt === undefined ? row.completedAt : new Date(row.completedAt);
  // The last cast at this boundary, replaced by a check rather than a nullable
  // field — and the difference from `permitType` is deliberate.
  //
  // There the two ends genuinely disagree (internal keys vs published names), so
  // an unnameable permit is a NORMAL state a row can be in, and the record
  // carries `null` for it. Here the vocabularies MATCH: the service's own
  // `LIFECYCLE_STATUSES` is these same 20 names in this order. An unrecognised
  // status is therefore not a normal state — it means this portal is older than
  // the service, and every row of that status is affected, not one.
  //
  // So it fails the load with a precise message instead of threading `null`
  // through sixteen call sites and a template that lowercases the projection.
  // Coercing was the third option and the worst: `coarseStatus` falls through
  // to 'Under Review', so a status this portal had never heard of would be
  // displayed as a confident claim about where the application stands.
  if (!isValidLifecycleStatus(row.lifecycleStatus)) {
    throw new Error(
      `The server sent an application status this portal does not recognise: `
        + `"${row.lifecycleStatus}". The portal is likely older than the service.`,
    );
  }
  const lifecycleStatus = row.lifecycleStatus;
  return withProjectedFields({
    id: row.id,
    referenceNumber: displayReference(row.referenceNumber),
    businessId: '',
    businessName: row.businessName ?? NOT_SENT,
    // Straight through, `undefined` from an older server: the list says
    // "Residential" only when the server said so, never for any row that
    // merely lacks a business.
    applyingAs: row.applyingAs,
    propertyOwner: row.propertyOwner ?? null,
    applicantId: '',
    applicant: row.applicantName,
    // Sorted form for sorting/CSV (API change 5); absent from an older server.
    ...(row.applicantNameSort ? { applicantNameSort: row.applicantNameSort } : {}),
    applicantHasPhoto: row.applicantHasPhoto === true,
    location: row.location ?? NOT_SENT,
    ...(row.siteBarangay ? { siteBarangay: row.siteBarangay } : {}),
    permitType: publishedPermitType(row),
    // What the server called it, verbatim — including `Business Permit`, a
    // twentieth value the office does not publish and the legacy flow still
    // files against. `permitType` is null for it; this is not, so the portal
    // can say what was filed instead of "Not recorded" (2 Sep).
    filedAs: row.permitTypeName ?? row.permitType,
    applicationAction: isValidApplicationAction(row.applicationAction)
      ? row.applicationAction
      : null,
    // Who the application is waiting on, from the server's own derivation —
    // this was a dash on every row while nothing in the API named an officer.
    officer: row.responsibility ? assignedToLabel(row.responsibility) : NOT_SENT,
    responsibility: row.responsibility ?? null,
    dateSubmitted: submitted === null ? NOT_SENT : manilaDay(submitted),
    dateValue: submitted ?? new Date(0),
    completedAt: completed,
    lifecycleStatus,
    // Real value from QUEUE_SQL's own subquery where the server sends one and
    // it's one of the 5 known stages; `null` (never a guessed 'Initial') for
    // an older server or an unrecognised value, same as isValidPermitType.
    evaluationStage:
      row.evaluationStage != null && isValidEvaluationStage(row.evaluationStage)
        ? row.evaluationStage
        : null,
    // Straight through — both are already whatever the server holds (a real
    // permit number, an unverified claim, or null), with no catalog to
    // validate against the way evaluationStage's guard above has one.
    renewsPermitNumber: row.renewsPermitNumber ?? null,
    priorPermitClaim: row.priorPermitClaim ?? null,
    evaluationResult: null,
    // Verified means paid, an assessed amount with no verification means it is
    // owed, and no assessment means there is nothing to pay yet.
    paymentStatus: (row.paymentVerified
      ? 'Paid'
      : row.assessedAmountCentavos === null
        ? 'Not Yet Available'
        : 'Pending Verification') as ApplicationRecord['paymentStatus'],
    permitReleaseStatus: releaseStatusFor(lifecycleStatus),
    assessedAmountCentavos: row.assessedAmountCentavos,
    version: row.version,
    imported: row.imported ?? null,
    // Pick-up unless the server says otherwise: an older server knows no other way.
    receiveBy: row.receiveBy === 'delivery' ? 'delivery' : 'pickup',
    delivery: row.delivery ?? null,
  });
}
