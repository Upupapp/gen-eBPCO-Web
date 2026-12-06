import { FieldErrorLink } from '../utils/field-error.directive';
import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Icon } from '../icon/icon';
import { ApplicationStore } from '../../core/domain/application-store';
import { ApplicationRecord } from '../../core/domain/application.model';
import { Applicant } from '../../core/domain/applicant.model';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { lguAddressTail, lguBarangaysNow, lguSettingsNow } from '../../core/lgu/lgu-state';
import { expandFormat } from '../../core/lgu/number-format';
import { REAL_CATEGORY_OPTIONS } from '../../core/domain/business-categories';
import { ApplicationAction, FILEABLE_PERMIT_TYPES, PermitType } from '../../core/domain/permit.model';
import {
  BOTH_APPLICANT_KINDS, appliesToApplicant, documentsFor, requirementsFor,
} from '../../core/domain/requirements-catalog';
import { RequirementsConfigStore } from '../../core/domain/requirements-config-store';
import {
  OCCUPANCY_FIELD_LABEL, OCCUPANCY_GROUPS, OCCUPANCY_HINT, OCCUPANCY_OTHER_MAX, OccupancyGroup, asksOccupancy,
  isOccupancyMessage, occupancyForm, occupancyFromForm, occupancyLabel, occupancyProblem,
} from '../../core/domain/occupancy';
import { departmentById, departmentName } from '../../core/domain/department.model';
import {
  MOBILE_FORMAT_EXAMPLE,
  landlineFormatExample,
  validateEmail,
  validateLandlineNumber,
  validateMobileNumber,
} from '../utils/validators';
import { ToastService } from '../toast/toast.service';
import { FileOnBehalfInput, StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { TakenBusiness } from '../../core/api/problem';
import { StaffCitizensApi } from '../../core/api/staff-citizens.api';
import { IdentityApi } from '../../core/api/identity.api';
import { QueueLoader } from '../../core/domain/queue-loader';
import { toBase64 } from '../utils/to-base64';
import { CapitalizeNameDirective } from '../utils/capitalize-name.directive';
import { DeliveryAddressForm } from '../delivery/delivery-address-form';
import { PermitDeliveryApi } from '../../core/api/permit-delivery.api';
import {
  STAFF_DELIVERY_FEE_NOTE, DeliveryAddressDraft, ReceiveBy, addressDraftFrom, addressFromDraft, addressLine, addressProblem,
  emptyAddressDraft, localMobile,
} from '../../core/domain/delivery.model';
import { formatDate, manilaDay, manilaYear } from '../../core/format/date';
import { NAME_SUFFIXES } from '../../core/format/person-name';
import { formatLandline, formatMobile } from '../../core/format/phone';
import { addressLine as formatAddressLine } from '../../core/format/address';

const BUSINESS_CATEGORIES = REAL_CATEGORY_OPTIONS;
const APPLICANT_TYPES: NonNullable<Applicant['applicantType']>[] = [
  'Individual',
  'Authorized Representative',
  'Corporate Officer',
];
const APPLICATION_ACTIONS: ApplicationAction[] = ['New', 'Renewal', 'Amendment'];

interface DocumentDraft {
  requirementId: string;
  label: string;
  required: boolean;
  reviewingDepartmentId: string;
  fileName: string;
  /** The real, picked File — kept alongside `fileName` so `submit()` has real bytes to send to `POST /documents`, not just the name `onFileChosen` used to keep alone. `null` until a file is chosen. */
  file: File | null;
  documentType: string;
  issuingOffice: string;
  issueDate: string;
  expiryDate: string;
  /**
   * True for a document already attached server-side — from an earlier
   * Save as Draft in this same session, or from resuming a colleague's.
   * `file` stays null (no bytes survive a reload / a second officer's
   * browser), so this is the separate marker that keeps it counted as
   * satisfied rather than missing. Never sent anywhere; it only changes
   * what THIS screen shows.
   */
  alreadyAttached?: boolean;
  /** The server's own document id, once attached — carried for completeness, not read anywhere yet. */
  documentId?: string;
}

type Step = 'applicant' | 'business' | 'application' | 'documents' | 'review';
const STEPS: { key: Step; label: string }[] = [
  { key: 'applicant', label: 'Applicant information' },
  // Migration 067: the step opens with "Applying as", and only a Business
  // application goes on to the business's own details.
  { key: 'business', label: 'Applying as & business' },
  { key: 'application', label: 'Application information' },
  { key: 'documents', label: 'Document attachments' },
  { key: 'review', label: 'Review & confirm' },
];

const SIX_DIGITS = /^\d{6}$/;

/**
 * Who the application is for (server migration 067, owner request
 * 2026-10-21): a private individual's own property (only their own, owner
 * ruling 2026-10-28), with no business at all, or a registered business. Asked on every
 * application; not the same question as Applicant Type, which is the capacity
 * the person filing acts in (Individual / Authorized Representative /
 * Corporate Officer).
 */
type ApplyingAs = 'residential' | 'business';

/**
 * The site line every walk-in files as `location` — the business's address,
 * or the residential property's: "Purok 1, Barangay Poblacion" followed by
 * the configured LGU and its province (`lguAddressTail`; a Metro Manila city
 * prints no province).
 */
export function siteLine(street: string, barangay: string): string {
  const tail = lguAddressTail();
  return `${street.trim()}, Barangay ${barangay}${tail === '' ? '' : `, ${tail}`}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `siteLine` read back, for resuming a residential draft (which keeps its
 * property address nowhere else): `^(.*), Barangay (.+), <tail>$` with the
 * configured LGU's tail, escaped. Built per call, so it follows the settings.
 */
export function sitePattern(): RegExp {
  const tail = lguAddressTail();
  return new RegExp(`^(.*), Barangay (.+)${tail === '' ? '' : `, ${escapeRegExp(tail)}`}$`);
}

/** A site line split back into street and barangay; null when it was not written for this LGU. */
export function parseSiteLine(location: string): { readonly street: string; readonly barangay: string } | null {
  const site = sitePattern().exec(location);
  return site === null ? null : { street: site[1], barangay: site[2] };
}

/** A barangay name in the list's own spelling, or '' when it is not one of the LGU's barangays (LGU settings; a draft's text the select cannot show). */
function listedBarangay(name: string | null | undefined): string {
  const folded = (name ?? '').replace(/^(brgy\.?|barangay)\s+/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
  return lguBarangaysNow().find((barangay) => barangay.toLowerCase() === folded) ?? '';
}

/** "a Sign Permit", "an Interior Design Permit" — the same article the server's own refusal uses. */
function withArticle(permitType: string): string {
  return `${/^[aeiou]/i.test(permitType) ? 'an' : 'a'} ${permitType}`;
}

/**
 * Full walk-in/manually-submitted application intake — replaces the old
 * 4-field "New Application" modal. Organized into the sections the
 * consolidation spec asks for (Applicant / Business / Application /
 * Document Attachments / Review), backed by the same ApplicationStore
 * every other module reads, and driven by the centralized permit-type
 * and requirements catalogs so its document checklist is never a second,
 * independently-maintained list.
 *
 * Everything this form asks for is sent and kept: the applicant's name and
 * own address on their applicant record, the extra answers (applicant type,
 * landline, trade name, owner, scope, date received) in the application's
 * `form`, and each attachment's issuing office and dates with the document.
 * A field that is collected and then dropped is a field that lies to the
 * officer filling it in — that is what the earlier version did with the
 * address and the document dates.
 */
@Component({
  selector: 'app-application-intake',
  imports: [FormsModule, Icon, CapitalizeNameDirective, DeliveryAddressForm, FieldErrorLink, RouterLink],
  templateUrl: './application-intake.html',
  styleUrl: './application-intake.scss',
})
export class ApplicationIntake {
  private readonly store = inject(ApplicationStore);
  private readonly requirementsConfig = inject(RequirementsConfigStore);
  private readonly toast = inject(ToastService);
  private readonly applicationsApi = inject(StaffApplicationsApi);
  private readonly citizensApi = inject(StaffCitizensApi);
  private readonly identity = inject(IdentityApi);
  private readonly loader = inject(QueueLoader);
  private readonly deliveryApi = inject(PermitDeliveryApi);

  readonly cancelled = output<void>();
  readonly created = output<ApplicationRecord>();

  /** A staff-authored Draft to resume — its id, or null to start a fresh intake. Read once, on the first truthy value; see the constructor's own effect. */
  readonly resumeDraftId = input<string | null>(null);

  protected readonly steps = STEPS;
  protected readonly stepIndex = signal(0);
  protected readonly attempted = signal<ReadonlySet<Step>>(new Set());
  protected readonly submitError = signal('');

  // ---- Save as Draft -----------------------------------------------------
  // The real, server-assigned id once this application exists as a Draft —
  // set by the first Save as Draft click, or by resuming one. `edit()`
  // (PATCH) only ever touches the APPLICATION's own fields (permitType,
  // applicationAction, the renewal reference, location, form): there is no
  // staff route to update an applicant's or a business's own record from
  // here, so once `draftId` is set the Applicant/Business steps' fields are
  // display-only going forward — the template's own note beside the button
  // says so.
  protected readonly draftId = signal<string | null>(null);
  protected readonly draftReference = signal<string | null>(null);
  protected readonly savingDraft = signal(false);
  protected readonly draftSaveStatus = signal<'idle' | 'saved' | 'error'>('idle');
  /** Document ids already confirmed attached server-side — see attachDocument-in-saveAsDraft's own comment on why re-sending one would be wrong. */
  private readonly attachedToServer = new Set<string>();
  private resuming = false;

  protected canSaveAsDraft(): boolean {
    return this.currentStep() !== 'applicant' && this.currentStep() !== 'business';
  }

  constructor() {
    effect(() => {
      const id = this.resumeDraftId();
      if (id && !this.resuming) {
        this.resuming = true;
        void this.resumeDraft(id);
      }
    });
  }

  /**
   * Pulls a staff-authored Draft back from the server — the same
   * `GET /staff/applications/:id` the detail page reads, which already
   * carries everything this form needs back: the applicant's own
   * first/middle/last name (not just the joined display name — see
   * `StaffApplicationDetail.applicantFirstName`'s own doc comment), the
   * business, the application's own fields, and every document already
   * attached.
   */
  private async resumeDraft(applicationId: string): Promise<void> {
    const result = await this.applicationsApi.detail(applicationId);
    if (result.kind !== 'ok') {
      this.submitError.set('Could not load this draft. It may have been filed or removed since.');
      return;
    }
    const detail = result.detail;
    if (!detail.summary) {
      this.submitError.set('Could not load this draft. It may have been filed or removed since.');
      return;
    }
    const summary = detail.summary;
    this.draftId.set(applicationId);
    this.draftReference.set(summary.referenceNumber);

    this.applicant.firstName = detail.applicantFirstName ?? '';
    this.applicant.middleName = detail.applicantMiddleName ?? '';
    this.applicant.lastName = detail.applicantLastName ?? '';
    this.applicant.email = detail.applicantEmail;
    this.applicant.mobileNumber = detail.applicantMobile ?? '';
    this.applicant.addressLine = detail.applicantAddress.street ?? '';
    this.applicant.barangay = detail.applicantAddress.barangay ?? '';
    this.emailVerified.set(detail.applicantEmailVerifiedAt !== null);

    const form = detail.form ?? {};
    const str = (key: string): string => (typeof form[key] === 'string' ? form[key] as string : '');
    this.applicant.applicantType =
      (str('applicantType') || 'Individual') as Applicant['applicantType'];
    this.applicant.landlineNumber = str('landlineNumber');

    // What the draft was saved as, read the way the server reads it: the
    // form's own answer, else a business named means Business.
    const savedAs = str('applyingAs');
    this.applyingAs = savedAs === 'residential' || savedAs === 'business'
      ? savedAs : (detail.business ? 'business' : 'residential');

    if (detail.business) {
      this.business.registeredName = detail.business.name;
      this.business.category = detail.business.category;
      this.business.addressLine = detail.business.street;
      this.business.barangay = detail.business.barangay;
      this.business.registrationNumber = detail.business.registrationNumber;
      this.business.dateRegistered = detail.business.dateRegistered;
    }
    this.business.tradeName = str('tradeName');
    this.business.ownerOrRepresentative = str('ownerOrRepresentative');

    if (this.applyingAs === 'residential') {
      // The site's own fields when the server lists them (API change 11),
      // else the location text read back.
      const siteBarangay = listedBarangay(summary.siteBarangay);
      const site = parseSiteLine(summary.location ?? '');
      if (siteBarangay !== '') {
        this.property.addressLine = summary.siteStreet ?? site?.street ?? '';
        this.property.barangay = siteBarangay;
      } else if (site) {
        this.property.addressLine = site.street;
        this.property.barangay = listedBarangay(site.barangay) || site.barangay;
      }
      // A draft saved before the 2026-10-28 ruling may still carry
      // `form.propertyOwner`. It is not read back: the applicant files for
      // their own property, and the next save sends a form without it.
    }

    this.applicationInfo.permitType = summary.permitType as PermitType;
    this.applicationInfo.applicationAction = summary.applicationAction as ApplicationAction;
    this.applicationInfo.relatedPermitNumber = summary.renewsPermitNumber ?? '';
    this.applicationInfo.priorPermitClaim = summary.priorPermitClaim ?? '';
    this.applicationInfo.scopeDescription = str('scopeOfWork');
    this.applicationInfo.dateReceived = str('dateReceived') || this.applicationInfo.dateReceived;
    const savedOccupancy = occupancyFromForm(form);
    this.occupancy.group = savedOccupancy.group ?? '';
    this.occupancy.other = savedOccupancy.other;

    // Migration 070: a delivery asked for when the draft was saved.
    if (detail.delivery) {
      this.receiveBy = 'delivery';
      this.deliveryAddress = addressDraftFrom(detail.delivery);
      this.deliverySaved = true;
    }

    await this.onPermitTypeChange();
    const byCode = new Map(detail.documents.map((d) => [d.requirementCode, d]));
    this.documents.update((docs) => docs.map((d) => {
      const attached = d.requirementId ? byCode.get(d.requirementId) : undefined;
      if (!attached) return d;
      this.attachedToServer.add(attached.id);
      return {
        ...d, fileName: attached.fileName, alreadyAttached: true, documentId: attached.id,
        issuingOffice: attached.issuingOffice ?? d.issuingOffice,
        issueDate: attached.issuedOn ?? d.issueDate,
        expiryDate: attached.expiresOn ?? d.expiryDate,
      };
    }));
    this.draftSaveStatus.set('saved');
  }

  private readonly lgu = inject(LguSettings);
  /** The configured LGU's barangays (loaded on first read). */
  protected readonly barangays = this.lgu.barangays;
  /** The LGU and its province in hints; a neutral phrase before an LGU is set up. */
  protected readonly placeName = computed(() => this.lgu.addressTail() || 'the LGU this portal serves');
  /** Example permit numbers, in this LGU's own permit number format. */
  protected readonly permitNumberExample = computed(() =>
    expandFormat(this.lgu.numberFormats().permit, { prefix: 'BP', shortCode: this.lgu.shortCode(), year: new Date().getFullYear() - 1, seq: 123 }));
  protected readonly oldPermitNumberExample = computed(() =>
    expandFormat(this.lgu.numberFormats().permit, { prefix: 'BP', shortCode: this.lgu.shortCode(), year: 1998, seq: 42 }));
  protected readonly businessCategories = BUSINESS_CATEGORIES;
  protected readonly applicantTypes = APPLICANT_TYPES;
  protected readonly applicationActions = APPLICATION_ACTIONS;
  // The fixed, complete 16-value permit-type list — every entry, exact
  // wording and order, nothing filtered out. There is no domain/category
  // selection step before this one; the permit type IS the full choice.
  // Not the retired BFP types: the BFP issues those through BFP-FSIS (see RETIRED_PERMIT_TYPES).
  protected readonly permitTypeOptions = FILEABLE_PERMIT_TYPES;

  protected readonly mobileExample = MOBILE_FORMAT_EXAMPLE;
  protected readonly landlineExample = computed(() => landlineFormatExample());

  /** Belt-and-suspenders alongside hasSaneYear()'s own check below: a native `<input type="date">`'s year segment does not reliably stay capped at 4 digits while typing, so this bounds the picker itself rather than relying on it alone. The year is Manila's (ED-23), not the browser's. */
  protected readonly maxDocumentDate = `${manilaYear() + 50}-12-31`;

  /** The suffix select: None ('') or Jr., Sr., II, III, IV, V (API change 4). */
  protected readonly nameSuffixes = NAME_SUFFIXES;
  /** "0917 123 4567" on the Review step (EV-18). */
  protected readonly formatMobile = formatMobile;
  protected readonly formatLandline = formatLandline;
  protected readonly formatDate = formatDate;
  /** "Purok 1, Brgy. Aguila, San Jose, Batangas" (the LGU's own city and province): a screen address (EV-19); the stored location keeps "Barangay X". */
  protected reviewAddress(street: string, barangay: string): string {
    return formatAddressLine({ street, barangay, city: this.lgu.lguName(), province: this.lgu.printedProvince() ?? '' }, 'list');
  }

  private todayInput(): string {
    return manilaDay();
  }

  // Name split the same way the citizen sign-up collects it (first / middle /
  // last), because that is how the server keeps it — the single "full name"
  // box this used to have was split on the first space, so "Maria Clara
  // Dela Cruz" became first name "Maria", last name "Clara Dela Cruz".
  protected applicant = {
    firstName: '',
    middleName: '',
    lastName: '',
    /** '' is None; sent only when one is chosen, so an older strict server is not sent a field it does not know. */
    suffix: '',
    applicantType: 'Individual' as Applicant['applicantType'],
    email: '',
    mobileNumber: '',
    landlineNumber: '',
    addressLine: '',
    // No default: a barangay silently pre-selected is a barangay silently wrong.
    barangay: '',
  };

  /**
   * The first question of step 2, with no default: the officer asks it at the
   * counter every time, the way the citizen wizard asks it on every new
   * application. Business is the step as it always was; Residential asks for
   * the property instead and files no business at all.
   */
  protected applyingAs: ApplyingAs | '' = '';

  protected business = {
    registeredName: '',
    tradeName: '',
    category: BUSINESS_CATEGORIES[0],
    addressLine: '',
    barangay: '',
    ownerOrRepresentative: '',
    registrationNumber: '',
    dateRegistered: this.todayInput(),
  };

  /**
   * A residential application's property: where it is, filed as the
   * application's `location`. Owner ruling 2026-10-28: the applicant applies
   * only for their own property, so nothing is asked about its owner — the
   * server refuses a filing for someone else's.
   */
  protected property = {
    addressLine: '',
    // No default, for the same reason as the applicant's own barangay.
    barangay: '',
  };

  protected isResidential(): boolean {
    return this.applyingAs === 'residential';
  }

  // ---- How the applicant receives the permit (migration 070) ---------------
  // Optional, Pick up by default: the counter asks, and a delivery goes to the
  // address given — the applicant's own unless they say otherwise. Saved with
  // `PUT /staff/applications/:id/delivery` once the application exists.

  protected receiveBy: ReceiveBy = 'pickup';
  protected deliveryAddress: DeliveryAddressDraft = emptyAddressDraft();
  protected readonly deliveryFeeNote = STAFF_DELIVERY_FEE_NOTE;
  /** Whether the server holds a delivery for this application (a resumed or saved draft) — switching back to Pick up must clear it. */
  private deliverySaved = false;

  /** Delivery chosen with nothing typed yet: the applicant's own name, mobile and address, as entered on step 1. */
  protected onReceiveByChange(): void {
    if (this.receiveBy !== 'delivery') return;
    const untouched = Object.values(this.deliveryAddress).every((value) => value.trim() === '');
    if (!untouched) return;
    this.deliveryAddress = addressDraftFrom({
      recipientName: this.fullName(),
      recipientMobile: localMobile(this.applicant.mobileNumber),
      addressLine: this.applicant.addressLine,
      barangay: this.applicant.barangay,
      city: lguSettingsNow().lgu?.name ?? '',
      province: lguSettingsNow().lgu?.province?.name ?? '',
    });
  }

  protected deliveryAddressLine(): string {
    return addressLine(addressFromDraft(this.deliveryAddress));
  }

  /**
   * Sends the choice once the application exists. Pick up needs nothing sent
   * unless an earlier save asked for delivery. Null when saved (or nothing to
   * save), else why not.
   */
  private async syncDelivery(applicationId: string): Promise<string | null> {
    if (this.receiveBy === 'pickup' && !this.deliverySaved) return null;
    const result = await this.deliveryApi.choose(
      applicationId,
      this.receiveBy === 'delivery'
        ? { receiveBy: 'delivery', address: addressFromDraft(this.deliveryAddress) }
        : { receiveBy: 'pickup' },
    );
    if (result.kind === 'done') {
      this.deliverySaved = result.receiveBy === 'delivery';
      return null;
    }
    return result.kind === 'unavailable' ? 'this deployment cannot record it yet.' : result.message;
  }

  // ---- Who may apply (server migration 068) --------------------------------
  // Every permit type is open to both unless the LGU restricted it by
  // ordinance; the server refuses the other kind at filing. The answer comes
  // with the checklist read (`RequirementsConfigStore`), so it is known once a
  // permit type is chosen — and is both from an older server, which refuses
  // nobody.

  /** Who may apply for the chosen permit type; both before one is chosen. */
  protected openKinds(): readonly ApplyingAs[] {
    const type = this.applicationInfo.permitType;
    return type ? this.requirementsConfig.applicantKindsFor(type) : BOTH_APPLICANT_KINDS;
  }

  /** Why `kind` cannot be chosen for the chosen permit type, in the contract's own words, or null. */
  protected kindClosedReason(kind: ApplyingAs | ''): string | null {
    const type = this.applicationInfo.permitType;
    if (!kind || !type || this.openKinds().includes(kind)) return null;
    return `Not open for ${withArticle(type)}: the Municipality accepts it only `
      + `${kind === 'residential' ? 'for businesses' : 'from private individuals'}.`;
  }

  /** `kindClosedReason` for what the officer chose, or null. */
  protected chosenKindClosed(): string | null {
    return this.kindClosedReason(this.applyingAs);
  }

  /** What the officer can do about `chosenKindClosed` — a saved draft's Applying As cannot change here. */
  protected kindClosedHint(): string {
    if (this.draftId() !== null) return 'Choose another permit type.';
    const other = this.applyingAs === 'residential' ? 'Business' : 'Private individual';
    return `Go back to Applying As & Business and choose ${other}, or choose another permit type.`;
  }

  /** Only one kind open and nothing chosen yet (and no draft fixing it): choose it for the officer. */
  private preselectOnlyOpenKind(): void {
    const open = this.openKinds();
    if (open.length === 1 && !this.applyingAs && this.draftId() === null) this.applyingAs = open[0];
  }

  /** The checklist differs by who applies (the business signatory's authority, for a business). */
  protected onApplyingAsChange(): void {
    const type = this.applicationInfo.permitType;
    if (type) this.applyDocumentsFor(type, this.applicationInfo.applicationAction);
  }

  /** The property is often where the applicant lives; one click instead of typing it twice. */
  protected useApplicantAddress(): void {
    this.property.addressLine = this.applicant.addressLine;
    this.property.barangay = this.applicant.barangay;
  }

  protected applicationInfo = {
    permitType: '' as PermitType | '',
    applicationAction: 'New' as ApplicationAction,
    /** The permit being renewed or amended, verified against a real eBPCO-issued permit — the server refuses a Renewal that names neither this nor `priorPermitClaim`. */
    relatedPermitNumber: '',
    /**
     * The unverified alternative, for a permit that predates eBPCO — the
     * common case at the counter, not a fraud signal (053). Mutually
     * exclusive with `relatedPermitNumber` (the server refuses both set);
     * `onRelatedPermitNumberChange`/`onPriorPermitClaimChange` below keep
     * that true as the officer types, rather than a toggle they have to
     * click to switch between the two.
     */
    priorPermitClaim: '',
    scopeDescription: '',
    dateReceived: this.todayInput(),
  };

  // ---- Use or character of occupancy (server migration 071) ---------------
  // The National Building Code's Groups A to J, or "Others (specify)" with
  // the use. Asked of a Building Permit or a Certificate of Occupancy only,
  // required to file one (the server refuses the filing without it), and
  // kept on the form as `occupancyGroup` / `occupancyOther`.

  protected occupancy = { group: '' as OccupancyGroup | '', other: '' };
  protected readonly occupancyOptions = OCCUPANCY_GROUPS;
  protected readonly occupancyFieldLabel = OCCUPANCY_FIELD_LABEL;
  protected readonly occupancyHint = OCCUPANCY_HINT;
  protected readonly occupancyOtherMax = OCCUPANCY_OTHER_MAX;
  /** The server's own refusal of the answer (422), shown under the field until the officer changes it. */
  protected readonly occupancyServerError = signal<string | null>(null);

  /** True when the chosen permit type asks for it. */
  protected asksOccupancy(): boolean {
    return asksOccupancy(this.applicationInfo.permitType);
  }

  /** Why the answer cannot be filed, in the server's words; null when it can (or the type does not ask). */
  protected occupancyError(): string | null {
    if (!this.asksOccupancy()) return null;
    return occupancyProblem(this.occupancy.group || null, this.occupancy.other);
  }

  /** The review line: the group's label, or "Others — <use>"; null when not asked or not chosen. */
  protected occupancyReviewLabel(): string | null {
    if (!this.asksOccupancy() || !this.occupancy.group) return null;
    return occupancyLabel(this.occupancy.group, this.occupancy.other);
  }

  protected onOccupancyChange(): void {
    this.occupancyServerError.set(null);
  }

  /**
   * A refusal about the use of occupancy (the server's three messages) goes
   * back to the field it is about, on the Application information step, as
   * well as the usual banner and toast.
   */
  /**
   * The new business's registration number is already on record (409, API
   * 28): the server's sentence and a link to that business, under the
   * number box on the Business step, until the officer changes the number.
   */
  protected readonly registrationTaken = signal<(TakenBusiness & { readonly message: string }) | null>(null);

  private routeRegistrationTaken(taken: TakenBusiness | null | undefined, message: string): void {
    if (!taken) return;
    this.registrationTaken.set({ ...taken, message });
    const step = this.steps.findIndex((s) => s.key === 'business');
    if (step < 0) return;
    this.attempted.update((set) => new Set(set).add('business'));
    this.stepIndex.set(step);
  }

  private routeOccupancyRefusal(message: string): void {
    if (!isOccupancyMessage(message)) return;
    this.occupancyServerError.set(message);
    const step = this.steps.findIndex((s) => s.key === 'application');
    this.attempted.update((set) => new Set(set).add('application'));
    this.stepIndex.set(step);
  }

  // `applicant`/`business`/`applicationInfo` above are plain mutable
  // objects (not signals) — the simplest binding target for ngModel
  // across this many fields. Angular's `computed()` only invalidates its
  // cache when a SIGNAL it read changes; a computed that reads nothing
  // but plain object properties has no producers, so it would compute
  // once and then cache that result forever, never reflecting further
  // edits. Every value below that's derived purely from those plain
  // objects is therefore a plain method, not `computed()` — Angular's
  // default (non-OnPush) change detection re-evaluates plain method calls
  // in the template on every cycle, which is what keeps these correct as
  // the user types/selects. Only `currentStep`/`showStepErrors` below
  // are true `computed()`s, because they only ever read the real
  // `stepIndex`/`attempted` signals.

  protected responsibleDepartment() {
    if (!this.applicationInfo.permitType) return null;
    const req = requirementsFor(this.applicationInfo.permitType);
    return departmentById(req.responsibleDepartmentId) ?? null;
  }

  /** Every part as typed, middle name in full and the suffix last ("Juan Santos Dela Cruz Jr."), so the officer checks what will be saved. */
  protected fullName(): string {
    return [this.applicant.firstName, this.applicant.middleName, this.applicant.lastName, this.applicant.suffix]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ');
  }

  // ---- Email verification (Step 1, before an account exists) --------------
  // The same real 6-digit code the citizen portal's own sign-up sends and
  // checks (`/auth/register/email/request` + `/confirm`); the server spends
  // the confirmed proof when this filing creates the applicant's account, so
  // the account starts Verified instead of Unverified-forever.

  protected readonly emailVerified = signal(false);
  protected readonly codeSent = signal(false);
  protected readonly sendingCode = signal(false);
  protected readonly confirmingCode = signal(false);
  protected readonly codeError = signal<string | null>(null);
  /** A non-error status line under the code field — "code sent", not a failure. */
  protected readonly codeNotice = signal<string | null>(null);
  /**
   * Set only when the LGU could not send a code at all (no mail provider, or
   * a real one that just failed). It is what lets Next work without a
   * confirmed code, and it says so on screen — the account is then filed
   * Unverified, and the applicant can verify from their own Profile later.
   */
  protected readonly verificationUnavailable = signal<string | null>(null);
  protected verificationCode = '';

  // ---- Email availability (Step 1) -----------------------------------------
  // Independent of emailVerified()/verificationUnavailable() above: those
  // prove the officer's TYPED email reaches a real inbox, never whether an
  // account already exists at it. The server's own account-creation step
  // refuses a duplicate email, but that refusal used to only ever surface
  // at Review & Confirm (the LAST step), sending the officer all the way
  // back to Step 1 to fix it (found live 2026-09-20). Checked here instead,
  // against the same real citizen directory the Citizens module lists from
  // (StaffCitizensApi), the moment the officer leaves the field.
  protected readonly checkingEmailAvailability = signal(false);
  protected readonly emailTaken = signal(false);

  protected async checkEmailAvailability(): Promise<void> {
    const email = this.emailValidation();
    if (!email.valid) return;
    this.checkingEmailAvailability.set(true);
    try {
      const result = await this.citizensApi.list({ search: email.normalized, pageSize: 5 });
      this.emailTaken.set(
        result.kind === 'ok'
          && result.rows.some((row) => row.email.toLowerCase() === email.normalized.toLowerCase()),
      );
    } finally {
      this.checkingEmailAvailability.set(false);
    }
  }

  /** Editing the address after a code was sent or confirmed voids that state — the code belonged to the PREVIOUS address. */
  protected onEmailInput(value: string): void {
    this.applicant.email = value;
    this.emailTaken.set(false);
    if (this.emailVerified() || this.codeSent() || this.verificationUnavailable()) {
      this.resetVerification();
    }
  }

  protected changeEmail(): void {
    this.resetVerification();
  }

  private resetVerification(): void {
    this.emailVerified.set(false);
    this.codeSent.set(false);
    this.verificationCode = '';
    this.codeError.set(null);
    this.codeNotice.set(null);
    this.verificationUnavailable.set(null);
  }

  protected async sendVerificationCode(): Promise<void> {
    const email = this.emailValidation();
    if (!email.valid) {
      this.attempted.update((set) => new Set(set).add('applicant'));
      return;
    }
    // The template already hides this button once emailTaken() is true;
    // guarded here too since a code sent (and confirmable) for an address
    // this screen has already refused to file under is misleading on its
    // own, whatever hid or didn't hide the button that triggered it.
    if (this.emailTaken()) return;
    this.codeError.set(null);
    this.codeNotice.set(null);
    this.sendingCode.set(true);
    try {
      const result = await this.identity.requestRegistrationEmailCode(email.normalized);
      switch (result.kind) {
        case 'sent':
          this.codeSent.set(true);
          this.verificationUnavailable.set(null);
          this.codeNotice.set(`A 6-digit code was sent to ${email.normalized}. Ask the applicant to read it back; it expires in a few minutes.`);
          break;
        case 'too-soon':
          // A live code from moments ago is still good — keep that entry open
          // rather than treating this as a failure.
          this.codeSent.set(true);
          this.codeNotice.set(result.message);
          break;
        case 'unavailable':
          this.codeSent.set(false);
          this.verificationUnavailable.set(
            'This deployment cannot send verification codes yet. You can continue; the account will be filed '
              + 'Unverified and the applicant can verify this email from their own Profile later.',
          );
          break;
        default:
          // 'not-sent' (no provider configured) or 'failed' (a real one that
          // just failed) — the officer must not be unable to file a walk-in
          // because of an LGU infrastructure problem.
          this.codeSent.set(false);
          this.verificationUnavailable.set(
            `${result.message} You can continue; the account will be filed Unverified and the applicant `
              + 'can verify this email from their own Profile later.',
          );
      }
    } catch {
      this.verificationUnavailable.set(
        'Could not reach the Municipality’s system to send a code. You can continue; the account will be '
          + 'filed Unverified and the applicant can verify this email from their own Profile later.',
      );
    } finally {
      this.sendingCode.set(false);
    }
  }

  protected async confirmVerificationCode(): Promise<void> {
    if (!SIX_DIGITS.test(this.verificationCode)) {
      this.codeError.set('Enter the 6-digit code exactly as sent.');
      return;
    }
    this.codeError.set(null);
    this.codeNotice.set(null);
    this.confirmingCode.set(true);
    try {
      const result = await this.identity.confirmRegistrationEmailCode(
        this.emailValidation().normalized, this.verificationCode,
      );
      if (result.kind === 'confirmed') {
        this.emailVerified.set(true);
        this.codeSent.set(false);
        this.verificationCode = '';
      } else if (result.kind === 'unavailable') {
        this.codeError.set('This deployment cannot check verification codes yet.');
      } else {
        this.codeError.set(result.message);
      }
    } catch {
      this.codeError.set('Could not reach the Municipality’s system to check the code. Try again.');
    } finally {
      this.confirmingCode.set(false);
    }
  }

  // ---- Document checklist ----------------------------------------------

  /**
   * Re-run whenever the permit type OR the application action changes
   * (`onApplicationActionChange` below just delegates here) — since backend
   * migration 047, Building Permit's checklist varies by action, so a
   * change to either input can change what step 4 should show.
   */
  protected async onPermitTypeChange(): Promise<void> {
    const type = this.applicationInfo.permitType;
    if (!type) {
      this.documents.set([]);
      return;
    }
    const action = this.applicationInfo.applicationAction;
    // Renders immediately from whatever the store already holds (the static
    // catalog seed, or an earlier session's live fetch), then refreshes once
    // the live checklist for this type/action has actually loaded — Permit
    // Release > Permit Types is the one place it can be edited server-side.
    this.preselectOnlyOpenKind();
    this.applyDocumentsFor(type, action);
    await this.requirementsConfig.ensureLoaded(type, action);
    if (this.applicationInfo.permitType === type && this.applicationInfo.applicationAction === action) {
      // The same read says who may apply (migration 068).
      this.preselectOnlyOpenKind();
      this.applyDocumentsFor(type, action);
    }
  }

  protected onApplicationActionChange(): void {
    if (this.applicationInfo.applicationAction === 'New') {
      this.applicationInfo.relatedPermitNumber = '';
      this.applicationInfo.priorPermitClaim = '';
    }
    void this.onPermitTypeChange();
  }

  /** Typing a verified permit number and an unverified claim at once is what the server refuses — this is what keeps that from happening as the officer types, instead of a toggle they'd have to click. */
  protected onRelatedPermitNumberChange(value: string): void {
    this.applicationInfo.relatedPermitNumber = value;
    if (value.trim()) this.applicationInfo.priorPermitClaim = '';
  }

  /** The other half of `onRelatedPermitNumberChange`'s own mutual-exclusion. */
  protected onPriorPermitClaimChange(value: string): void {
    this.applicationInfo.priorPermitClaim = value;
    if (value.trim()) this.applicationInfo.relatedPermitNumber = '';
  }

  protected needsRelatedPermit(): boolean {
    return this.applicationInfo.applicationAction !== 'New';
  }

  /** The claim path's own upload target, once the checklist for this type/action actually carries it (see `applyDocumentsFor`). */
  protected priorPermitProofDocument(): DocumentDraft | undefined {
    return this.documents().find((d) => d.requirementId === 'prior-permit-proof');
  }

  /**
   * `DocumentDraft.required` is the catalog's own answer — a pure function
   * of permit type and action, blind to whether THIS applicant has a
   * matched permit to select instead. `prior-permit-proof` is deliberately
   * `required: false` there (053) for exactly that reason; this is where
   * its real requiredness, specific to the claim path, is enforced.
   */
  protected isRequired(d: DocumentDraft): boolean {
    return d.required || (d.requirementId === 'prior-permit-proof' && !!this.applicationInfo.priorPermitClaim.trim());
  }

  private applyDocumentsFor(type: PermitType, action: ApplicationAction): void {
    const live = this.requirementsConfig.documentsFor(type, action);
    // A successful live fetch that came back empty means nobody has
    // published a checklist for this type/action yet (see
    // RequirementsConfigStore's own doc comment) — correct and honest on
    // the editor that manages that checklist, but a brand-new application's
    // intake step has no such context to offer; showing a step that is
    // silently, unexplainedly blank between the tab strip and the
    // Back/Next buttons reads as broken, not as "nothing required".
    // Falling back to the office's static reference catalog here — the
    // same one the per-application Documents tab already reads directly —
    // keeps the step usable and honestly labelled instead.
    const usingFallback = live.length === 0;
    // The staff read carries every row, each with the kind of applicant it is
    // asked of (migration 068); this application sees the rows for everyone
    // plus those for what it is filed as — what the server snapshots at
    // filing. With no answer yet, the rows for everyone only.
    const docs = (usingFallback ? documentsFor(type, action) : live)
      .filter((d) => appliesToApplicant(d, this.applyingAs));
    this.documentsFallbackActive.set(usingFallback);
    // Keep what the officer already filled in for a requirement that is still
    // on the list — switching Transaction Type and back must not wipe the
    // files they attached.
    const previous = new Map(this.documents().map((d) => [d.requirementId, d]));
    this.documents.set(
      docs.map((d): DocumentDraft => previous.get(d.id) ?? {
        requirementId: d.id,
        label: d.label,
        required: d.required,
        reviewingDepartmentId: d.reviewingDepartmentId,
        fileName: '',
        file: null,
        documentType: d.label,
        issuingOffice: '',
        issueDate: '',
        expiryDate: '',
      }),
    );
  }

  protected readonly documents = signal<DocumentDraft[]>([]);
  /** True while Step 4 is showing the static reference catalog because no live checklist has been published for the selected type yet — drives the honest notice in the template. */
  protected readonly documentsFallbackActive = signal(false);

  protected departmentLabel(id: string): string {
    return departmentName(id);
  }

  /** Replaces the draft immutably (rather than mutating `doc.fileName` in place) so the `documents` signal's own version actually changes — anything computed FROM `documents()` (e.g. `allStepsValid`) needs a real signal write to know a file was attached. */
  private updateDocument(requirementId: string, patch: Partial<DocumentDraft>): void {
    this.documents.update((docs) =>
      docs.map((d) => (d.requirementId === requirementId ? { ...d, ...patch } : d)),
    );
  }

  protected onFileChosen(doc: DocumentDraft, event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) this.updateDocument(doc.requirementId, { fileName: file.name, file });
  }

  protected clearFile(doc: DocumentDraft, input?: HTMLInputElement): void {
    // For an already-attached document (resumed, or attached earlier this
    // session) this only clears the LOCAL marker — there is no staff route
    // to detach a document from an application, so the row stays attached
    // server-side. Harmless in practice (an unused attachment, same as an
    // uploaded-but-never-attached one elsewhere in this system), but worth
    // knowing before treating this as a real removal.
    this.updateDocument(doc.requirementId, { fileName: '', file: null, alreadyAttached: false });
    // The native control still shows the old name otherwise, and choosing the
    // same file again would not fire `change`.
    if (input) input.value = '';
  }

  protected onDocFieldChange(
    doc: DocumentDraft,
    field: 'documentType' | 'issuingOffice' | 'issueDate' | 'expiryDate',
    value: string,
  ): void {
    this.updateDocument(doc.requirementId, { [field]: value });
  }

  private static readonly MIN_DOCUMENT_YEAR = 1900;
  // Manila's year (ED-23); read when the class loads, like before — a tab
  // open across New Year is still 49 years inside the cap.
  private static readonly MAX_DOCUMENT_YEAR = manilaYear() + 50;

  /**
   * A native `<input type="date">`'s year segment does not reliably cap at
   * 4 digits while typing — confirmed live 2026-09-20: "01/02/29252" and
   * "01/03/29252" both went straight through as Issue/Expiry Date, since
   * `documentIssue()` below only ever checked presence and ordering, never
   * whether the date was one a real document could actually carry.
   * Splitting on '-' (not a fixed character offset) is what actually
   * catches a 5-digit year — `iso.slice(0, 4)` would have silently read
   * "2925" off "29252-01-02" and called it fine.
   */
  private hasSaneYear(iso: string): boolean {
    const [yearPart] = iso.split('-');
    if (!yearPart || yearPart.length !== 4) return false;
    const year = Number(yearPart);
    return Number.isInteger(year)
      && year >= ApplicationIntake.MIN_DOCUMENT_YEAR
      && year <= ApplicationIntake.MAX_DOCUMENT_YEAR;
  }

  /**
   * What is wrong with one attached document's own details, or `null`. The
   * dates are required once a file is attached — an officer used to be able
   * to leave both blank and the form went straight through — and the expiry
   * cannot precede the issue (the server refuses that too, as a 400).
   */
  protected documentIssue(doc: DocumentDraft): string | null {
    if (!doc.file) return null;
    if (!doc.issueDate && !doc.expiryDate) return 'Issue Date and Expiry Date are required.';
    if (!doc.issueDate) return 'Issue Date is required.';
    if (!doc.expiryDate) return 'Expiry Date is required.';
    if (!this.hasSaneYear(doc.issueDate)) return 'Issue Date has an invalid year.';
    if (!this.hasSaneYear(doc.expiryDate)) return 'Expiry Date has an invalid year.';
    if (doc.expiryDate < doc.issueDate) return 'Expiry Date cannot be earlier than the Issue Date.';
    return null;
  }

  // ---- Validation ---------------------------------------------------------
  // Plain methods, not `computed()` — see the note above `permitTypeOptions`.

  protected emailValidation() {
    return validateEmail(this.applicant.email);
  }

  protected mobileValidation() {
    return validateMobileNumber(this.applicant.mobileNumber);
  }

  /**
   * Digits only, capped at 12 — the field used to accept anything typed
   * (letters, unlimited length), leaving `mobileValidation()`'s error the
   * only thing catching it, and only once the encoder tried to move on
   * (found live 2026-09-20). Twelve, not eleven (API change 8, standards
   * round 6 Dec 2026): a pasted "+63 917 123 4567" keeps all of 639171234567
   * instead of losing its last digit, and `validateMobileNumber` turns it
   * into the stored 09171234567.
   *
   * `.value` is set directly, not left to `[ngModel]`'s own re-render —
   * same reasoning as the citizen portal's own `onMobileNumberInput`
   * (register.page.ts): a rejected keystroke that sanitizes back to the
   * SAME string the model already held ('' -> '' typing a letter into an
   * empty field) produces no bound-expression change for Angular to act
   * on, so the field would keep showing what was typed, letters included.
   */
  protected onMobileNumberInput(value: string, input: HTMLInputElement): void {
    this.applicant.mobileNumber = value.replace(/\D/g, '').slice(0, 12);
    input.value = this.applicant.mobileNumber;
  }

  protected landlineValidation() {
    return validateLandlineNumber(this.applicant.landlineNumber, false);
  }

  protected emailNeedsVerification(): boolean {
    return this.emailValidation().valid && !this.emailVerified() && !this.verificationUnavailable();
  }

  private stepErrors(step: Step): string[] {
    const errors: string[] = [];
    if (step === 'applicant') {
      if (!this.applicant.firstName.trim()) errors.push('First name is required.');
      if (!this.applicant.lastName.trim()) errors.push('Last name is required.');
      if (!this.emailValidation().valid) errors.push(this.emailValidation().error!);
      else if (this.emailTaken()) {
        errors.push('This email already belongs to an existing citizen account.');
      } else if (this.emailNeedsVerification()) {
        errors.push('Verify the applicant’s email address with the 6-digit code before continuing.');
      }
      if (!this.mobileValidation().valid) errors.push(this.mobileValidation().error!);
      if (!this.landlineValidation().valid) errors.push(this.landlineValidation().error!);
      if (!this.applicant.barangay) errors.push('Barangay is required.');
      if (!this.applicant.addressLine.trim()) errors.push('Address is required.');
    } else if (step === 'business') {
      const closed = this.chosenKindClosed();
      if (!this.applyingAs) {
        errors.push('Choose what the applicant is applying as: Private individual, or Business.');
      } else if (closed !== null) {
        // Migration 068: the server refuses this kind for the chosen permit type.
        errors.push(closed);
      } else if (this.applyingAs === 'residential') {
        // No business at all: the server refuses a residential filing that names one.
        if (!this.property.addressLine.trim()) errors.push('Property / project address is required.');
        if (!this.property.barangay) errors.push('Property barangay is required.');
      } else {
        if (!this.business.registeredName.trim())
          errors.push('Registered business name is required.');
        if (!this.business.addressLine.trim()) errors.push('Business address is required.');
        if (!this.business.barangay) errors.push('Business barangay is required.');
        if (!this.business.ownerOrRepresentative.trim())
          errors.push('Owner or authorized representative is required.');
        if (!this.business.registrationNumber.trim())
          errors.push('Registration / reference number is required.');
        if (!this.business.dateRegistered) errors.push('Date registered is required.');
      }
    } else if (step === 'application') {
      if (!this.applicationInfo.permitType) errors.push('Permit type is required.');
      const closed = this.chosenKindClosed();
      if (closed !== null) errors.push(`${closed} ${this.kindClosedHint()}`);
      const occupancy = this.occupancyError();
      if (occupancy !== null) errors.push(occupancy);
      if (this.needsRelatedPermit()) {
        const hasNumber = !!this.applicationInfo.relatedPermitNumber.trim();
        const hasClaim = !!this.applicationInfo.priorPermitClaim.trim();
        if (!hasNumber && !hasClaim) {
          errors.push(`The permit number being ${this.applicationInfo.applicationAction === 'Renewal' ? 'renewed' : 'amended'} is required.`);
        }
        if (hasClaim) {
          const proof = this.priorPermitProofDocument();
          if (proof && !proof.file && !proof.alreadyAttached) {
            errors.push('Please attach a photo or scan of the permit being claimed.');
          }
        }
      }
      if (!this.applicationInfo.scopeDescription.trim())
        errors.push('Description or scope of work is required.');
      if (!this.applicationInfo.dateReceived) errors.push('Date received is required.');
      if (this.receiveBy === 'delivery') {
        const problem = addressProblem(addressFromDraft(this.deliveryAddress));
        if (problem !== null) errors.push(`Delivery address: ${problem}`);
      }
    } else if (step === 'documents') {
      const missing = this.documents().filter((d) => this.isRequired(d) && !d.file && !d.alreadyAttached);
      if (missing.length > 0) {
        errors.push(
          `${missing.length} required document${missing.length === 1 ? '' : 's'} still need${missing.length === 1 ? 's' : ''} a file: ${missing.map((d) => d.label).join(', ')}.`,
        );
      }
      const incomplete = this.documents().filter((d) => this.documentIssue(d) !== null);
      if (incomplete.length > 0) {
        errors.push(
          `Fill in the Issue Date and Expiry Date for: ${incomplete.map((d) => d.label).join(', ')}.`,
        );
      }
    }
    return errors;
  }

  // `currentStep`/`showStepErrors` stay real `computed()`s — both read
  // only real signals (`stepIndex`/`attempted`), so Angular's cache
  // invalidation genuinely applies to them.
  protected readonly currentStep = computed(() => this.steps[this.stepIndex()].key);
  protected readonly showStepErrors = computed(() => this.attempted().has(this.currentStep()));

  // Plain method — `stepErrors()` reads plain applicant/business/
  // applicationInfo fields for most steps, which a `computed()` can't
  // see change (see the note above `permitTypeOptions`).
  protected currentStepErrors(): string[] {
    return this.stepErrors(this.currentStep());
  }

  protected fieldTouched(step: Step): boolean {
    return this.attempted().has(step);
  }

  protected canGoNext(): boolean {
    return this.currentStepErrors().length === 0;
  }

  protected next(): void {
    const step = this.currentStep();
    // Marking the step attempted BEFORE the validity check is what actually
    // reveals each field's inline error — previously this ran unconditionally
    // followed by an unconditional advance, so `canGoNext()` existed and was
    // computed correctly but nothing ever consulted it: clicking Next with
    // every required field blank (name, email, mobile, address) silently
    // advanced to the next step with no error shown anywhere.
    this.attempted.update((set) => new Set(set).add(step));
    if (!this.canGoNext()) return;
    if (this.stepIndex() < this.steps.length - 1) this.stepIndex.update((i) => i + 1);
  }

  protected back(): void {
    if (this.stepIndex() > 0) this.stepIndex.update((i) => i - 1);
  }

  protected goToStep(index: number): void {
    // Only allow jumping to a step that's already been reached, or one
    // step ahead once the current step is valid — keeps the form from
    // being skippable straight to Review with earlier sections blank.
    if (index <= this.stepIndex()) {
      this.stepIndex.set(index);
      return;
    }
    if (index === this.stepIndex() + 1) this.next();
  }

  protected cancel(): void {
    this.cancelled.emit();
  }

  protected allStepsValid(): boolean {
    return this.steps.every((s) => s.key === 'review' || this.stepErrors(s.key).length === 0);
  }

  /** The attachments that will actually be SENT on this save — never includes an already-attached one, which needs nothing further sent for it. */
  protected attachedDocuments(): DocumentDraft[] {
    return this.documents().filter((d) => d.file !== null);
  }

  /**
   * For display only (the Review step's own count) — a fresh pick and an
   * already-attached document both count as satisfied. The main count is the
   * REQUIRED documents only: counting If-applicable ones read as "10 of 22",
   * as if twelve were missing (recording, 4 Nov 2026).
   */
  protected documentCounts(): { requiredAttached: number; required: number; ifApplicableAttached: number } {
    const satisfied = (d: DocumentDraft) => d.file !== null || d.alreadyAttached;
    const required = this.documents().filter((d) => this.isRequired(d));
    const ifApplicable = this.documents().filter((d) => !this.isRequired(d));
    return {
      requiredAttached: required.filter(satisfied).length,
      required: required.length,
      ifApplicableAttached: ifApplicable.filter(satisfied).length,
    };
  }

  // ---- Submission -----------------------------------------------------

  // Guards against a double-click / double-Enter firing `submit()` twice
  // before the first call's own request lands — a fresh idempotency key is
  // generated per attempt (see `StaffApplicationsApi.fileOnBehalf`), so a
  // second concurrent call would otherwise file the same application twice.
  protected readonly submitting = signal(false);

  /**
   * What `fileOnBehalf` needs, built once so `submit()`'s direct-filing path
   * and `saveAsDraft()`'s first save can never drift apart. `saveAsDraft`
   * is the one field that differs between the two callers.
   */
  private buildOnBehalfInput(saveAsDraft: boolean): FileOnBehalfInput {
    return {
      applicant: {
        firstName: this.applicant.firstName.trim(),
        middleName: this.applicant.middleName.trim() || undefined,
        lastName: this.applicant.lastName.trim(),
        // API change 4: only when chosen (None sends nothing).
        ...(this.applicant.suffix ? { suffix: this.applicant.suffix } : {}),
        email: this.emailValidation().normalized,
        mobileNumber: this.mobileValidation().normalized || undefined,
        street: this.applicant.addressLine.trim(),
        barangay: this.applicant.barangay,
      },
      // A residential application sends no business at all — neither a new
      // one nor a `businessId` (migration 067: the server refuses one that does).
      ...(this.isResidential() ? {} : {
        business: {
          name: this.business.registeredName.trim(),
          category: this.business.category,
          street: this.business.addressLine.trim(),
          barangay: this.business.barangay,
          city: this.lgu.lguName(),
          province: this.lgu.provinceName(),
          registrationNumber: this.business.registrationNumber.trim(),
          dateRegistered: this.business.dateRegistered,
        },
      }),
      permitType: this.applicationInfo.permitType,
      applicationAction: this.applicationInfo.applicationAction,
      renewsPermitNumber: this.needsRelatedPermit() && this.applicationInfo.relatedPermitNumber.trim()
        ? this.applicationInfo.relatedPermitNumber.trim() : null,
      priorPermitClaim: this.needsRelatedPermit() && this.applicationInfo.priorPermitClaim.trim()
        ? this.applicationInfo.priorPermitClaim.trim() : null,
      location: this.siteLocation(),
      ...this.siteParts(),
      form: this.buildForm(),
      saveAsDraft,
    };
  }

  /** Where the work is: the residential property, or the business's address as before. */
  private siteLocation(): string {
    return this.isResidential()
      ? siteLine(this.property.addressLine, this.property.barangay)
      : siteLine(this.business.addressLine, this.business.barangay);
  }

  /**
   * The same site as its two parts (API change 11, ED-12): the barangay from
   * the LGU barangay select and the street / purok box. Sent beside `location`
   * so the server keeps the barangay in its own column and the Businesses
   * board's filter reads it instead of guessing from the text. Nothing is
   * sent for a part not yet chosen (a half-filled draft).
   */
  private siteParts(): { siteBarangay?: string; siteStreet?: string } {
    const site = this.isResidential() ? this.property : this.business;
    const street = site.addressLine.trim();
    return {
      ...(site.barangay ? { siteBarangay: site.barangay } : {}),
      ...(street ? { siteStreet: street } : {}),
    };
  }

  // The answers that have no column of their own, kept on the application's
  // `form` the same way the citizen wizard keeps its scope of work — so the
  // detail page reads them back from the record. A residential application
  // has no business trade name or owner/representative, and no
  // `propertyOwner` either: the applicant files for their own property
  // (owner ruling 2026-10-28).
  private buildForm(): Record<string, unknown> {
    const residential = this.isResidential();
    return {
      scopeOfWork: this.applicationInfo.scopeDescription.trim(),
      applicantType: this.applicant.applicantType,
      landlineNumber: this.landlineValidation().normalized || null,
      ...(this.applyingAs ? { applyingAs: this.applyingAs } : {}),
      tradeName: residential ? null : this.business.tradeName.trim() || null,
      ownerOrRepresentative: residential ? null : this.business.ownerOrRepresentative.trim(),
      dateReceived: this.applicationInfo.dateReceived,
      filedAtCounter: true,
      // Migration 071: only for a type that asks, and only once chosen (a draft may be half-chosen).
      ...(this.asksOccupancy() ? occupancyForm(this.occupancy.group || null, this.occupancy.other) : {}),
    };
  }

  /**
   * What `edit()` (PATCH) can sync once a Draft already exists — the
   * application's own fields only; see `draftId`'s own doc comment on why
   * the applicant/business steps are display-only past that point.
   * `applicationAction` is always resent, matching the server's own
   * "resend the whole reference triad together" contract.
   */
  private buildDraftPatch() {
    return {
      permitType: this.applicationInfo.permitType || undefined,
      applicationAction: this.applicationInfo.applicationAction,
      renewsPermitNumber: this.needsRelatedPermit() && this.applicationInfo.relatedPermitNumber.trim()
        ? this.applicationInfo.relatedPermitNumber.trim() : null,
      priorPermitClaim: this.needsRelatedPermit() && this.applicationInfo.priorPermitClaim.trim()
        ? this.applicationInfo.priorPermitClaim.trim() : null,
      location: this.siteLocation(),
      ...this.siteParts(),
      form: this.buildForm(),
    };
  }

  /**
   * Real `POST /documents` per freshly-picked file — the same real
   * route/method (`StaffApplicationsApi.attachDocument`) `applications.ts`'s
   * own `attachDocumentFile` already uses for an existing application, now
   * carrying the issuing office and dates the officer typed beside it.
   * Marks each success `alreadyAttached` locally so a later Save as Draft
   * never re-sends it.
   */
  private async attachPendingDocuments(applicationId: string): Promise<string[]> {
    const failed: string[] = [];
    for (const doc of this.attachedDocuments()) {
      if (!doc.file) continue;
      try {
        const contentBase64 = await toBase64(doc.file);
        const attachResult = await this.applicationsApi.attachDocument(
          applicationId,
          doc.requirementId,
          doc.documentType.trim() || doc.label,
          doc.file.name,
          contentBase64,
          {
            issuingOffice: doc.issuingOffice.trim() || undefined,
            issuedOn: doc.issueDate || undefined,
            expiresOn: doc.expiryDate || undefined,
          },
        );
        if (attachResult.kind === 'done') {
          this.attachedToServer.add(attachResult.documentId);
          this.updateDocument(doc.requirementId, {
            alreadyAttached: true, documentId: attachResult.documentId, file: null,
          });
        } else {
          failed.push(doc.label);
        }
      } catch {
        failed.push(doc.label);
      }
    }
    return failed;
  }

  /**
   * Saves progress without filing — the officer's own explicit action, not
   * tied to step navigation the way the citizen wizard's autosave is (an
   * officer mid-counter-visit moves through this form at their own pace,
   * not the citizen's). The first click per application files a Draft
   * (`fileOnBehalf` with `saveAsDraft: true`); every one after that PATCHes
   * the same id and attaches whatever is newly picked.
   */
  protected async saveAsDraft(): Promise<void> {
    if (this.savingDraft() || this.submitting()) return;
    if (!this.applicationInfo.permitType) {
      this.toast.error('Choose a permit type before saving.');
      this.draftSaveStatus.set('error');
      return;
    }

    this.savingDraft.set(true);
    try {
      const existing = this.draftId();
      if (existing === null) {
        const result = await this.applicationsApi.fileOnBehalf(this.buildOnBehalfInput(true));
        if (result.kind === 'name-mismatch') {
          this.stepIndex.set(0);
          this.attempted.update((set) => new Set(set).add('applicant'));
          this.submitError.set(result.message);
          this.toast.error(result.message);
          this.draftSaveStatus.set('error');
          return;
        }
        if (result.kind !== 'done') {
          if (result.kind !== 'unavailable') this.routeOccupancyRefusal(result.message);
          if (result.kind === 'refused') this.routeRegistrationTaken(result.takenBusiness, result.message);
          this.toast.error(
            result.kind === 'unavailable' ? 'This deployment cannot save drafts yet.' : result.message,
          );
          this.draftSaveStatus.set('error');
          return;
        }
        this.draftId.set(result.applicationId);
        this.draftReference.set(result.referenceNumber);
        await this.loader.reload();
      } else {
        const editResult = await this.applicationsApi.edit(existing, this.buildDraftPatch());
        if (editResult.kind !== 'done') {
          if (editResult.kind !== 'unavailable') this.routeOccupancyRefusal(editResult.message);
          this.toast.error(
            editResult.kind === 'unavailable'
              ? 'This deployment cannot save further changes yet.' : editResult.message,
          );
          this.draftSaveStatus.set('error');
          return;
        }
      }

      const failed = await this.attachPendingDocuments(this.draftId()!);
      if (failed.length > 0) {
        this.toast.error(
          `Saved, but ${failed.length} document${failed.length === 1 ? '' : 's'} could not be attached: `
            + `${failed.join(', ')}. Try attaching ${failed.length === 1 ? 'it' : 'them'} again.`,
        );
      }
      const deliveryProblem = await this.syncDelivery(this.draftId()!);
      if (deliveryProblem !== null) {
        this.toast.error(`Saved, but how the permit is received was not: ${deliveryProblem}`);
      }
      this.draftSaveStatus.set('saved');
    } finally {
      this.savingDraft.set(false);
    }
  }

  protected async submit(): Promise<void> {
    if (this.submitting()) return;
    this.submitError.set('');
    // `next()` now refuses to advance past an invalid step, but this is
    // still the real gate before anything is sent — a step can go from
    // valid to invalid after being passed (e.g. a field cleared after
    // going back), and this is what catches that before submission.
    const invalidStep = this.steps.find(
      (s) => s.key !== 'review' && this.stepErrors(s.key).length > 0,
    );
    if (invalidStep) {
      this.attempted.update((set) => new Set(set).add(invalidStep.key));
      this.stepIndex.set(this.steps.indexOf(invalidStep));
      this.submitError.set(
        `Fix the issues in "${invalidStep.label}" before creating this application.`,
      );
      this.toast.error(`Fix the issues in "${invalidStep.label}" before creating this application.`);
      return;
    }

    const permitType = this.applicationInfo.permitType;
    if (!permitType) return;

    this.submitting.set(true);
    try {
      const existing = this.draftId();
      let applicationId: string;
      let referenceNumber: string;
      let toastSuffix: string;

      if (existing !== null) {
        // The normal path once anything has been saved as a draft: sync
        // whatever changed since the last save, then move it from Draft to
        // Submitted through the real transition engine — never a second
        // `fileOnBehalf`, which would file a SECOND application.
        const synced = await this.applicationsApi.edit(existing, this.buildDraftPatch());
        if (synced.kind !== 'done') {
          const message = synced.kind === 'unavailable'
            ? 'This deployment cannot save further changes yet.' : synced.message;
          this.routeOccupancyRefusal(message);
          this.submitError.set(message);
          this.toast.error(message);
          return;
        }
        const finalized = await this.applicationsApi.transition(existing, 'Submitted');
        if (finalized.kind !== 'done') {
          const message = finalized.kind === 'unavailable'
            ? 'This deployment cannot finalize a draft yet.' : finalized.message;
          this.routeOccupancyRefusal(message);
          this.submitError.set(message);
          this.toast.error(message);
          return;
        }
        applicationId = existing;
        referenceNumber = this.draftReference() ?? '';
        toastSuffix = '';
      } else {
        const result = await this.applicationsApi.fileOnBehalf(this.buildOnBehalfInput(false));

        if (result.kind === 'name-mismatch') {
          // Nothing was filed. Send the officer back to the applicant step
          // with the server's own sentence, which names who the address
          // belongs to.
          this.stepIndex.set(0);
          this.attempted.update((set) => new Set(set).add('applicant'));
          this.submitError.set(result.message);
          this.toast.error(result.message);
          return;
        }
        if (result.kind !== 'done') {
          const message =
            result.kind === 'unavailable'
              ? 'This deployment cannot file applications on behalf of an applicant yet.'
              : result.message;
          this.routeOccupancyRefusal(message);
          if (result.kind === 'refused') this.routeRegistrationTaken(result.takenBusiness, message);
          this.submitError.set(message);
          this.toast.error(message);
          return;
        }
        applicationId = result.applicationId;
        referenceNumber = result.referenceNumber;
        const who = this.fullName();
        const under = result.returningApplicant
          ? ` under ${who}’s existing account`
          : ` — a new account for ${who}`;
        const verified = result.emailVerified === undefined
          ? ''
          : result.emailVerified ? ' (email verified)' : ' (email not yet verified)';
        toastSuffix = `${under}${verified}`;
      }

      // The server's own record, not a locally-assembled guess — filing
      // creates the applicant's account and the business row too, and this
      // is the one place that gets to see exactly what it decided (e.g. a
      // returning email reused instead of duplicated).
      await this.loader.reload();
      const record = this.store.getById(applicationId);
      if (!record) {
        const message =
          'The application was filed, but this screen could not find it in the reloaded queue. Refresh and look for it directly.';
        this.submitError.set(message);
        this.toast.error(`Application ${referenceNumber} filed, but could not be reopened here.`);
        return;
      }

      const failedAttachments = await this.attachPendingDocuments(record.id);
      if (failedAttachments.length > 0) {
        this.toast.error(
          `Application ${referenceNumber} filed, but ${failedAttachments.length} document`
            + `${failedAttachments.length === 1 ? '' : 's'} could not be attached: ${failedAttachments.join(', ')}. `
            + 'Attach them from the application\'s own Documents tab.',
        );
      }

      // Migration 070: delivery by courier, asked for at the counter.
      const deliveryProblem = await this.syncDelivery(record.id);
      if (deliveryProblem !== null) {
        this.toast.error(
          `Application ${referenceNumber} filed, but the delivery address was not saved: ${deliveryProblem} `
            + 'Set it from the application\'s Permit Result tab (Change how it is received).',
        );
      }

      this.toast.success(`Application ${referenceNumber} filed${toastSuffix}.`);
      this.created.emit(this.store.getById(record.id) ?? record);
    } finally {
      this.submitting.set(false);
    }
  }
}
