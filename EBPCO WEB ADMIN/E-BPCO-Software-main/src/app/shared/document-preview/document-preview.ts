import { formatTime, paperDate } from '../../core/format/date';
import { formatPeso } from '../../core/format/money';
import { formatMobile } from '../../core/format/phone';
import { pluralWord } from '../../core/format/plural';
import { choiceLabel, statusLabel } from '../../core/status/status-map';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ApplicationStore } from '../../core/domain/application-store';
import { AssessmentStore } from '../../core/domain/assessment-store';
import { requirementsFor } from '../../core/domain/requirements-catalog';
import { departmentName, issuingOffices } from '../../core/domain/department.model';
import { paymentReferenceText } from '../../core/domain/payment.model';
import { PERMIT_CHECKLIST_KEY, checklistAppliesTo, permitFormKey } from '../../core/domain/permit-form-templates';
import { LguSettings } from '../../core/lgu/lgu-settings';
import {
  ApplicationDetail,
  ApplicationOrderOfPayment,
  ApplicationPaymentRow,
  StaffApplicationsApi,
} from '../../core/api/staff-applications.api';
import { FeeLine, FEE_LINES } from '../../core/api/staff-payments.api';
import { PLACEHOLDER_NOT_ASSIGNED, PLACEHOLDER_NOT_ON_FILE, formatPaperDate } from '../generated-document/doc-format';
import { NOT_RECORDED, permitValidityText } from '../../core/domain/permit-validity';

export type SampleDocumentKind =
  | 'application-form'
  | 'assessment'
  | 'evaluation-notice'
  | 'official-receipt'
  | 'permit'
  | 'release-form';

const KIND_TITLES: Record<SampleDocumentKind, string> = {
  'application-form': 'Application Form',
  assessment: 'Order of Payment / Assessment Form',
  'evaluation-notice': 'Evaluation Notice',
  'official-receipt': 'Official Receipt',
  permit: 'Permit / Clearance',
  'release-form': 'Release Form',
};

const RECEIPT_LINE_LABELS: Record<FeeLine, string> = {
  filing: 'Filing Fee',
  processing: 'Processing Fee',
  architectural: 'Architectural Fee',
  structural: 'Structural Fee',
  electrical: 'Electrical Fee',
  others: 'Other Fees',
};

