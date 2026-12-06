import { signal } from '@angular/core';

/**
 * ONE status key -> label -> colour map per status family (standards round,
 * 6 Dec 2026, ED-33 / EV-08), read from GET /public/status-map so the Admin
 * Portal, the Citizen portal and the app show every status the same way.
 *
 * The stored keys stay as each table holds them (Title Case, lower case or
 * kebab-case). `BUNDLED_STATUS_MAP` is a copy of the server's map
 * (ebpco-api common/standards/status-map.ts), used until the call answers and
 * whenever it fails (an older API answers 404): nothing here ever waits on it
 * or breaks without it. An unknown key reads as itself, grey.
 *
 * Colours are five names; `statusTone` turns one into the house chip class
 * (`.tone-grey` ... `.tone-red`, _mixins.scss chip-tones).
 */

export const STATUS_COLOURS = ['grey', 'blue', 'amber', 'green', 'red'] as const;
export type StatusColour = (typeof STATUS_COLOURS)[number];

export interface StatusEntry {
  readonly label: string;
  readonly colour: StatusColour;
}

export type StatusFamily =
  | 'application' | 'applicantStatus' | 'payment' | 'gcashCheckout' | 'documentReview' | 'document' | 'assessment' | 'release'
  | 'delivery' | 'business' | 'verification' | 'accessRequest' | 'recordClaim' | 'staffAccount' | 'citizenAccount'
  | 'tenant';

export type ChoiceList = 'receiveBy' | 'releaseMethod' | 'sex' | 'civilStatus';

