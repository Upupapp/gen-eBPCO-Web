// Transaction-based payment ledger — replaces the old application-keyed
// model (one loosely-typed row per application, "verify" flipping every
// pending row for that application to Paid at once). Every payment
// ATTEMPT is its own PaymentTransaction scoped to one Assessment; a
// partial payment, a rejected attempt, and a later successful attempt are
// three distinct rows, never merged or overwritten.

export type PaymentMethod = 'Bank Transfer' | 'Onsite' | 'GCash';

/**
 * GCash (server migration 071): a citizen pays on a GCash checkout and the
 * payment arrives Pending Verification with the checkout's reference as its
 * own; the Cashier verifies it like any other. Only the TEST provider exists
 * (no money is charged), and its references start with this.
 */
export const GCASH_METHOD = 'GCash';
export const GCASH_TEST_REFERENCE_PREFIX = 'GC-TEST-';

function isGcashTest(reference: string | null | undefined): boolean {
  return (reference ?? '').startsWith(GCASH_TEST_REFERENCE_PREFIX);
}

/** True for a payment made on the GCash test checkout (its reference starts GC-TEST-). */
export function isGcashTestPayment(method: string, reference: string | null | undefined): boolean {
  return method === GCASH_METHOD && isGcashTest(reference);
}

/** "Paid through GCash (test mode) · ref GC-TEST-…" for a GCash payment; null for any other method. */
export function gcashPaymentLine(method: string, reference: string | null | undefined): string | null {
  if (method !== GCASH_METHOD) return null;
  const ref = reference?.trim() ?? '';
  return `Paid through GCash${isGcashTest(ref) ? ' (test mode)' : ''}${ref ? ` · ref ${ref}` : ''}`;
}

/** The method as a list shows it under the reference: "GCash (test mode)" for a test checkout's payment, else the method. */
export function paymentMethodText(method: string, reference: string | null | undefined): string {
  return method === GCASH_METHOD && isGcashTest(reference) ? 'GCash (test mode)' : method;
}

/** The Citizen Portal's stand-in reference for an onsite payment the citizen gave no OR number for ("ONSITE-<ms>"). */
const ONSITE_PLACEHOLDER = /^ONSITE-\d+$/;

/** Whether `reference` is that stand-in, a timestamp that means nothing to the Cashier. */
export function isOnsitePlaceholder(reference: string | null | undefined): boolean {
  return ONSITE_PLACEHOLDER.test(reference?.trim() ?? '');
}

/**
 * A payment's reference as staff read it: "Onsite · OR no. at verification"
 * (or the OR number once recorded) in place of the stand-in "ONSITE-1793779254699"
 * (design review, 4 Nov 2026); any real reference as it is. "OR no." is the
 * house label for the receipt number (standards round, EV-25).
 */
export function paymentReferenceText(reference: string, officialReceiptNumber: string | null | undefined): string {
  if (!isOnsitePlaceholder(reference)) return reference;
  return officialReceiptNumber ? `Onsite · OR no. ${officialReceiptNumber}` : 'Onsite · OR no. at verification';
}

export type PaymentTransactionStatus = 'Pending Verification' | 'Verified' | 'Rejected' | 'Voided';

/** Which liability this transaction pays toward — OBO/LGU fees (building/ancillary/filing) are collected separately from BFP fire-code fees in real practice, and each carries its own OR series. */
export type CollectingAgency = 'OBO/LGU' | 'BFP';

/**
 * An official OR number must be entered from an authorized source (the
 * cashier's actual receipt book / the LGU's e-receipting system) — this
 * app can generate its own internal transaction id, but never invents an
 * OR number on someone's behalf. While `orNumber` is null, every
 * generated document referencing this transaction must read "Payment
 * Acknowledgment", never "Official Receipt" (see document-preview.ts).
 */
export interface PaymentTransaction {
  id: string;
  assessmentId: string;
  applicationId: string;
  amountCentavos: number;
  method: PaymentMethod;
  agency: CollectingAgency;
  /** Payer/cashier-supplied reference (bank transaction id, deposit slip number, or an internal counter reference for onsite cash) — must be unique across every transaction, never reused. */
  transactionReference: string;
  /** File name of the uploaded proof of payment — required for every Bank Transfer transaction, always null for Onsite. */
  proofFileName: string | null;
  status: PaymentTransactionStatus;
  submittedAtValue: Date;
  submittedAt: string;
  verifiedAtValue: Date | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  /** Required whenever status is 'Rejected'. */
  rejectionReason: string | null;
  /** Staff member who recorded an onsite payment; null for applicant-submitted bank transfers. */
  recordedBy: string | null;
  /** Never auto-filled — see the module notice above. */
  orNumber: string | null;
  orDate: string | null;
  orIssuedBy: string | null;
  /** True once voided (see PaymentAdjustment) — a voided transaction is kept for audit history but excluded from every balance/total computation. */
  isVoid: boolean;
}

export type PaymentAdjustmentType = 'Void' | 'Reversal' | 'Refund' | 'Correction';

/**
 * The only way a Verified transaction's effect on a balance is ever
 * undone — a Verified row is never edited or deleted directly. Every
 * adjustment carries a required reason and an actor, and is itself
 * permanent (append-only), so the audit trail always shows both the
 * original transaction and what was later done to it.
 */
export interface PaymentAdjustment {
  id: string;
  transactionId: string;
  type: PaymentAdjustmentType;
  amountCentavos: number;
  reason: string;
  actor: string;
  role: string;
  timestampValue: Date;
  timestamp: string;
}
