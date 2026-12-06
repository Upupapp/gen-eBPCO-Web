// Deterministic linked-record generator for the Business detail workspace.
// The business list itself only tracks the fields shown in the table (see
// businesses.ts's BusinessRow) — this builds the *linked* records a real
// business account would have (permits, documents, staff, activity) from
// that same row, so every business's detail view is fully populated and
// internally consistent without a second hand-authored dataset per business.

import { PermitType, isValidPermitType } from '../../core/domain/permit.model';
import { ApplicationRecord } from '../../core/domain/application.model';
import { formatDate, timeAgo } from '../../core/format/date';

/**
 * The lifecycle statuses at which a permit has been approved (and possibly
 * generated, released or delivered since). Named one by one (EV-02, 6 Dec
 * 2026): the table used to group statuses ("Released" read "Approved", a
 * withdrawn application read "Rejected", a draft "Under Review"), and this
 * count used the same grouping.
 */
const APPROVED_OR_LATER: ReadonlySet<string> = new Set([
  'Approved', 'Permit Generated', 'Ready for Release', 'Out for Delivery', 'Released', 'Completed',
]);

function countApproved(permits: readonly LinkedPermit[]): number {
  return permits.filter((p) => APPROVED_OR_LATER.has(p.status)).length;
}

export interface LinkedPermit {
  /** The application's own id (e.g. "E-BPCO-2026-000116") — always present. */
  applicationId: string;
  /** The real generated permit number (see ApplicationStore.generatePermit) — null until one has actually been issued. Never the application id presented as if it were the permit number. */
  permitNumber: string | null;
  /** `null` when the portal could not name the permit — see ApplicationRecord.permitType. */
  type: PermitType | null;
  /**
   * The application's real lifecycle status, the stored key ("Draft",
   * "Released", "Cancelled"...), the same one the Applications screen shows.
   * The chip's label and colour come from the status map (family `application`).
   */
  status: string;
  /** "Nov 4, 2026", or "Not yet submitted". */
  dateSubmitted: string;
}

export interface BusinessDocument {
  name: string;
  status: 'Verified' | 'Pending Review' | 'Missing';
  uploadedDate: string;
}

export interface BusinessUser {
  name: string;
  role: 'Owner' | 'Staff';
  status: 'Active' | 'Inactive';
}

export interface BusinessActivityItem {
  actor: string;
  title: string;
  detail: string;
  timeAgo: string;
}

export interface BusinessDetail {
  permits: LinkedPermit[];
  documents: BusinessDocument[];
  users: BusinessUser[];
  activity: BusinessActivityItem[];
  metrics: {
    totalApplications: number;
    approvedPermits: number;
    /** `null` when the portal holds no payment data for the business — it used to be `1500 + rand()*8500` centavos, formatted as pesos. */
    pendingPayments: string | null;
    activeUsers: number;
  };
}

export function buildBusinessDetail(
  row: {
    id: string;
    code: string;
    contactName: string;
    dateCreated: string;
    /** Unused since the staff list stopped being invented from it; kept so the row shape matches. */
    userCount: number | null;
  },
  linkedApplications: { application: ApplicationRecord; permitNumber: string | null }[],
): BusinessDetail {

  // The real join — every application whose businessId matches this
  // business's own id, via ApplicationRecord.businessId (never matched by
  // applicant name, never a random count). Its real lifecycle status is
  // shown, not the coarse grouping (EV-02). The real permit number (when one
  // has actually been generated) is kept separate from the application id —
  // never presented as the same thing.
  const permits: LinkedPermit[] = linkedApplications.map(({ application: a, permitNumber }) => ({
    applicationId: a.id,
    permitNumber,
    type: a.permitType,
    status: a.lifecycleStatus,
    dateSubmitted: a.dateSubmitted,
  }));

  const approvedPermits = countApproved(permits);

  // Owner ruling, 29 Aug: no document data is held for a business, so none is
  // claimed. This used to be three named documents whose "Verified" /
  // "Pending Review" / "Missing" statuses came from a PRNG seeded on the
  // business id — a "Missing" clearance is something an officer acts on.
  const documents: BusinessDocument[] = [];

  // The owner is real — it is the linked applicant's own name. The staff rows
  // were names from a fixed list with PRNG Active/Inactive statuses.
  const users: BusinessUser[] = [{ name: row.contactName, role: 'Owner', status: 'Active' }];

  // Only the registration entry is a fact the portal holds. The rest was an
  // invented timeline — "Payment verified", "Documents submitted", each with a
  // made-up "2 weeks ago" — presented beside real application ids.
  const activity: BusinessActivityItem[] = [
    {
      actor: row.contactName,
      title: 'Account registered',
      detail: `${row.code} was registered on the platform.`,
      timeAgo: timeAgo(row.dateCreated),
    },
  ];

  // No payment endpoint exists for a business, so there is no figure to show.
  const pendingPayments: string | null = null;

  return {
    permits,
    documents,
    users,
    activity,
    metrics: {
      totalApplications: permits.length,
      approvedPermits,
      pendingPayments,
      activeUsers: users.filter((u) => u.status === 'Active').length,
    },
  };
}

/**
 * The same detail shape, built from a REAL `GET /staff/businesses/:id`
 * response instead of the local seed store. Kept separate from
 * `buildBusinessDetail` rather than coerced through it — the real route's
 * `applications[]` carries `lifecycleStatus` (shown as it is: EV-02) and a
 * `referenceNumber`, not a full `ApplicationRecord`, and has no
 * generated-permit-number column at all (the controller's own doc comment
 * says so), so `permitNumber` stays `null` here the same way it already
 * does on the seed path for an application with no local permit row —
 * "Not yet issued" is this table's existing way of saying "not known to be
 * issued", not a claim that release definitely hasn't happened.
 */
export function buildRealBusinessDetail(
  row: { code: string; contactName: string; dateCreated: string },
  applications: ReadonlyArray<{
    referenceNumber: string;
    permitType: string;
    lifecycleStatus: string;
    submittedAt: string | null;
  }>,
): BusinessDetail {
  const permits: LinkedPermit[] = applications.map((a) => ({
    applicationId: a.referenceNumber,
    permitNumber: null,
    type: isValidPermitType(a.permitType) ? a.permitType : null,
    // The real status; one the map does not know reads as itself, grey.
    status: a.lifecycleStatus,
    // The Manila day, house format (EV-07): `toLocaleDateString()` with no
    // locale printed 04/11/2026 in a UK-set browser, read as 4 November there
    // and 11 April in the US.
    dateSubmitted: formatDate(a.submittedAt, 'Not yet submitted'),
  }));

  const approvedPermits = countApproved(permits);

  // Same ruling as the seed path: no document data is held for a business.
  const documents: BusinessDocument[] = [];

  // The owner is the real linked applicant's own name, already resolved
  // onto `row` by the caller — this endpoint has no separate staff-account
  // list for a business, so "Owner" is the only real user there is.
  const users: BusinessUser[] = [{ name: row.contactName, role: 'Owner', status: 'Active' }];

  const activity: BusinessActivityItem[] = [
    {
      actor: row.contactName,
      title: 'Account registered',
      detail: `${row.code} was registered on the platform.`,
      timeAgo: timeAgo(row.dateCreated),
    },
  ];

  const pendingPayments: string | null = null;

  return {
    permits,
    documents,
    users,
    activity,
    metrics: {
      totalApplications: permits.length,
      approvedPermits,
      pendingPayments,
      activeUsers: users.filter((u) => u.status === 'Active').length,
    },
  };
}
