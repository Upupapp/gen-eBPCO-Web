// Pure view-model helpers for the Citizens detail workspace. Unlike
// `businesses/business-detail-data.ts` (which invents linked permits,
// documents and activity from a seeded row because the Businesses screen
// has no real backing for them), everything this page shows comes from
// `GET /staff/citizens/:id` — there is nothing to generate here. What this
// file DOES do is the formatting/mapping `citizens.html` would otherwise
// have to inline: which CSS modifier class a status pill wears, and how a
// raw audit action name reads to an officer.

import { AccountVerificationStatus, CitizenAuditEntry, RegisteredAs } from '../../core/api/staff-citizens.api';

/**
 * `_data-table.scss`'s `.status-pill` recognises `active`/`inactive`
 * (among others) as its two-tone vocabulary — not `active`/`disabled`,
 * which is the API's own wire value. Kept as a one-line map rather than
 * changing the CSS (which several other screens' pills already rely on)
 * or the API (`'disabled'` is the honest word for what the column means).
 */
export function statusPillClass(status: 'active' | 'disabled'): 'active' | 'inactive' {
  return status === 'active' ? 'active' : 'inactive';
}

/**
 * "Disabled" reads as reversible — an officer can imagine an Enable button
 * fixing it. An erased account cannot be re-enabled (migration 011's
 * `erased_account_holds_no_personal_data` CHECK forbids it), so it gets its
 * own word rather than sharing "Disabled" with an account an officer merely
 * suspended. "Erased", the word the detail and the Erase action use: the
 * contact details are gone at the citizen's request, but the account's
 * applications, payments and history are kept, so nothing was deleted.
 */
export function statusLabel(row: { status: 'active' | 'disabled'; erasedAt: string | null }): string {
  if (row.erasedAt !== null) return 'Erased';
  return row.status === 'active' ? 'Active' : 'Disabled';
}

const ACTIVITY_LABELS: Readonly<Record<string, string>> = {
  'citizen.viewed': 'Record viewed by staff',
  'citizen.disabled': 'Account disabled',
  'citizen.enabled': 'Account enabled',
  'citizen.sessions.revoked': 'Signed out of all sessions',
  'citizen.password-reset-link-sent': 'Password-reset link sent',
  'citizen.rectified': 'Details corrected by staff',
  'profile.rectified': 'Details corrected',
  'citizen.erasure.requested': 'Erasure requested',
  'account.erased': 'Account erased',
  // Account verification (migration 067).
  'account.verification-submitted': 'Sent an ID for account verification',
  'citizen.verified': 'Account verified',
  'citizen.verification-rejected': 'ID returned to the citizen',
  'authorisation.refused': 'An action was refused (insufficient permission)',
  // `historyOf('account', citizenId)` (see citizen-directory.service.ts) pulls
  // every security-log entry against this account, not just the citizen.*
  // administrative ones above — a citizen signing in/out themselves shows up
  // here too, and used to fall through to the raw action string (found live
  // 2026-09-20, e.g. "session.started").
  'session.started': 'Signed in',
  'session.ended': 'Signed out',
  'session.refused': 'Sign-in attempt refused',
  'session.replay-detected': 'Suspicious sign-in activity detected — session revoked',
  'mfa.failed': 'Entered the wrong two-factor code',
};

/** Falls back to the raw action name rather than hiding an entry this map has not caught up with. */
export function activityLabel(entry: Pick<CitizenAuditEntry, 'action'>): string {
  return ACTIVITY_LABELS[entry.action] ?? entry.action;
}

/**
 * `'2026-09-20T04:12:00.000Z'` → `'Sep 20, 2026, 12:12 PM'`, the same
 * `en-PH` locale format `businesses.ts`'s own `formatDateTime` uses, so a
 * citizen's Activity tab reads the same way a business's does.
 */
export function formatTimestamp(iso: string): string {
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return iso;
  return `${value.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })}, `
    + value.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
}

/**
 * The shared `.status-pill` tone for an application's raw lifecycle status —
 * green once approved, red when refused or sent back, blue on arrival, amber
 * while it is being worked on, grey for a draft or one the citizen withdrew
 * (the same grey "Cancelled" the citizen sees in their own portal).
 */
export function lifecyclePillClass(status: string): string {
  switch (status) {
    case 'Approved':
    case 'Permit Generated':
    case 'Ready for Release':
    case 'Out for Delivery':
    case 'Released':
    case 'Completed':
      return 'approved';
    case 'Rejected':
    case 'Revision Required':
      return 'rejected';
    case 'Submitted':
    case 'Received':
      return 'info';
    case 'Draft':
    case 'Cancelled':
    case 'Expired':
      return 'neutral';
    default:
      return 'pending';
  }
}

