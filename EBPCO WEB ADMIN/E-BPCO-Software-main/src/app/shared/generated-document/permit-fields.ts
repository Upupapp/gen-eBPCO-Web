/**
 * The permit's one field map (design review I3, 4 Nov 2026): the office's
 * copy (this preview) and the citizen's disagreed on about six fields for the
 * same permit, which made one of them look forged. A COPY of the Citizen
 * Portal's core/domain/permit-fields.ts, word for word: the preview prints
 * these labels in this order, and each repo pins its own copy in a spec
 * (user-portal-permit-preview.spec.ts here). Change both together.
 */
export const PERMIT_LABELS = {
  permitNo: 'Permit No.',
  applicationNo: 'Application No.',
  dateIssued: 'Date issued',
  validUntil: 'Valid until',
  ownerName: 'Owner / Permittee name',
  businessName: 'Business name',
  contactNumber: 'Contact number',
  address: 'Address',
  location: 'Location',
  applicationType: 'Application type',
  dateApplied: 'Date applied',
  occupancy: 'Use or character of occupancy',
  scope: 'Scope',
  fee: 'Fee',
  amount: 'Amount',
  totalAmountDue: 'Total amount due',
  balance: 'Balance',
  orderOfPaymentNo: 'Order of Payment No.',
} as const;

/** The permit's sections, in order. "Owner / Applicant" mirrors BOX 1 of the LGU's Unified Application Form. */
export const PERMIT_SECTIONS = ['Owner / Applicant', 'Property', 'Project', 'Assessment / Payment', 'Conditions', 'Approval'] as const;

/** What the Conditions section says when the office recorded none: a fact, in normal ink, never a warning. */
export const NO_CONDITIONS_NOTE = 'No conditions were recorded by the office.';