/** "₱1,234.00" (the house formatter); a fee with no amount yet reads "Requires assessor input". */
function formatPHP(centavos: number | null): string {
  return formatPeso(centavos, 'Requires assessor input');
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const GROUPS = ['', ' Thousand', ' Million', ' Billion'];

function threeDigitsToWords(value: number): string {
  let n = value;
  let str = '';
  if (n >= 100) {
    str += `${ONES[Math.floor(n / 100)]} Hundred `;
    n %= 100;
  }
  if (n >= 20) {
    str += `${TENS[Math.floor(n / 10)]} `;
    n %= 10;
  }
  if (n > 0) str += `${ONES[n]} `;
  return str.trim();
}

function pesosToWords(pesos: number): string {
  if (pesos === 0) return 'Zero';
  let n = Math.floor(pesos);
  const parts: string[] = [];
  let groupIndex = 0;
  while (n > 0) {
    const chunk = n % 1000;
    if (chunk > 0) parts.unshift(`${threeDigitsToWords(chunk)}${GROUPS[groupIndex]}`);
    n = Math.floor(n / 1000);
    groupIndex++;
  }
  return parts.join(' ');
}

/** Amount-in-words phrasing with centavos spelled out (not as a "XX/100" fraction), e.g. "One Thousand Two Hundred Fifty Pesos and Fifty Centavos" — omitted entirely when there are no centavos. */
function amountInWords(centavos: number): string {
  const pesos = Math.floor(centavos / 100);
  const cents = Math.round(centavos % 100);
  const pesosPart = `${pesosToWords(pesos)} ${pluralWord(pesos, 'Peso')}`;
  if (cents === 0) return pesosPart;
  return `${pesosPart} and ${threeDigitsToWords(cents)} ${pluralWord(cents, 'Centavo')}`;
}

/**
 * Renders one printable document (application form, assessment, evaluation
 * notice, official receipt / payment acknowledgment, permit/clearance, or
 * release form).
 *
 * 'application-form', 'evaluation-notice', 'permit', and 'release-form' are
 * populated from the local ApplicationStore records — never invented
 * figures. 'official-receipt' and 'assessment' are populated from the REAL
 * backend (`StaffApplicationsApi.detail()`'s `payments`/`orderOfPayment`)
 * instead, with `AssessmentStore` (a client-side demo engine the real
 * Payments page, `pages/payments/payments.ts`, never writes to) kept only
 * as a fallback for when no real Order of Payment exists yet: a payment or
 * assessment genuinely recorded through the real flow used to be invisible
 * here — this screen said "no payment has been recorded yet" / "no
 * assessment has been drafted yet" for one that plainly had been.
 *
 * The "never present a placeholder OR number as an official receipt" rule
 * still holds: the title and header both read "Payment Acknowledgment"
 * unless the payment being shown carries a real `officialReceiptNumber`
 * (every Onsite payment gets one immediately; a verified bank-transfer
 * payment gets one when the cashier verifies it) — and the PAID stamp only
 * ever renders once that real OR number is on file.
 */
@Component({
  selector: 'app-document-preview',
  imports: [],
  templateUrl: './document-preview.html',
  styleUrl: './document-preview.scss',
})
export class DocumentPreview {
  private readonly store = inject(ApplicationStore);
  private readonly assessmentStore = inject(AssessmentStore);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly applicationsApi = inject(StaffApplicationsApi);
  private readonly lgu = inject(LguSettings);

  // ---- Letterhead, from the LGU settings ---------------------------------

  /** The LGU's seal as a `blob:` URL; no image when none is set. */
  protected readonly sealUrl = this.lgu.sealUrl;
  /** "Province of …", or null (Metro Manila, or before an LGU is set). */
  protected readonly provinceLine = computed(() => {
    const province = this.lgu.printedProvince();
    return province === null ? null : `Province of ${province}`;
  });
  /** "Municipality of X" / "City of Y"; the system's name before an LGU is set. */
  protected readonly lguLine = computed(() => this.lgu.officialName() || this.lgu.systemName());
  /** "Electronic Building Permit and Certificate of Occupancy (eBPCO)". */
  protected readonly taglineLine = computed(() => {
    const tagline = this.lgu.tagline();
    return tagline === '' ? this.lgu.systemName() : `${tagline} (${this.lgu.systemName()})`;
  });

  readonly applicationId = input.required<string>();
  readonly kind = input.required<SampleDocumentKind>();
  /** Optional — when the caller already knows which payment to show (e.g. the Transactions tab), pin the receipt view to that one rather than "the latest". */
  readonly transactionId = input<string | null>(null);
  readonly closed = output<void>();

  // Papers print dates as "December 6, 2026" (owner decision EV-21, 6 Dec
  // 2026): Orders of Payment, receipts and the permit alike.
  protected readonly formatPaperDate = formatPaperDate;
  protected readonly formatPHP = formatPHP;
  protected readonly formatMobile = formatMobile;
  protected readonly choiceLabel = choiceLabel;
  protected readonly notOnFile = PLACEHOLDER_NOT_ON_FILE;
  protected readonly notAssigned = PLACEHOLDER_NOT_ASSIGNED;

  // Superseded 2026-09-27 (owner: "fix all bugs"): "SAMPLE — NOT AN OFFICIAL
  // RECEIPT" sat over a document titled "Official Receipt" once the Cashier
  // had recorded a real OR number. The watermark now says what the page is:
  // an electronic copy of a recorded Official Receipt, or not yet verified.
  // Same wording as the Citizen Portal's receipt.
  protected receiptWatermarkText(): string {
    return this.hasOfficialReceipt() ? 'ELECTRONIC COPY' : 'NOT YET VERIFIED';
  }
  protected readonly notRecorded = NOT_RECORDED;

  /** "Valid Until": the paper's date; a Certificate of Occupancy's "No fixed expiry (…)"; otherwise "Not recorded". */
  protected validUntil(permitType: string | null | undefined, expiryDate: string | null | undefined): string {
    return permitValidityText(permitType, expiryDate, (date) => formatPaperDate(date));
  }

  // ---- Real backend data, for the 'official-receipt' kind only -----------

  private readonly detail = signal<ApplicationDetail | null>(null);

  constructor() {
    effect(() => {
      const key = this.kind() === 'permit' && this.hasPermitForm() ? this.permitFormKey() : null;
      untracked(() => {
        this.permitFormBlob.set('loading');
        if (key === null) return;
        void this.lgu.formBlobUrl(key).then((url) => {
          // Another application or kind may have been opened meanwhile.
          if (this.permitFormKey() === key && this.kind() === 'permit') this.permitFormBlob.set(url);
        });
      });
    });
    effect(() => {
      const id = this.applicationId();
      if (this.kind() !== 'official-receipt') return;
      untracked(() => void this.loadDetail(id));
    });
  }

  private async loadDetail(applicationId: string): Promise<void> {
    const result = await this.applicationsApi.detail(applicationId);
    this.detail.set(result.kind === 'ok' ? result.detail : null);
  }

  protected readonly receiptOrder = computed<ApplicationOrderOfPayment | null>(
    () => this.detail()?.orderOfPayment ?? null,
  );

  protected readonly focusedPayment = computed<ApplicationPaymentRow | null>(() => {
    const pinned = this.transactionId();
    const rows = this.detail()?.payments ?? [];
    if (pinned) return rows.find((p) => p.id === pinned) ?? null;
    // Default to the latest Paid payment (a real payment acknowledgment/
    // receipt only ever represents money actually confirmed received),
    // falling back to the latest of any status so a still-pending
    // bank-transfer submission can at least show what was submitted.
    const paid = [...rows].reverse().find((p) => p.status === 'Paid');
    return paid ?? rows[rows.length - 1] ?? null;
  });

  protected readonly receiptFeeLines = computed(() => {
    const order = this.receiptOrder();
    if (!order) return [];
    const centavosByLine: Record<FeeLine, number> = {
      filing: order.filingCentavos,
      processing: order.processingCentavos,
      architectural: order.architecturalCentavos,
      structural: order.structuralCentavos,
      electrical: order.electricalCentavos,
      others: order.othersCentavos,
    };
    return FEE_LINES
      .filter((line) => centavosByLine[line] > 0)
      .map((line) => ({ label: RECEIPT_LINE_LABELS[line], amount: formatPHP(centavosByLine[line]) }));
  });

  protected readonly receiptTotalDue = computed(() => {
    const order = this.receiptOrder();
    return order ? formatPHP(order.totalCentavos) : 'Not yet assessed';
  });

  protected readonly row = computed(() => this.store.getById(this.applicationId()));
  protected readonly applicant = computed(() => {
    const row = this.row();
    return row ? this.store.getApplicant(row.applicantId) : undefined;
  });
  protected readonly business = computed(() => {
    const row = this.row();
    return row ? this.store.getBusiness(row.businessId) : undefined;
  });
  /** The real linked Business's name -> the application's own denormalized businessName (legacy fallback) -> the papers' "Not on file". Never the applicant's name — mirrors ApplicationStore.getApplicationContext's fallback rule. */
  protected readonly businessLabel = computed(() => {
    const row = this.row();
    if (!row) return PLACEHOLDER_NOT_ON_FILE;
    return this.business()?.name || row.businessName || PLACEHOLDER_NOT_ON_FILE;
  });
  protected readonly requirements = computed(() => {
    const row = this.row();
    return row ? requirementsFor(row.permitType) : null;
  });
  protected readonly permit = computed(() => this.store.getPermit(this.applicationId()));
  /**
   * The settings key of this permit type's blank form; null without a permit
   * type — a form chosen from a guess would be the wrong one.
   */
  private readonly permitFormKey = computed(() => {
    const row = this.row();
    return row?.permitType ? permitFormKey(row.permitType) : null;
  });
  /** Whether the LGU uploaded a blank form for this permit type (Settings > Forms). */
  protected readonly hasPermitForm = computed(() => {
    const key = this.permitFormKey();
    return key !== null && this.lgu.formUrl(key) !== null;
  });
  /**
   * The form's bytes as a `blob:` URL, for the iframe: the API is another
   * origin and the CSP frames only 'self' and blob:. 'loading' until fetched;
   * null when it could not be.
   */
  private readonly permitFormBlob = signal<string | null | 'loading'>('loading');
  protected readonly permitFormLoading = computed(() => this.permitFormBlob() === 'loading');
  protected readonly permitFormSafeUrl = computed<SafeResourceUrl | null>(() => {
    const url = this.permitFormBlob();
    return url === null || url === 'loading' ? null : this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });
  /** Where Print / Download and "Open the form" go: the fetched copy, else the API's own address. */
  protected readonly permitFormOpenUrl = computed(() => {
    const blob = this.permitFormBlob();
    if (blob !== null && blob !== 'loading') return blob;
    const key = this.permitFormKey();
    return key === null ? null : this.lgu.formUrl(key);
  });
  /** The LGU's documentary-requirements checklist, when it applies (Building Permit family + Certificate of Occupancy) and was uploaded. Opened as a normal link, not embedded. */
  protected readonly permitChecklistUrl = computed(() => {
    const row = this.row();
    return row?.permitType && checklistAppliesTo(row.permitType) ? this.lgu.formUrl(PERMIT_CHECKLIST_KEY) : null;
  });
  protected readonly release = computed(() => this.store.getRelease(this.applicationId()));

  /**
   * The 'assessment' document kind ("Order of Payment / Assessment Form")
   * used to read ONLY `assessmentStore` — the same client-side demo engine
   * `receiptOrder` above was fixed to stop depending on (see the module
   * notice), so this preview told an assessor "No assessment has been
   * drafted yet" for an application that genuinely had a real, issued
   * Order of Payment, visible on the Payments page itself. Real order
   * first, same as `receiptOrder`; the demo store is a fallback for when
   * no real order exists yet, never the other way around.
   */
  protected readonly assessment = computed(() => {
    const order = this.receiptOrder();
    if (order) {
      const centavosByLine: Record<FeeLine, number> = {
        filing: order.filingCentavos,
        processing: order.processingCentavos,
        architectural: order.architecturalCentavos,
        structural: order.structuralCentavos,
        electrical: order.electricalCentavos,
        others: order.othersCentavos,
      };
      const paid = (this.detail()?.payments ?? []).some((p) => p.status === 'Paid');
      return {
        opsNumber: order.number as string | null,
        status: (paid ? 'Paid' : 'Issued') as 'Paid' | 'Issued',
        dueDate: order.dueDate,
        // No assessor name/role is exposed by the real Order of Payment —
        // '—' for genuinely unknown, never a guessed name.
        assessorName: '—',
        assessorRole: '',
        lineItems: FEE_LINES
          .filter((line) => centavosByLine[line] > 0)
          .map((line) => ({
            included: true,
            name: RECEIPT_LINE_LABELS[line],
            amountCentavos: centavosByLine[line] as number | null,
            legalBasisTitle: order.feeScheduleVersion ? `LGU Fee Schedule ${order.feeScheduleVersion}` : '',
            legalBasisUrl: '',
            requiresAssessorInput: false,
          })),
        totalCentavos: order.totalCentavos,
        balanceCentavos: paid ? 0 : order.totalCentavos,
      };
    }
    // Seed/demo fallback only — no real Order of Payment exists yet.
    return this.assessmentStore.getActiveAssessment(this.applicationId()) ?? null;
  });

  /** True only once the focused payment carries a real, cashier-entered OR number — see the module notice above. */
  protected readonly hasOfficialReceipt = computed(() => !!this.focusedPayment()?.officialReceiptNumber);

  protected readonly amountInWordsText = computed(() => {
    const order = this.receiptOrder();
    return order ? amountInWords(order.totalCentavos) : '';
  });

  /** "December 6, 2026 at 4:00 PM": a paper's date (EV-21), and the time this copy was drawn. */
  protected readonly generatedOn = (() => {
    const now = new Date();
    return `${paperDate(now)} at ${formatTime(now)}`;
  })();

  protected readonly title = computed(() => {
    if (this.kind() === 'official-receipt' && !this.hasOfficialReceipt()) {
      return 'Payment Acknowledgment';
    }
    return KIND_TITLES[this.kind()];
  });

  protected readonly evaluations = computed(() => this.store.getEvaluations(this.applicationId()));

  protected readonly feeLines = computed(() => {
    const assessment = this.assessment();
    if (!assessment) return [];
    return assessment.lineItems
      .filter((l) => l.included)
      .map((l) => ({
        label: l.name,
        amount: formatPHP(l.amountCentavos),
        legalBasisTitle: l.legalBasisTitle,
        legalBasisUrl: l.legalBasisUrl,
        requiresAssessorInput: l.requiresAssessorInput && l.amountCentavos === null,
      }));
  });

  protected readonly totalDue = computed(() => {
    const assessment = this.assessment();
    return assessment ? formatPHP(assessment.totalCentavos) : 'Not yet assessed';
  });

  protected readonly balanceDue = computed(() => {
    const assessment = this.assessment();
    return assessment ? formatPHP(assessment.balanceCentavos) : '—';
  });

  protected departmentLabel(id: string): string {
    return departmentName(id);
  }

  /** The treasurer's office as this LGU names it. */
  protected readonly treasurerOffice = computed(() => issuingOffices().treasurer.full);

  /** "Onsite · OR No. …" in place of the Citizen Portal's stand-in "ONSITE-<ms>" reference. */
  /** The status the payment READS (API 27): `displayStatus` ("Rejected" for a rejected proof), else the stored status from an older server; in the status map's words. */
  protected paymentStatusText(txn: { status: string; displayStatus?: string | null }): string {
    return statusLabel('payment', txn.displayStatus ?? txn.status);
  }

  protected referenceText(txn: { referenceNumber: string; officialReceiptNumber?: string | null }): string {
    return paymentReferenceText(txn.referenceNumber, txn.officialReceiptNumber ?? null);
  }

  protected close(): void {
    this.closed.emit();
  }

  protected print(): void {
    // The permit form is a PDF in an iframe. window.print() on the parent
    // page captures that iframe's on-screen box — one page tall, and often
    // blank, since the PDF viewer paints out of process. Open the PDF itself
    // and the browser's own viewer prints/downloads it whole.
    const pdf = this.kind() === 'permit' && this.hasPermitForm() ? this.permitFormOpenUrl() : null;
    if (pdf) {
      window.open(pdf, '_blank', 'noopener');
      return;
    }
    window.print();
  }
}