export interface StatusMap {
  readonly families: Readonly<Record<string, Readonly<Record<string, StatusEntry>>>>;
  readonly choices: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

const e = (label: string, colour: StatusColour): StatusEntry => ({ label, colour });

/** The server's map as of ebpco-api 0c9e45b (6 Dec 2026). Keep in step with it; the live call wins. */
export const BUNDLED_STATUS_MAP: StatusMap = {
  families: {
    application: {
      Draft: e('Draft', 'grey'),
      Submitted: e('Submitted', 'blue'),
      Received: e('Received', 'blue'),
      'Document Verification': e('Document Verification', 'blue'),
      'Under Evaluation': e('Under Evaluation', 'blue'),
      'Revision Required': e('Revision Required', 'amber'),
      Assessed: e('Assessed', 'amber'),
      'Payment Submitted': e('Payment Submitted', 'blue'),
      'Payment Under Verification': e('Payment Under Verification', 'blue'),
      'Payment Verified': e('Payment Verified', 'blue'),
      'For Approval': e('For Approval', 'blue'),
      Approved: e('Approved', 'green'),
      'Permit Generated': e('Permit Generated', 'green'),
      'Ready for Release': e('Ready for Release', 'green'),
      'Out for Delivery': e('Out for Delivery', 'blue'),
      Released: e('Released', 'green'),
      Completed: e('Completed', 'green'),
      Rejected: e('Rejected', 'red'),
      Cancelled: e('Cancelled', 'grey'),
      Expired: e('Expired', 'red'),
    },
    applicantStatus: {
      Draft: e('Draft', 'grey'),
      Submitted: e('Submitted', 'blue'),
      'Under Review': e('Under Review', 'blue'),
      'Payment Verification': e('Payment Verification', 'blue'),
      Approved: e('Approved', 'green'),
      'Ready for Release': e('Ready for Release', 'green'),
      Rejected: e('Rejected', 'red'),
      Expired: e('Expired', 'red'),
    },
    payment: {
      'Not Yet Available': e('Not Yet Available', 'grey'),
      'Pending Verification': e('Pending Verification', 'blue'),
      Paid: e('Paid', 'green'),
      Overdue: e('Overdue', 'red'),
      Rejected: e('Rejected', 'red'),
      Voided: e('Voided', 'grey'),
      Reversed: e('Reversed', 'amber'),
      Refunded: e('Refunded', 'grey'),
    },
    gcashCheckout: {
      Pending: e('Pending', 'blue'),
      Paid: e('Paid', 'green'),
      Failed: e('Failed', 'red'),
      Cancelled: e('Cancelled', 'grey'),
      Expired: e('Expired', 'grey'),
    },
    /** An officer's verdict on one document (documents.review_status, API 26); no verdict yet reads key ''. */
    documentReview: {
      '': e('Not yet reviewed', 'grey'),
      Missing: e('Missing', 'amber'),
      Uploaded: e('Uploaded', 'blue'),
      Submitted: e('Submitted', 'blue'),
      'Under Review': e('Under Review', 'blue'),
      Accepted: e('Accepted', 'green'),
      Rejected: e('Rejected', 'red'),
      'Revision Required': e('Revision Required', 'amber'),
      Expired: e('Expired', 'red'),
    },
    /** documents.status: the file scan, not an officer's verdict. */
    document: {
      Pending: e('Pending', 'blue'),
      Approved: e('Approved', 'green'),
      Rejected: e('Rejected', 'red'),
      Missing: e('Missing', 'amber'),
    },
    assessment: {
      Draft: e('Draft', 'grey'),
      Submitted: e('Submitted', 'blue'),
      Approved: e('Approved', 'green'),
      Issued: e('Issued', 'green'),
      Withdrawn: e('Withdrawn', 'grey'),
    },
    release: {
      'Not Ready': e('Not Ready', 'grey'),
      'Ready for Release': e('Ready for Release', 'green'),
      Released: e('Released', 'green'),
    },
    delivery: {
      requested: e('Requested', 'blue'),
      'out-for-delivery': e('Out for Delivery', 'blue'),
      delivered: e('Delivered', 'green'),
      received: e('Received', 'green'),
      closed: e('Closed', 'grey'),
      returned: e('Returned', 'amber'),
    },
    business: {
      Active: e('Active', 'green'),
      Inactive: e('Inactive', 'grey'),
    },
    verification: {
      unsubmitted: e('Not Submitted', 'grey'),
      pending: e('Pending', 'blue'),
      verified: e('Verified', 'green'),
      rejected: e('ID not accepted', 'red'),
    },
    accessRequest: {
      pending: e('Pending', 'blue'),
      approved: e('Approved', 'green'),
      rejected: e('Rejected', 'red'),
    },
    recordClaim: {
      pending: e('Pending', 'blue'),
      confirmed: e('Confirmed', 'green'),
      rejected: e('Rejected', 'red'),
    },
    staffAccount: {
      Active: e('Active', 'green'),
      Pending: e('Pending', 'blue'),
      Disabled: e('Disabled', 'grey'),
    },
    citizenAccount: {
      active: e('Active', 'green'),
      disabled: e('Disabled', 'grey'),
    },
    // The provider's console only (platform API tenants.status): not in the
    // server's /public/status-map, which belongs to one municipality, so this
    // bundled family is the one map for it. Expired is red, as everywhere.
    tenant: {
      provisioning: e('Provisioning', 'blue'),
      active: e('Active', 'green'),
      suspended: e('Suspended', 'red'),
      expired: e('Expired', 'red'),
      closed: e('Closed', 'grey'),
      failed: e('Failed', 'red'),
    },
  },
  choices: {
    receiveBy: { pickup: 'Pick up at the office', delivery: 'Delivery by courier' },
    releaseMethod: {
      'Physical Claim': 'Picked up by the holder',
      'Authorized Representative': 'Picked up by a representative',
      'Courier Delivery': 'Delivered by courier',
    },
    sex: { Male: 'Male', Female: 'Female', 'Prefer not to say': 'Prefer not to say' },
    civilStatus: {
      Single: 'Single', Married: 'Married', 'Live-in': 'Live-in', Widowed: 'Widowed',
      Separated: 'Separated', Annulled: 'Annulled', Divorced: 'Divorced',
    },
  },
};

const current = signal<StatusMap>(BUNDLED_STATUS_MAP);

function isColour(value: unknown): value is StatusColour {
  return typeof value === 'string' && (STATUS_COLOURS as readonly string[]).includes(value);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * Takes the server's answer: every well-formed entry replaces the bundled one;
 * a family, entry or choice list the server leaves out (or sends malformed)
 * keeps the bundled copy. Returns false when the answer held nothing usable.
 */
export function useStatusMap(answer: unknown): boolean {
  const body = record(answer);
  const families = record(body?.['families']);
  const choices = record(body?.['choices']);
  if (families === null && choices === null) return false;
  const nextFamilies: Record<string, Record<string, StatusEntry>> = {};
  for (const [name, entries] of Object.entries(BUNDLED_STATUS_MAP.families)) nextFamilies[name] = { ...entries };
  for (const [name, entries] of Object.entries(families ?? {})) {
    const family = record(entries);
    if (family === null) continue;
    const target = nextFamilies[name] ?? (nextFamilies[name] = {});
    for (const [key, raw] of Object.entries(family)) {
      const entry = record(raw);
      if (entry !== null && typeof entry['label'] === 'string' && isColour(entry['colour'])) {
        target[key] = { label: entry['label'], colour: entry['colour'] };
      }
    }
  }
  const nextChoices: Record<string, Record<string, string>> = {};
  for (const [name, labels] of Object.entries(BUNDLED_STATUS_MAP.choices)) nextChoices[name] = { ...labels };
  for (const [name, labels] of Object.entries(choices ?? {})) {
    const list = record(labels);
    if (list === null) continue;
    const target = nextChoices[name] ?? (nextChoices[name] = {});
    for (const [key, label] of Object.entries(list)) if (typeof label === 'string') target[key] = label;
  }
  current.set({ families: nextFamilies, choices: nextChoices });
  return true;
}

/** Back to the bundled copy (tests). */
export function resetStatusMap(): void {
  current.set(BUNDLED_STATUS_MAP);
}

/** The label and colour of one stored key; an unknown (or missing) key reads as itself, grey. */
export function statusEntry(family: StatusFamily, key: string | null | undefined): StatusEntry {
  const text = key ?? '';
  return current().families[family]?.[text] ?? { label: text === '' ? '—' : text, colour: 'grey' };
}

export function statusLabel(family: StatusFamily, key: string | null | undefined): string {
  return statusEntry(family, key).label;
}

export function statusColour(family: StatusFamily, key: string | null | undefined): StatusColour {
  return statusEntry(family, key).colour;
}

/** The house chip class for a status: `tone-grey`, `tone-blue`, `tone-amber`, `tone-green` or `tone-red`. */
export function statusTone(family: StatusFamily, key: string | null | undefined): string {
  return `tone-${statusColour(family, key)}`;
}

/**
 * The documentReview key of one document row (API 26): `reviewKey` is the
 * officer's verdict as the server sent it, '' while there is none ("Not yet
 * reviewed"); a demo row has none and reads its own status.
 */
export function documentReviewKey(doc: { readonly status: string; readonly reviewKey?: string }): string {
  return doc.reviewKey ?? doc.status;
}

/** The chip class for a colour name the caller already has. */
export function toneOf(colour: StatusColour): string {
  return `tone-${colour}`;
}

/** A choice's label (receiveBy, releaseMethod, sex, civilStatus); an unknown key reads as itself. */
export function choiceLabel(list: ChoiceList, key: string | null | undefined): string {
  const text = key ?? '';
  return current().choices[list]?.[text] ?? (text === '' ? '—' : text);
}

/** A choice list's keys and labels, in the server's order. */
export function choiceOptions(list: ChoiceList): ReadonlyArray<{ value: string; label: string }> {
  return Object.entries(current().choices[list] ?? {}).map(([value, label]) => ({ value, label }));
}
