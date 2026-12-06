import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import qrcodegen from 'qrcode-generator';
import { USER_PORTAL_BASE_URL } from '../../core/config/user-portal.config';
import { ApplicationStore } from '../../core/domain/application-store';
import { AssessmentStore } from '../../core/domain/assessment-store';
import { requirementsFor } from '../../core/domain/requirements-catalog';
import { departmentName, issuingOffices } from '../../core/domain/department.model';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { businessNameOf } from '../../core/domain/applicant-label';
import { formatTime, paperDate } from '../../core/format/date';
import { addressLine } from '../../core/format/address';
import { formatMobile } from '../../core/format/phone';
import { occupancyLabelOf } from '../../core/domain/occupancy';
import { propertyRows } from '../../core/domain/property-address';
import { NOT_RECORDED, permitValidityText } from '../../core/domain/permit-validity';
import { formatPaperDate, formatPHP } from './doc-format';
import { NO_CONDITIONS_NOTE, PERMIT_LABELS } from './permit-fields';
import { agencyHeaderFor, documentTitleFor } from './user-portal-document-helpers';
import { ApplicationDetail, StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { FeeLine, FEE_LINES } from '../../core/api/staff-payments.api';

type WatermarkText = 'SAMPLE — NOT AN OFFICIAL PERMIT';

interface QrCell {
  x: number;
  y: number;
}

const LINE_LABELS: Record<FeeLine, string> = {
  filing: 'Filing Fee',
  processing: 'Processing Fee',
  architectural: 'Architectural Fee',
  structural: 'Structural Fee',
  electrical: 'Electrical Fee',
  others: 'Other Fees',
};

/** The template's own view of an assessment — the minimal shape shared by a real Order of Payment and the local demo `Assessment` model, so `assessment()` can return either without either one leaking fields the other doesn't have. */
interface PermitAssessmentLine {
  readonly code: string;
  readonly name: string;
  readonly legalBasisTitle: string;
  readonly authority: string;
  readonly amountCentavos: number | null;
}
interface PermitAssessmentView {
  readonly lineItems: readonly PermitAssessmentLine[];
  /** An "Authority" column only when a line names its legal basis; the fee schedule's version ("2026.1") is not one. */
  readonly showAuthority: boolean;
  readonly totalCentavos: number;
  readonly balanceCentavos: number;
  readonly opsNumber: string | null;
  readonly status: string;
}

/**
 * Renders the SAME document an applicant sees on the User Portal's own
 * permit page (ebpco-user-portal's features/applications/permit-document.page.ts)
 * — same fields, same section order, same CSS classes — so a staff member
 * previewing a permit here sees exactly what the applicant would download.
 * Deliberately does not surface the richer technical-data/equipment/
 * professional/related-permit sections the Admin Portal's own
 * GeneratedPermitDocument shows: the User Portal has no data source for
 * those, so a "same as the applicant sees" preview cannot show them either.
 */
@Component({
  selector: 'app-user-portal-permit-preview',
  templateUrl: './user-portal-permit-preview.html',
  styleUrl: './user-portal-permit-preview.scss',
})
export class UserPortalPermitPreview {
  private readonly store = inject(ApplicationStore);
  private readonly assessmentStore = inject(AssessmentStore);
  private readonly userPortalBaseUrl = inject(USER_PORTAL_BASE_URL);
  private readonly applicationsApi = inject(StaffApplicationsApi);
  private readonly lgu = inject(LguSettings);

  /** The LGU's seal (a `blob:` URL), or null — the header then shows no image. */
  protected readonly sealUrl = this.lgu.sealUrl;
  /**
   * Who issues the document, for the footer: "the Municipality of X,
   * Province"; "the City of Manila" (Metro Manila prints no province); null
   * before an LGU is set.
   */
  protected readonly issuer = computed(() => {
    const official = this.lgu.officialName();
    if (official === '') return null;
    const province = this.lgu.printedProvince();
    return province === null ? official : `${official}, ${province}`;
  });

  readonly applicationId = input.required<string>();

  protected readonly formatPHP = formatPHP;
  protected readonly notRecorded = NOT_RECORDED;
  /** The one field map, the Citizen Portal's own words (permit-fields.ts). */
  protected readonly L = PERMIT_LABELS;
  protected readonly noConditions = NO_CONDITIONS_NOTE;

  /** "Valid until": the paper's date ("December 6, 2026"); a Certificate of Occupancy's "No fixed expiry (…)"; otherwise "Not recorded". */
  protected validUntil(permitType: string | null | undefined, expiryDate: string | null | undefined): string {
    return permitValidityText(permitType, expiryDate, (date) => formatPaperDate(date));
  }

  // ---- Real backend data --------------------------------------------------
  //
  // `GET /staff/applications/:id` already returns `business` and `permit`
  // (staff-queue.service.ts queries `generated_permits`/`businesses`
  // directly) — this component just never fetched it, so it fell back to
  // ApplicationStore's local demo records (always empty for a real
  // application) and, for the permit specifically, to a same-session-only
  // cache that went blank on refresh or in a second tab. That is why a
  // permit generated moments earlier could read "Not yet assigned" again,
  // and why a real business's own address read "Not on file".

  private readonly detail = signal<ApplicationDetail | null>(null);

  constructor() {
    effect(() => {
      const id = this.applicationId();
      untracked(() => void this.loadDetail(id));
    });
  }

  private async loadDetail(applicationId: string): Promise<void> {
    const result = await this.applicationsApi.detail(applicationId);
    this.detail.set(result.kind === 'ok' ? result.detail : null);
  }

  /** "December 6, 2026 at 4:00 PM": a paper's date, and the time this copy was drawn. */
  protected readonly generatedOn = (() => {
    const now = new Date();
    return `${paperDate(now)} at ${formatTime(now)}`;
  })();

  protected readonly row = computed(() => this.store.getById(this.applicationId()));
  /** The application's reference ("E-BPCO-2026-000018") on the number block and footer; never the internal UUID. */
  protected readonly documentRef = computed(() => {
    const row = this.row();
    if (row?.referenceNumber) return row.referenceNumber;
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return row && !UUID.test(row.id) ? row.id : 'Not yet assigned';
  });
  /** Contact mobile number: real, from the applicant's account — `applicant()`'s own `mobileNumber` is a local-demo-only field that a real application never has. */
  protected readonly contactMobile = computed(() => this.detail()?.applicantMobile ?? null);
  protected readonly applicant = computed(() => {
    const row = this.row();
    return row ? this.store.getApplicant(row.applicantId) : undefined;
  });
  protected readonly business = computed(() => {
    const real = this.detail()?.business;
    if (real) return real;
    const row = this.row();
    return row ? this.store.getBusiness(row.businessId) : undefined;
  });
  /**
   * "Business name", printed only for a business application, so the
   * occupancy is the permit's one statement of use (design review, 4 Nov
   * 2026: "Business / Project: Residential" sat next to a Group E occupancy).
   */
  protected readonly businessName = computed<string | null>(() => {
    const applyingAs = this.detail()?.summary?.applyingAs ?? this.row()?.applyingAs;
    if (applyingAs === 'residential') return null;
    return businessNameOf(this.business()?.name) ?? businessNameOf(this.row()?.businessName);
  });
  /**
   * The "Property" section: the application's own project / property address
   * (`location`), falling back to the business's only when the application has
   * none. It read the business's address alone, so a Residential application
   * printed "Not on file" in all four rows (recording, 4 Nov 2026).
   */
  protected readonly propertyFields = computed(() =>
    propertyRows(this.detail()?.summary?.location ?? this.row()?.location, this.business()),
  );
  /**
   * The owner's own address, as the citizen's copy of the same permit prints
   * it (QA TC-17, 2026-10-03: this copy read "Not on file" where the citizen's
   * read their street). From the applicant's account on the real record; the
   * demo record's own line otherwise.
   */
  protected readonly ownerAddress = computed<string | null>(() => {
    const address = this.detail()?.applicantAddress;
    if (address) {
      // A paper writes "Barangay X" (EV-19), as the server's own owner snapshot does.
      const line = addressLine(address, 'paper', '');
      return line === '' ? null : line;
    }
    return this.applicant()?.addressLine ?? null;
  });
  /**
   * The Owner / Applicant block. The permit's own copy, kept when it was
   * generated (server migration 073), printed exactly as stored: an issued
   * permit is a legal record, and a citizen's later profile edit must not
   * rewrite it. A permit generated since the owner decision of 6 Dec 2026
   * stores the official name ("JUAN SANTOS DELA CRUZ JR."), "Barangay X" and
   * "0917 123 4567" itself (EV-11/ED-05); one issued before keeps its own words.
   * A null there was not on file at issue. From an older server, or for a demo
   * record, the profile as before, the mobile as "0917 123 4567".
   */
  protected readonly owner = computed<{ name: string | null; contact: string | null; address: string | null }>(() => {
    const kept = this.detail()?.permit;
    if (kept && kept.ownerName !== undefined) {
      return { name: kept.ownerName || null, contact: kept.ownerContact || null, address: kept.ownerAddress || null };
    }
    const mobile = this.contactMobile();
    return {
      name: this.row()?.applicant || null,
      contact: mobile ? formatMobile(mobile, '') || null : null,
      address: this.ownerAddress(),
    };
  });

  protected readonly permit = computed(() => {
    const real = this.detail()?.permit;
    if (real) {
      return {
        permitNumber: real.permitNumber,
        issuedDate: real.issuedDate,
        // Recorded since server migration 064 (QA TC-04, TC-18).
        expiryDate: real.expiresOn ?? null,
        approvingOfficial: real.approvingOfficial ?? undefined,
        approvingOffice: real.approvingOffice ?? undefined,
      };
    }
    // Seed/demo fallback only — a real application's permit always comes
    // from `detail().permit` above once `POST .../permit` has run.
    return this.store.getPermit(this.applicationId());
  });
  /**
   * The paper's "Date issued": the server's own `issuedOnText` ("December 6,
   * 2026") when it sends one, else the Manila day (`issuedOn`, else the
   * stored date) in the paper's shape (owner decision EV-21); "Not yet
   * assigned" before a permit exists.
   */
  protected readonly issuedOnText = computed(() => {
    const real = this.detail()?.permit as
      | { readonly issuedDate: string; readonly issuedOn?: string | null; readonly issuedOnText?: string | null }
      | null
      | undefined;
    if (real) return real.issuedOnText || formatPaperDate(real.issuedOn ?? real.issuedDate);
    return formatPaperDate(this.permit()?.issuedDate);
  });

  /** Whatever the approving officer typed into "Conditions" when generating this permit — real, per-permit text, never invented. `null`/empty falls back to the permit type's generic validity boilerplate in the template. */
  protected readonly permitConditions = computed(() => this.detail()?.permit?.conditions ?? null);
  /** What the Building Official wrote the permit covers — it was collected and never printed. */
  protected readonly permitScope = computed(() => this.detail()?.permit?.scope || null);
  /** Migration 071: "Group A — Residential, Dwellings" from the filed form; null (no line printed) when none was given. */
  protected readonly occupancy = computed(() => occupancyLabelOf(this.detail()?.form));
  protected readonly formatPaperDate = formatPaperDate;

  protected readonly assessment = computed<PermitAssessmentView | null>(() => {
    const order = this.detail()?.orderOfPayment;
    if (order) {
      const centavosByLine: Record<FeeLine, number> = {
        filing: order.filingCentavos,
        processing: order.processingCentavos,
        architectural: order.architecturalCentavos,
        structural: order.structuralCentavos,
        electrical: order.electricalCentavos,
        others: order.othersCentavos,
      };
      const lineItems = FEE_LINES
        .filter((line) => centavosByLine[line] > 0)
        .map((line) => ({
          code: line as string,
          name: LINE_LABELS[line],
          legalBasisTitle: '',
          authority: order.feeScheduleVersion,
          amountCentavos: centavosByLine[line] as number | null,
        }));
      const settled = (this.detail()?.payments ?? []).some((p) => p.status === 'Paid');
      return {
        lineItems,
        showAuthority: false,
        totalCentavos: order.totalCentavos,
        balanceCentavos: settled ? 0 : order.totalCentavos,
        opsNumber: order.number,
        status: settled ? 'Paid' : 'Assessed',
      };
    }
    // Seed/demo fallback only.
    const demo = this.assessmentStore.getActiveAssessment(this.applicationId());
    if (!demo) return null;
    return {
      lineItems: demo.lineItems.map((l) => ({
        code: l.code,
        name: l.name,
        legalBasisTitle: l.legalBasisTitle,
        authority: l.authority,
        amountCentavos: l.amountCentavos,
      })),
      showAuthority: demo.lineItems.some((l) => !!l.legalBasisTitle),
      totalCentavos: demo.totalCentavos,
      balanceCentavos: demo.balanceCentavos,
      opsNumber: demo.opsNumber,
      status: demo.status,
    };
  });
  protected readonly requirements = computed(() => {
    const row = this.row();
    return row ? requirementsFor(row.permitType) : null;
  });

  protected readonly reviewingOffice = computed(() => {
    const req = this.requirements();
    return req ? departmentName(req.responsibleDepartmentId) : null;
  });

  protected readonly config = computed(() => {
    const row = this.row();
    if (!row) return null;
    return {
      header: agencyHeaderFor(this.reviewingOffice() ?? issuingOffices().buildingOfficial.full),
      // A document cannot be titled for a permit the portal cannot name. The
      // subtitle says so rather than the header implying a specific permit.
      title:
        row.permitType === null
          ? { title: 'Permit', subtitle: 'Permit type not recorded' }
          : documentTitleFor(row.permitType),
    };
  });

  // Every stage gets the SAME watermark rather than a "DRAFT" / "FOR REVIEW"
  // progression that reads as if the document itself were becoming more real
  // as it moves along. Whether an issued permit keeps it now that the LGU is
  // live is the owner's open decision (design review, 4 Nov 2026). `cleared` still tracks
  // whether a genuine permit record exists (it gates the QR code below), but
  // the watermark text no longer varies with it.
  private readonly gate = computed(() => {
    const row = this.row();
    const watermarkText: WatermarkText = 'SAMPLE — NOT AN OFFICIAL PERMIT';
    if (!row) return { cleared: false, watermarkText };
    return { cleared: !!this.permit(), watermarkText };
  });

  protected readonly watermarkText = computed(() => this.gate().watermarkText);

  protected readonly verificationUrl = computed(() => {
    const p = this.permit();
    if (!p || !this.gate().cleared) return null;
    // NOT `window.location.origin`. Staff preview this on the admin portal,
    // which has no /verify route and whose router ends in a wildcard redirect
    // to login — so that origin sent a scanning citizen to a staff sign-in page.
    // Unconfigured means no QR at all rather than one pointing at a guess.
    const base = this.userPortalBaseUrl;
    if (base === '') return null;
    return `${base}/verify/${p.permitNumber}`;
  });

  /** The caption's address without the scheme ("citizen.example.gov.ph/verify/"); the number goes on its own line. */
  protected readonly verifyAddress = computed(() =>
    `${this.userPortalBaseUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '')}/verify/`);

  /**
   * Why there is no QR, in the reader's terms.
   *
   * The two reasons are different and were both reported as "not yet issued",
   * which is false when the permit IS issued and the portal simply has not been
   * told where the User Portal lives.
   */
  protected readonly qrUnavailableReason = computed(() => {
    const p = this.permit();
    if (!p || !this.gate().cleared) {
      return 'QR verification not yet available — this permit has not been issued.';
    }
    return 'QR verification unavailable — this portal has not been told the Citizen Portal address.';
  });

  protected readonly qr = computed<{ count: number; cells: QrCell[] } | null>(() => {
    const url = this.verificationUrl();
    if (!url) return null;
    const qr = qrcodegen(0, 'M');
    qr.addData(url);
    qr.make();
    const count = qr.getModuleCount();
    const cells: QrCell[] = [];
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.isDark(row, col)) cells.push({ x: col, y: row });
      }
    }
    return { count, cells };
  });
}