/** A date alone, for a column where the time of day adds noise. */
export function formatDay(iso: string): string {
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return iso;
  return value.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** `null` (never verified) is shown as an explicit fact, not an empty cell. */
export function verifiedLabel(verified: boolean): string {
  return verified ? 'Verified' : 'Not verified';
}

// ── Account verification (migration 067) ─────────────────────────────────
//
// The account check an officer decides from a valid government ID — not the
// email check above, which the citizen does themselves with a code and which
// is now the secondary fact on this screen.

/** The list filter's own values: '' is "all". */
export const ACCOUNT_VERIFICATION_FILTERS: ReadonlyArray<{ value: AccountVerificationStatus; label: string }> = [
  { value: 'pending', label: 'Waiting for verification' },
  { value: 'verified', label: 'Verified' },
  { value: 'rejected', label: 'ID returned' },
  { value: 'unsubmitted', label: 'No ID yet' },
];

/** True for one of the four statuses the server filters on (a `?verification=` query value is untrusted text). */
export function isAccountVerificationStatus(value: unknown): value is AccountVerificationStatus {
  return value === 'unsubmitted' || value === 'pending' || value === 'verified' || value === 'rejected';
}

/** The chip's words. An older server sends no status at all: a dash, never a guessed "Verified". */
export function accountVerificationLabel(status: AccountVerificationStatus | null | undefined): string {
  switch (status) {
    case 'verified': return 'Verified';
    case 'pending': return 'Waiting';
    case 'rejected': return 'ID returned';
    case 'unsubmitted': return 'No ID yet';
    default: return '—';
  }
}

/** `.status-pill` tones: green verified, amber waiting on an officer, red returned, grey nothing sent. */
export function accountVerificationPillClass(status: AccountVerificationStatus | null | undefined): string {
  switch (status) {
    case 'verified': return 'verified';
    case 'pending': return 'pending';
    case 'rejected': return 'rejected';
    default: return 'neutral';
  }
}

/** What the citizen chose at sign-up. Only a starting point; it restricts nothing they can file. */
export function registeredAsLabel(value: RegisteredAs | null | undefined): string {
  switch (value) {
    case 'residential': return 'Residential / Private Individual';
    case 'business': return 'Business';
    case 'both': return 'Both (Residential and Business)';
    default: return '—';
  }
}

/** One line under the verification chip saying what the status means and what the officer can do about it. */
export function accountVerificationExplainer(status: AccountVerificationStatus | null | undefined): string {
  switch (status) {
    case 'pending':
      return 'The citizen sent the ID below. Compare it with their profile, then verify the account or '
        + 'return the ID with the reason.';
    case 'verified':
      return 'This account is verified and can file applications.';
    case 'rejected':
      return 'The ID was returned and the citizen was asked to upload one again. They cannot file until the '
        + 'account is verified; if they show a valid ID at the counter, you can verify them in person.';
    case 'unsubmitted':
      return 'No ID has been uploaded yet. The citizen can sign in and save drafts but cannot file until the '
        + 'account is verified; if they show a valid ID at the counter, you can verify them in person.';
    default:
      return 'This server does not report account verification yet.';
  }
}

/** The server's ceiling on a verification note and on a returned-ID reason. */
const VERIFICATION_TEXT_MAX = 500;
/** The server's floor on a returned-ID reason: the citizen has to be able to act on it. */
export const RETURN_REASON_MIN_LENGTH = 10;

/** `ConfirmDialog.valueCheck` for the optional note on a verification: empty is fine. */
export function verificationNoteProblem(value: string): string | null {
  return value.trim().length > VERIFICATION_TEXT_MAX
    ? `Keep the note under ${VERIFICATION_TEXT_MAX} characters.` : null;
}

/** `ConfirmDialog.valueCheck` for returning an ID: the citizen reads this word for word. */
export function returnReasonProblem(value: string): string | null {
  const length = value.trim().length;
  if (length < RETURN_REASON_MIN_LENGTH) {
    return `Say what is wrong with the ID in at least ${RETURN_REASON_MIN_LENGTH} characters. `
      + 'The citizen reads it word for word.';
  }
  if (length > VERIFICATION_TEXT_MAX) return `Keep the reason under ${VERIFICATION_TEXT_MAX} characters.`;
  return null;
}

/** The citizen's address on their profile as one line, to compare with the one printed on the ID. */
export function profileAddressLine(row: {
  street: string | null; barangay: string | null; city: string | null; province: string | null;
}): string {
  const parts = [row.street, row.barangay ? `Barangay ${row.barangay}` : null, row.city, row.province]
    .map((part) => part?.trim())
    .filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(', ') : '—';
}
