// Pure view-model helpers for the Citizens detail workspace. Unlike
// `businesses/business-detail-data.ts` (which invents linked permits,
// documents and activity from a seeded row because the Businesses screen
// has no real backing for them), everything this page shows comes from
// `GET /staff/citizens/:id` — there is nothing to generate here. What this
// file DOES do is the formatting/mapping `citizens.html` would otherwise
// have to inline: which CSS modifier class a status pill wears, and how a
// raw audit action name reads to an officer.
//
// Standards round (6 Dec 2026): every chip's words and colour come from the
// one status map the server serves (GET /public/status-map), so this screen,
// the Citizen Portal and the app say the same thing for the same status.

import { AccountVerificationStatus, CitizenAuditEntry, RegisteredAs } from '../../core/api/staff-citizens.api';
import { addressLine } from '../../core/format/address';
import { statusLabel as mapLabel, statusTone, toneOf } from '../../core/status/status-map';

/**
 * The `.status-pill` tone for the account, from the status map's
 * `citizenAccount` family; an erased account is grey, because nothing is
 * wrong with it and nothing can be done to it.
 */
export function accountStatusTone(status: 'active' | 'disabled', erased = false): string {
  if (erased) return toneOf('grey');
  return statusTone('citizenAccount', status);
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
  return mapLabel('citizenAccount', row.status);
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
  // The refusal reads "ID not accepted" on both sides (owner decision EV-09).
  'citizen.verification-rejected': 'ID not accepted',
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

/** `null` (never verified) is shown as an explicit fact, not an empty cell. */
export function verifiedLabel(verified: boolean): string {
  return verified ? 'Verified' : 'Not verified';
}

// ── Account verification (migration 067) ─────────────────────────────────
//
// The account check an officer decides from a valid government ID — not the
// email check above, which the citizen does themselves with a code and which
// is now the secondary fact on this screen.

/**
 * The list filter's own values ('' is "all"), each named by
 * `accountVerificationLabel` so the filter, the row chips and the detail use
 * the same words (EV-09). Labelled when shown, not here: the status map loads
 * from the server after start-up.
 */
export const ACCOUNT_VERIFICATION_FILTERS: readonly AccountVerificationStatus[] = [
  'pending', 'verified', 'rejected', 'unsubmitted',
];

/** True for one of the four statuses the server filters on (a `?verification=` query value is untrusted text). */
export function isAccountVerificationStatus(value: unknown): value is AccountVerificationStatus {
  return value === 'unsubmitted' || value === 'pending' || value === 'verified' || value === 'rejected';
}

/**
 * The chip's words, from the status map's `verification` family ("ID not
 * accepted" for a refused ID, as the citizen reads it). An older server sends
 * no status at all: a dash, never a guessed "Verified".
 */
export function accountVerificationLabel(status: AccountVerificationStatus | null | undefined): string {
  return status ? mapLabel('verification', status) : '—';
}

/** The chip's colour from the same family; grey for no status, never green for an unknown one. */
export function accountVerificationTone(status: AccountVerificationStatus | null | undefined): string {
  return statusTone('verification', status);
}

/** What the citizen chose at sign-up. Only a starting point; it restricts nothing they can file. */
export function registeredAsLabel(value: RegisteredAs | null | undefined): string {
  switch (value) {
    case 'residential': return 'Private individual';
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
      return 'The ID was not accepted and the citizen was asked to upload one again. They cannot file until the '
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

/** The citizen's address on their profile as one line ("Brgy. X", the screen form), to compare with the one printed on the ID. */
export function profileAddressLine(row: {
  street: string | null; barangay: string | null; city: string | null; province: string | null;
}): string {
  return addressLine(row, 'list');
}
