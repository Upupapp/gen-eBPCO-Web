import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { ApplicationIntake, parseSiteLine, siteLine } from './application-intake';
import { ApplicationStore } from '../../core/domain/application-store';
import { ApplicationRecord, withProjectedFields } from '../../core/domain/application.model';
import { documentsFor, requirementsFor } from '../../core/domain/requirements-catalog';
import { ALL_PERMIT_TYPES, FILEABLE_PERMIT_TYPES } from '../../core/domain/permit.model';
import {
  DocumentProvenance, FileOnBehalfInput, FileOnBehalfResult, StaffApplicationsApi,
} from '../../core/api/staff-applications.api';
import { RequirementsApi } from '../../core/api/requirements.api';
import { DeliveryChoice, PermitDeliveryApi } from '../../core/api/permit-delivery.api';
import {
  SAMPLE_TEST_BARANGAYS, SAMPLE_TEST_SETTINGS, MANILA_TEST_BARANGAYS, MANILA_TEST_SETTINGS, NAGA_TEST_BARANGAYS,
  NAGA_TEST_SETTINGS, installSampleLgu, installLgu, resetLgu,
} from '../../core/lgu/lgu-settings.testing';

const TEST_CITY = SAMPLE_TEST_SETTINGS.lgu!.name;
const TEST_PROVINCE = SAMPLE_TEST_SETTINGS.lgu!.province!.name;
const TEST_TAIL = `${TEST_CITY}, ${TEST_PROVINCE}`;

beforeEach(() => installSampleLgu());
afterEach(() => resetLgu());


/**
 * Fills Step 1 the way an officer would, INCLUDING the email code: the step
 * refuses to advance until the address is verified (or the LGU cannot send a
 * code at all), so a test that skips it never gets past the first screen.
 */
function fillApplicant(component: any, verified = true): void {
  component.applicant.firstName = 'Juan';
  component.applicant.lastName = 'Dela Cruz';
  component.applicant.email = 'juan.delacruz@gmail.com';
  component.applicant.mobileNumber = '09171234567';
  component.applicant.addressLine = 'Purok 1, Rizal Street';
  component.applicant.barangay = component.barangays()[0];
  if (verified) component.emailVerified.set(true);
}

function fillBusiness(component: any): void {
  component.applyingAs = 'business';
  component.business.registeredName = 'Dela Cruz Sari-Sari Store';
  component.business.addressLine = '123 Rizal Street';
  component.business.barangay = component.barangays()[0];
  component.business.ownerOrRepresentative = 'Juan Dela Cruz';
  component.business.registrationNumber = 'DTI-2026-0001';
  component.business.dateRegistered = new Date().toISOString().slice(0, 10);
}

function fillApplication(component: any, permitType: string): void {
  component.applicationInfo.permitType = permitType;
  component.onPermitTypeChange();
  // Migration 071: a Building Permit or Certificate of Occupancy asks the building's use.
  if (permitType === 'Building Permit' || permitType === 'Certificate of Occupancy') component.occupancy.group = 'A';
  component.applicationInfo.scopeDescription = 'General merchandise retail.';
  component.applicationInfo.dateReceived = new Date().toISOString().slice(0, 10);
}

/**
 * Attaches a real `File` to every required document draft — mutating
 * `doc.fileName` alone (as this used to) never reaches `submit()`'s upload
 * loop, which reads `doc.file` and silently skips a draft that has none
 * (see `application-intake.ts`'s own doc comment on `DocumentDraft.file`).
 * Goes through the component's own `updateDocument`, the same write
 * `onFileChosen` makes from a real `<input type="file">` change event, so
 * this exercises the real code path rather than hand-assembling a draft
 * shape the component itself never produces.
 */
function attachAllRequiredDocuments(component: any, withDates = true): void {
  for (const doc of component.documents()) {
    if (!doc.required) continue;
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], `${doc.requirementId}.pdf`, {
      type: 'application/pdf',
    });
    component['updateDocument'](doc.requirementId, {
      fileName: file.name, file,
      ...(withDates ? { issuingOffice: 'Barangay Hall', issueDate: '2026-08-01', expiryDate: '2027-08-01' } : {}),
    });
  }
}

describe('ApplicationIntake — next() refuses to advance past an invalid step', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<ApplicationIntake>>;
  let component: any;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ApplicationIntake] });
    fixture = TestBed.createComponent(ApplicationIntake);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('starts on the Applicant step with nothing marked attempted', () => {
    expect(component.currentStep()).toBe('applicant');
    expect(component.showStepErrors()).toBe(false);
  });

  it('next() does not advance past Applicant while required fields are empty, but does reveal the errors', () => {
    expect(component.currentStepErrors().length).toBeGreaterThan(0);
    component.next();
    expect(component.stepIndex()).toBe(0);
    expect(component.showStepErrors()).toBe(true);
  });

  it('detects an invalid email/mobile with specific field errors, even when other fields are filled', () => {
    fillApplicant(component);
    component.applicant.email = 'not-an-email';
    component.applicant.mobileNumber = '123';
    const errors: string[] = component.currentStepErrors();
    expect(errors.some((e) => /email/i.test(e))).toBe(true);
    expect(errors.some((e) => /mobile/i.test(e))).toBe(true);
  });

  it('preserves every entered value after calling next() on an invalid step (nothing is cleared)', () => {
    fillApplicant(component);
    component.applicant.email = 'not-an-email';
    component.next();
    expect(component.applicant.firstName).toBe('Juan');
    expect(component.applicant.lastName).toBe('Dela Cruz');
    expect(component.applicant.email).toBe('not-an-email');
    expect(component.applicant.mobileNumber).toBe('09171234567');
  });

  it('does not leave Applicant until the email is verified with the code — the same gate as the citizen sign-up', () => {
    fillApplicant(component, false);
    component.next();
    expect(component.stepIndex()).toBe(0);
    expect(component.currentStepErrors().some((e: string) => /verify/i.test(e))).toBe(true);

    component.emailVerified.set(true);
    component.next();
    expect(component.stepIndex()).toBe(1);
  });

  it('lets the officer continue unverified only when the LGU could not send a code at all, and says so', () => {
    fillApplicant(component, false);
    component.verificationUnavailable.set('No mail provider is configured.');
    component.next();
    expect(component.stepIndex()).toBe(1);
  });

  it('voids a verified email the moment the address is edited — the code belonged to the old address', () => {
    fillApplicant(component);
    expect(component.emailVerified()).toBe(true);
    component.onEmailInput('someone.else@gmail.com');
    expect(component.emailVerified()).toBe(false);
    expect(component.codeSent()).toBe(false);
  });

  it('offers every barangay of the configured LGU (33 for the sample LGU), the same list the citizen sign-up offers, with none pre-selected', () => {
    expect(component.barangays()).toEqual(SAMPLE_TEST_BARANGAYS);
    expect(component.barangays().length).toBe(33);
    expect(component.applicant.barangay).toBe('');
    expect(component.business.barangay).toBe('');
  });

  it('requires the registration number instead of inventing "PENDING"', () => {
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.business.registrationNumber = '';
    component.next();
    expect(component.stepIndex()).toBe(1);
    expect(component.currentStepErrors().some((e: string) => /registration/i.test(e))).toBe(true);
  });

  it('requires the permit number for a Renewal, which the server would otherwise refuse', () => {
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.applicationInfo.applicationAction = 'Renewal';
    component.onApplicationActionChange();
    component.next();
    expect(component.currentStep()).toBe('application');
    component.applicationInfo.relatedPermitNumber = 'BP-2025-000123';
    component.next();
    expect(component.currentStep()).toBe('documents');
  });

  it('accepts a claimed prior permit in place of a matched one, once proof is attached (053)', () => {
    // The officer at the counter, holding a paper permit that predates
    // eBPCO, has no matched permit to select — this is the alternative.
    // Both fields are always on screen now (no toggle to click); typing
    // into the claim field is what reveals the proof upload.
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.applicationInfo.applicationAction = 'Renewal';
    component.onApplicationActionChange();
    component.next();
    expect(component.currentStep()).toBe('application');
    expect(component.currentStepErrors().some((e: string) => /permit number/i.test(e))).toBe(true);

    component.onPriorPermitClaimChange('OLD-BP-1998-042');
    component.next();
    expect(component.currentStep()).toBe('application');
    expect(component.currentStepErrors().some((e: string) => /photo or scan/i.test(e))).toBe(true);

    const proof = component.priorPermitProofDocument();
    expect(proof).toBeTruthy();
    component['updateDocument'](proof.requirementId, {
      fileName: 'permit.pdf', file: new File([new Uint8Array([1])], 'permit.pdf'),
    });
    component.next();
    expect(component.currentStep()).toBe('documents');
  });

  it('typing into one permit-reference field clears the other, instead of needing a toggle', () => {
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.applicationInfo.applicationAction = 'Renewal';
    component.onApplicationActionChange();

    component.onRelatedPermitNumberChange('BP-2025-000123');
    expect(component.applicationInfo.priorPermitClaim).toBe('');

    component.onPriorPermitClaimChange('OLD-BP-1998-042');
    expect(component.applicationInfo.relatedPermitNumber).toBe('');
  });

  it('makes the proof document required only on the claim path', () => {
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.applicationInfo.applicationAction = 'Renewal';
    component.onApplicationActionChange();

    const proof = () => component.documents().find((d: any) => d.requirementId === 'prior-permit-proof');
    if (!proof()) return; // not seeded in this test's fixture data; skip rather than assert nothing
    expect(component.isRequired(proof())).toBe(false);
    component.onPriorPermitClaimChange('OLD-BP-1998-042');
    expect(component.isRequired(proof())).toBe(true);
  });

  it('resets the claim when switching back to New', () => {
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.applicationInfo.applicationAction = 'Renewal';
    component.onApplicationActionChange();
    component.onPriorPermitClaimChange('OLD-BP-1998-042');

    component.applicationInfo.applicationAction = 'New';
    component.onApplicationActionChange();

    expect(component.applicationInfo.priorPermitClaim).toBe('');
  });

  it('advances only as far as each step passes its own validation', () => {
    fillApplicant(component);
    component.next();
    expect(component.stepIndex()).toBe(1);
    component.next(); // Business left blank — refused
    expect(component.stepIndex()).toBe(1);
    fillBusiness(component);
    component.next();
    expect(component.stepIndex()).toBe(2);
  });

  it('does not reach Review while required documents are left unattached', () => {
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.next();
    component.next(); // no files attached yet — refused, stays on documents
    expect(component.currentStep()).toBe('documents');
    expect(component.allStepsValid()).toBe(false);
  });

  it('does not reach Review while an attached document has no Issue Date / Expiry Date', () => {
    // Found live: both dates blank and the form went straight through.
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.next();
    attachAllRequiredDocuments(component, false);
    component.next();
    expect(component.currentStep()).toBe('documents');
    expect(component.currentStepErrors().some((e: string) => /issue date and expiry date/i.test(e))).toBe(true);

    for (const doc of component.documents()) {
      if (doc.file) component['updateDocument'](doc.requirementId, { issueDate: '2026-08-01', expiryDate: '2027-08-01' });
    }
    component.next();
    expect(component.currentStep()).toBe('review');
  });

  it('refuses an expiry earlier than the issue date', () => {
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.next();
    attachAllRequiredDocuments(component);
    const first = component.documents().find((d: any) => d.file);
    component['updateDocument'](first.requirementId, { issueDate: '2026-08-01', expiryDate: '2026-07-01' });
    expect(component.documentIssue(component.documents().find((d: any) => d.requirementId === first.requirementId)))
      .toMatch(/earlier than/i);
    component.next();
    expect(component.currentStep()).toBe('documents');
  });
});

describe('ApplicationIntake — dynamic document checklist', () => {
  let component: any;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ApplicationIntake] });
    const fixture = TestBed.createComponent(ApplicationIntake);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it("changing the permit type reloads the checklist to match that type's own requirements", () => {
    component.applicationInfo.permitType = 'Building Permit';
    component.onPermitTypeChange();
    const buildingDocs = component
      .documents()
      .map((d: any) => d.requirementId)
      .sort();
    expect(buildingDocs).toEqual(
      documentsFor('Building Permit', 'New')
        .map((d) => d.id)
        .sort(),
    );

    component.applicationInfo.permitType = 'Demolition Permit';
    component.onPermitTypeChange();
    const demolitionDocs = component
      .documents()
      .map((d: any) => d.requirementId)
      .sort();
    expect(demolitionDocs).toEqual(
      requirementsFor('Demolition Permit')
        .documents.map((d) => d.id)
        .sort(),
    );
    expect(demolitionDocs).not.toEqual(buildingDocs);
  });

  it(
    'changing the TRANSACTION TYPE reloads the checklist too, for Building Permit — since migration 047 ' +
      "consolidated its three former permit-type entries into one, its checklist now varies by " +
      'New/Renewal/Amendment instead',
    () => {
      component.applicationInfo.permitType = 'Building Permit';
      component.applicationInfo.applicationAction = 'New';
      component.onPermitTypeChange();
      const newDocs = component
        .documents()
        .map((d: any) => d.requirementId)
        .sort();
      expect(newDocs).toEqual(documentsFor('Building Permit', 'New').map((d) => d.id).sort());

      component.applicationInfo.applicationAction = 'Renewal';
      component.onApplicationActionChange();
      const renewalDocs = component
        .documents()
        .map((d: any) => d.requirementId)
        .sort();
      expect(renewalDocs).toEqual(documentsFor('Building Permit', 'Renewal').map((d) => d.id).sort());
      expect(renewalDocs).not.toEqual(newDocs);
    },
  );

  it('offers exactly the fixed permit-type list, in the required order, with no domain/category selection step', () => {
    expect(component.permitTypeOptions).toEqual(FILEABLE_PERMIT_TYPES);
    // In the same order as the full list, minus the retired types only.
    expect(ALL_PERMIT_TYPES.filter((t) => component.permitTypeOptions.includes(t))).toEqual(component.permitTypeOptions);
  });

  it('does not offer the FSEC or FSIC: the BFP issues those through BFP-FSIS', () => {
    expect(component.permitTypeOptions).not.toContain('FSEC for Building Permit (BFP)');
    expect(component.permitTypeOptions).not.toContain('FSIC for Occupancy Permit (BFP)');
    expect(component.permitTypeOptions).toContain('Certificate of Occupancy');
  });

  it('clearing the permit type back to empty clears the checklist too', () => {
    component.applicationInfo.permitType = 'Building Permit';
    component.onPermitTypeChange();
    expect(component.documents().length).toBeGreaterThan(0);
    component.applicationInfo.permitType = '';
    component.onPermitTypeChange();
    expect(component.documents().length).toBe(0);
  });
});

/**
 * Filing now goes through `POST /staff/applications` (`StaffApplicationsApi.
 * fileOnBehalf`) — the server creates the applicant's account and the
 * business row, and this screen only gets back `{applicationId,
 * referenceNumber, applicantId}`. It then reloads the queue and reopens the
 * server's own record rather than trusting a locally-assembled guess, which
 * is why what an applicant's email normalizes to or whether they start
 * Unverified are no longer things this screen can observe directly — those
 * are server-owned facts now, not something a client-side test can honestly
 * assert against a local store mutation.
 */
describe('ApplicationIntake — filing goes through the real backend', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<ApplicationIntake>>;
  let component: any;
  let store: ApplicationStore;
  let fileOnBehalfCalls: FileOnBehalfInput[];
  let attachDocumentCalls: {
    applicationId: string; requirementCode: string; label: string; fileName: string; provenance?: DocumentProvenance;
  }[];
  let filedRecord: ApplicationRecord | null;

  function serverRecord(id: string, referenceNumber: string): ApplicationRecord {
    return withProjectedFields({
      id,
      referenceNumber,
      businessId: '',
      businessName: 'Dela Cruz Sari-Sari Store',
      applicantId: 'APL-server-9',
      applicant: 'Juan Dela Cruz',
      location: 'Barangay ' + (component.barangays()?.[0] ?? 'Sabang'),
      permitType: 'Building Permit',
      applicationAction: 'New',
      officer: '—',
      dateSubmitted: new Date().toISOString().slice(0, 10),
      dateValue: new Date(),
      lifecycleStatus: 'Submitted',
      evaluationStage: null,
      evaluationResult: null,
      paymentStatus: 'Not Yet Available',
      permitReleaseStatus: 'Not Ready',
      assessedAmountCentavos: null,
    });
  }

  function setup(fileOnBehalfResult: FileOnBehalfResult): void {
    fileOnBehalfCalls = [];
    attachDocumentCalls = [];
    filedRecord = null;
    TestBed.configureTestingModule({
      imports: [ApplicationIntake],
      providers: [
        provideRouter([]),
        {
          provide: StaffApplicationsApi,
          useValue: {
            fileOnBehalf: (input: FileOnBehalfInput) => {
              fileOnBehalfCalls.push(input);
              return Promise.resolve(fileOnBehalfResult);
            },
            attachDocument: (
              applicationId: string, requirementCode: string, label: string, fileName: string,
              _contentBase64: string, provenance?: DocumentProvenance,
            ) => {
              attachDocumentCalls.push({ applicationId, requirementCode, label, fileName, provenance });
              return Promise.resolve({ kind: 'done', documentId: `DOC-${attachDocumentCalls.length}` });
            },
            page: () =>
              Promise.resolve({
                rows: filedRecord ? [filedRecord] : [],
                nextCursor: null,
              }),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ApplicationIntake);
    component = fixture.componentInstance;
    store = TestBed.inject(ApplicationStore);
    fixture.detectChanges();

    if (fileOnBehalfResult.kind === 'done') {
      filedRecord = serverRecord(fileOnBehalfResult.applicationId, fileOnBehalfResult.referenceNumber);
    }

    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.next();
    attachAllRequiredDocuments(component);
    component.next();
  }

  it('reaches the Review step once every earlier step is valid', () => {
    setup({ kind: 'done', applicationId: 'APP-1', referenceNumber: 'E-BPCO-2026-000099', applicantId: 'APL-9' });
    expect(component.currentStep()).toBe('review');
    expect(component.allStepsValid()).toBe(true);
  });

  it('files exactly once and reopens the server\'s own record, in an honest starting state', async () => {
    setup({ kind: 'done', applicationId: 'APP-1', referenceNumber: 'E-BPCO-2026-000099', applicantId: 'APL-9' });

    await component.submit();

    expect(fileOnBehalfCalls.length).toBe(1);
    // The business/permit/action this screen collected, sent as the real
    // request shape — not a locally-invented Applicant/Business/
    // ApplicationRecord trio.
    expect(fileOnBehalfCalls[0].business?.name).toBe('Dela Cruz Sari-Sari Store');
    expect(fileOnBehalfCalls[0].permitType).toBe('Building Permit');
    // Everything the form asked for goes somewhere real: the applicant's own
    // address on their record, the rest on the application's form.
    expect(fileOnBehalfCalls[0].applicant).toMatchObject({
      firstName: 'Juan', lastName: 'Dela Cruz', street: 'Purok 1, Rizal Street', barangay: SAMPLE_TEST_BARANGAYS[0],
    });
    // No suffix chosen: none sent (API change 4), so an older server is not sent a field it does not know.
    expect('suffix' in fileOnBehalfCalls[0].applicant).toBe(false);
    expect(fileOnBehalfCalls[0].business?.registrationNumber).toBe('DTI-2026-0001');
    expect(fileOnBehalfCalls[0].form).toMatchObject({
      scopeOfWork: 'General merchandise retail.', ownerOrRepresentative: 'Juan Dela Cruz', applicantType: 'Individual',
    });

    const record = store.getById('APP-1');
    expect(record).toBeTruthy();
    // Honest starting state — never a fabricated completed evaluation or payment.
    expect(record!.lifecycleStatus).toBe('Submitted');
    expect(record!.evaluationStage).toBeNull();
    expect(record!.paymentStatus).toBe('Not Yet Available');
    expect(record!.permitReleaseStatus).toBe('Not Ready');
    expect(record!.assessedAmountCentavos).toBeNull();
  });

  it('attaches every provided document to the reopened server record', async () => {
    // Real `POST /documents` per file (`StaffApplicationsApi.attachDocument`),
    // against the real filed application's id — not a local-only annotation
    // on `store`, which this flow stopped writing to (see the doc comment on
    // `application-intake.ts`'s own upload loop).
    setup({ kind: 'done', applicationId: 'APP-1', referenceNumber: 'E-BPCO-2026-000099', applicantId: 'APL-9' });

    await component.submit();

    const requiredCount = requirementsFor('Building Permit').documents.filter(
      (d) => d.required,
    ).length;
    expect(attachDocumentCalls.length).toBeGreaterThanOrEqual(requiredCount);
    for (const call of attachDocumentCalls) {
      expect(call.applicationId).toBe('APP-1');
      // The issuing office and dates typed beside each file travel with it —
      // they used to be collected and dropped.
      expect(call.provenance).toEqual({ issuingOffice: 'Barangay Hall', issuedOn: '2026-08-01', expiresOn: '2027-08-01' });
    }
  });

  it('sends the officer back to Applicant, with the server\u2019s own sentence, when the address belongs to someone else', async () => {
    setup({ kind: 'name-mismatch', message: 'juan.delacruz@gmail.com is already registered to John Doe.' });

    await component.submit();

    expect(component.currentStep()).toBe('applicant');
    expect(component.submitError()).toContain('registered to John Doe');
    expect(store.applications().find((a: ApplicationRecord) => a.id === 'APP-1')).toBeUndefined();
  });

  it('sends the officer back to Business with a link when the registration number is on record (API 28)', async () => {
    const message = 'This registration number is already on record for "Reyes Hardware". Open that business instead.';
    setup({ kind: 'refused', message, takenBusiness: { id: 'BIZ-OLD', name: 'Reyes Hardware' } });

    await component.submit();
    fixture.detectChanges();

    expect(component.currentStep()).toBe('business');
    const link = (fixture.nativeElement as HTMLElement).querySelector('a.taken-link');
    expect(link?.textContent?.trim()).toBe('Open Reyes Hardware');
    expect(link?.getAttribute('href')).toBe('/businesses/BIZ-OLD');
    expect(link?.parentElement?.textContent).toContain(message);
    expect(store.applications().find((a: ApplicationRecord) => a.id === 'APP-1')).toBeUndefined();
  });

  it('prevents a duplicate submission from filing a second time', async () => {
    setup({ kind: 'done', applicationId: 'APP-1', referenceNumber: 'E-BPCO-2026-000099', applicantId: 'APL-9' });

    const first = component.submit();
    const second = component.submit(); // second call while `submitting` is still true must not double-file
    await Promise.all([first, second]);

    expect(fileOnBehalfCalls.length).toBe(1);
  });

  it('surfaces a server refusal instead of pretending the application was filed', async () => {
    setup({ kind: 'refused', message: 'Staff cannot file under their own email address.' });

    await component.submit();

    expect(component.submitError()).toContain('Staff cannot file under their own email address.');
    expect(store.applications().find((a: ApplicationRecord) => a.id === 'APP-1')).toBeUndefined();
  });

  it('a Business walk-in says so on its form, and carries no property owner', async () => {
    setup({ kind: 'done', applicationId: 'APP-1', referenceNumber: 'E-BPCO-2026-000099', applicantId: 'APL-9' });

    await component.submit();

    expect(fileOnBehalfCalls[0].form).toMatchObject({ applyingAs: 'business' });
    expect(fileOnBehalfCalls[0].form?.['propertyOwner']).toBeUndefined();
    expect(fileOnBehalfCalls[0].location).toBe(`123 Rizal Street, Barangay ${SAMPLE_TEST_BARANGAYS[0]}, ${TEST_TAIL}`);
    // ED-12 / API change 11: the site's barangay and street travel as their own fields too.
    expect(fileOnBehalfCalls[0].siteBarangay).toBe(SAMPLE_TEST_BARANGAYS[0]);
    expect(fileOnBehalfCalls[0].siteStreet).toBe('123 Rizal Street');
  });

  it('sends the chosen suffix as its own field (API change 4)', async () => {
    setup({ kind: 'done', applicationId: 'APP-1', referenceNumber: 'E-BPCO-2026-000099', applicantId: 'APL-9' });
    component.applicant.middleName = 'Santos';
    component.applicant.suffix = 'Jr.';

    await component.submit();

    expect(fileOnBehalfCalls[0].applicant).toMatchObject({
      firstName: 'Juan', middleName: 'Santos', lastName: 'Dela Cruz', suffix: 'Jr.',
    });
  });
});

/**
 * "Applying as" (migration 067): a walk-in for a private individual's own
 * property files with no business at all. Asked first on step 2, with no
 * default; Business is the step as it always was.
 */
describe('ApplicationIntake — Applying As', () => {
  let component: any;
  let fixture: ReturnType<typeof TestBed.createComponent<ApplicationIntake>>;
  let fileOnBehalfCalls: FileOnBehalfInput[];

  function mount(): void {
    fileOnBehalfCalls = [];
    TestBed.configureTestingModule({
      imports: [ApplicationIntake],
      providers: [
        provideRouter([]),
        {
          provide: StaffApplicationsApi,
          useValue: {
            fileOnBehalf: (input: FileOnBehalfInput) => {
              fileOnBehalfCalls.push(input);
              // Refused, so the test stops at the request this screen built.
              return Promise.resolve({ kind: 'refused', message: 'Stopped here by the test.' });
            },
            attachDocument: () => Promise.resolve({ kind: 'done', documentId: 'DOC-1' }),
            page: () => Promise.resolve({ rows: [], nextCursor: null }),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ApplicationIntake);
    component = fixture.componentInstance;
    fixture.detectChanges();
    fillApplicant(component);
    component.next();
  }

  function fillResidential(): void {
    component.applyingAs = 'residential';
    component.property.addressLine = 'Purok 4, Mabini Street';
    component.property.barangay = SAMPLE_TEST_BARANGAYS[1];
  }

  it('asks it with no default, and will not leave the step without an answer', () => {
    mount();
    expect(component.currentStep()).toBe('business');
    expect(component.applyingAs).toBe('');
    component.next();
    expect(component.currentStep()).toBe('business');
    expect(component.currentStepErrors().some((e: string) => /applying as/i.test(e))).toBe(true);
  });

  it('Residential asks for the property, never for a business', () => {
    mount();
    component.applyingAs = 'residential';
    const errors: string[] = component.currentStepErrors();
    expect(errors.some((e) => /business/i.test(e))).toBe(false);
    expect(errors).toContain('Property / project address is required.');
    expect(errors).toContain('Property barangay is required.');

    fillResidential();
    component.next();
    expect(component.currentStep()).toBe('application');
  });

  it('asks nothing about who owns the property: the applicant files for their own (owner ruling 2026-10-28)', () => {
    mount();
    fillResidential();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('For the applicant’s own or their family’s property. No business needed.');
    expect(text).not.toMatch(/own the property/i);
    expect(text).not.toMatch(/owner’s full name/i);
    expect(text).not.toMatch(/relationship to the applicant/i);

    component.next();
    expect(component.currentStep()).toBe('application');
  });

  it('"Same as the Applicant’s Address" copies the applicant’s own address onto the property', () => {
    mount();
    component.applyingAs = 'residential';
    component.useApplicantAddress();
    expect(component.property.addressLine).toBe('Purok 1, Rizal Street');
    expect(component.property.barangay).toBe(SAMPLE_TEST_BARANGAYS[0]);
  });

  it('files a residential walk-in with no business, the property as its location, and no property owner', async () => {
    mount();
    fillResidential();
    component.next();
    fillApplication(component, 'Building Permit');
    component.next();
    attachAllRequiredDocuments(component);
    component.next();
    expect(component.currentStep()).toBe('review');
    fixture.detectChanges();
    // The Review step names the property, and has no owner line.
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('dt'))
      .map((dt) => dt.textContent?.trim());
    expect(labels).toContain('Property');
    expect(labels).not.toContain('Owner');

    await component.submit();

    expect(fileOnBehalfCalls.length).toBe(1);
    const sent = fileOnBehalfCalls[0];
    expect('business' in sent).toBe(false);
    expect('businessId' in sent).toBe(false);
    expect(sent.location).toBe(`Purok 4, Mabini Street, Barangay ${SAMPLE_TEST_BARANGAYS[1]}, ${TEST_TAIL}`);
    expect(sent.siteBarangay).toBe(SAMPLE_TEST_BARANGAYS[1]);
    expect(sent.siteStreet).toBe('Purok 4, Mabini Street');
    expect(sent.form).toMatchObject({
      applyingAs: 'residential',
      ownerOrRepresentative: null,
      tradeName: null,
      // Applicant Type is a different question, and stays.
      applicantType: 'Individual',
    });
    // The applicant files for their own property; the server refuses a filing for someone else's.
    expect(sent.form).not.toHaveProperty('propertyOwner');
  });
});

/**
 * Who may apply (server migration 068): every permit type is open to both
 * unless the LGU restricted it, and the server refuses the other kind at
 * filing. The checklist read says which, and carries the business
 * signatory's authority row, asked of a business application only.
 */
describe('ApplicationIntake — who may apply for the chosen permit type', () => {
  let component: any;
  let fixture: ReturnType<typeof TestBed.createComponent<ApplicationIntake>>;

  const KINDS: Partial<Record<string, readonly string[]>> = {
    'Sign Permit': ['business'],
    'Interior Design Permit': ['residential'],
    'Building Permit': ['residential', 'business'],
  };

  function mount(sendKinds = true): void {
    TestBed.configureTestingModule({
      imports: [ApplicationIntake],
      providers: [
        {
          provide: RequirementsApi,
          useValue: {
            get: async (permitType: string) => ({
              kind: 'ok',
              documents: [
                { code: 'valid-id', label: 'Valid ID', description: '', required: true, stage: 'Initial' },
                {
                  code: 'business-signatory-authority',
                  label: 'Authority to sign for the business (Board Resolution or Secretary\'s Certificate; SPA for a representative)',
                  description: '', required: false, stage: 'Initial', applicantKind: 'business',
                },
              ],
              ...(sendKinds && KINDS[permitType] ? { applicantKinds: KINDS[permitType] } : {}),
            }),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ApplicationIntake);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  async function choose(permitType: string): Promise<void> {
    component.applicationInfo.permitType = permitType;
    await component.onPermitTypeChange();
  }

  function codes(): string[] {
    return component.documents().map((d: { requirementId: string }) => d.requirementId);
  }

  it('shows the business signatory\'s authority, optional, to a business filing only', async () => {
    mount();
    component.applyingAs = 'business';
    await choose('Building Permit');
    const row = component.documents().find((d: { requirementId: string }) => d.requirementId === 'business-signatory-authority');
    expect(row).toBeDefined();
    expect(row.required).toBe(false);

    // Back to step 2 and switched: the row goes, nothing is refetched.
    component.applyingAs = 'residential';
    component.onApplyingAsChange();
    expect(codes()).toEqual(['valid-id']);
  });

  it('closes the kind a restricted type is not open to, in the contract\'s words, and will not go on with it', async () => {
    mount();
    fillApplicant(component);
    component.next();
    component.applyingAs = 'residential';
    component.property.addressLine = 'Purok 4, Mabini Street';
    component.property.barangay = SAMPLE_TEST_BARANGAYS[1];
    component.next();
    expect(component.currentStep()).toBe('application');

    fillApplication(component, 'Sign Permit');
    await component.onPermitTypeChange();
    const sentence = 'Not open for a Sign Permit: the Municipality accepts it only for businesses.';
    expect(component.kindClosedReason('residential')).toBe(sentence);
    expect(component.kindClosedReason('business')).toBeNull();
    expect(component.currentStepErrors().some((e: string) => e.startsWith(sentence))).toBe(true);
    component.next();
    expect(component.currentStep()).toBe('application');

    // Step 2 shows it on the option itself.
    component.stepIndex.set(1);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.choice.closed')?.textContent).toContain(sentence);
  });

  it('uses "an" before a permit type that starts with a vowel', async () => {
    mount();
    await choose('Interior Design Permit');
    expect(component.kindClosedReason('business'))
      .toBe('Not open for an Interior Design Permit: the Municipality accepts it only from private individuals.');
  });

  it('chooses the only kind open when nothing is chosen yet', async () => {
    mount();
    expect(component.applyingAs).toBe('');
    await choose('Sign Permit');
    expect(component.applyingAs).toBe('business');
    expect(codes()).toContain('business-signatory-authority');
  });

  it('treats an older server, which does not say who may apply, as open to both', async () => {
    mount(false);
    component.applyingAs = 'residential';
    await choose('Sign Permit');
    expect(component.kindClosedReason('residential')).toBeNull();
    expect(component.kindClosedReason('business')).toBeNull();
    expect(component.applyingAs).toBe('residential');
  });
});

/**
 * How the applicant receives the permit (server migration 070): Pick up by
 * default, or Delivery to an address filled in from the applicant's own
 * details — sent with `PUT /staff/applications/:id/delivery` once filed.
 */
describe('ApplicationIntake — how the applicant receives the permit', () => {
  let component: any;
  let fixture: ReturnType<typeof TestBed.createComponent<ApplicationIntake>>;
  let chosen: { applicationId: string; choice: DeliveryChoice }[];

  function record(): ApplicationRecord {
    return withProjectedFields({
      id: 'APP-7', referenceNumber: 'E-BPCO-2026-000107', businessId: '', businessName: 'Dela Cruz Sari-Sari Store',
      applicantId: 'APL-7', applicant: 'Juan Dela Cruz', location: TEST_CITY, permitType: 'Building Permit',
      applicationAction: 'New', officer: '—', dateSubmitted: '2026-11-03', dateValue: new Date(),
      lifecycleStatus: 'Submitted', evaluationStage: null, evaluationResult: null, paymentStatus: 'Not Yet Available',
      permitReleaseStatus: 'Not Ready', assessedAmountCentavos: null,
    });
  }

  function mount(): void {
    chosen = [];
    TestBed.configureTestingModule({
      imports: [ApplicationIntake],
      providers: [
        {
          provide: StaffApplicationsApi,
          useValue: {
            fileOnBehalf: () => Promise.resolve({
              kind: 'done', applicationId: 'APP-7', referenceNumber: 'E-BPCO-2026-000107', applicantId: 'APL-7',
            }),
            attachDocument: () => Promise.resolve({ kind: 'done', documentId: 'DOC-1' }),
            page: () => Promise.resolve({ rows: [record()], nextCursor: null }),
          },
        },
        {
          provide: PermitDeliveryApi,
          useValue: {
            choose: (applicationId: string, choice: DeliveryChoice) => {
              chosen.push({ applicationId, choice });
              return Promise.resolve({ kind: 'done', receiveBy: choice.receiveBy, delivery: null });
            },
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ApplicationIntake);
    component = fixture.componentInstance;
    fixture.detectChanges();
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
  }

  function toReview(): void {
    component.next();
    attachAllRequiredDocuments(component);
    component.next();
    expect(component.currentStep()).toBe('review');
  }

  it('asks it on the Application step, Pick up by default, and sends nothing for a pick-up', async () => {
    mount();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('#intake-receive-by')?.textContent).toContain('How will the applicant receive the permit?');
    expect(component.receiveBy).toBe('pickup');

    toReview();
    await component.submit();
    expect(chosen).toEqual([]);
  });

  it('fills a delivery in from the applicant’s details, and will not go on with an address the courier cannot use', () => {
    mount();
    component.receiveBy = 'delivery';
    component.onReceiveByChange();
    expect(component.deliveryAddress).toMatchObject({
      recipientName: 'Juan Dela Cruz',
      recipientMobile: '09171234567',
      addressLine: 'Purok 1, Rizal Street',
      barangay: SAMPLE_TEST_BARANGAYS[0],
      city: TEST_CITY,
      province: TEST_PROVINCE,
    });

    component.deliveryAddress.recipientMobile = '0917';
    component.next();
    expect(component.currentStep()).toBe('application');
    expect(component.currentStepErrors())
      .toContain('Delivery address: Give a mobile number the courier can call, like 0917 123 4567.');
  });

  it('sends the delivery address once the application is filed', async () => {
    mount();
    component.receiveBy = 'delivery';
    component.onReceiveByChange();
    component.deliveryAddress.landmark = 'Blue gate';
    toReview();
    await component.submit();

    expect(chosen).toEqual([{
      applicationId: 'APP-7',
      choice: {
        receiveBy: 'delivery',
        address: {
          recipientName: 'Juan Dela Cruz', recipientMobile: '09171234567', addressLine: 'Purok 1, Rizal Street',
          barangay: SAMPLE_TEST_BARANGAYS[0], city: TEST_CITY, province: TEST_PROVINCE, landmark: 'Blue gate',
        },
      },
    }]);
  });
});

/**
 * The use or character of occupancy (server migration 071, LGU findings
 * 4 Nov 2026): the National Building Code's Groups A to J, or "Others
 * (specify)". Asked of a Building Permit or a Certificate of Occupancy only,
 * and required to file one.
 */
describe('ApplicationIntake — use or character of occupancy', () => {
  let component: any;
  let fixture: ReturnType<typeof TestBed.createComponent<ApplicationIntake>>;
  let fileOnBehalfCalls: FileOnBehalfInput[];
  let fileOnBehalfResult: FileOnBehalfResult;

  function mount(): void {
    fileOnBehalfCalls = [];
    TestBed.configureTestingModule({
      imports: [ApplicationIntake],
      providers: [
        provideRouter([]),
        {
          provide: StaffApplicationsApi,
          useValue: {
            fileOnBehalf: (input: FileOnBehalfInput) => {
              fileOnBehalfCalls.push(input);
              return Promise.resolve(fileOnBehalfResult);
            },
            attachDocument: () => Promise.resolve({ kind: 'done', documentId: 'DOC-1' }),
            page: () => Promise.resolve({ rows: [], nextCursor: null }),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(ApplicationIntake);
    component = fixture.componentInstance;
    fixture.detectChanges();
    fillApplicant(component);
    component.next();
    fillBusiness(component);
    component.next();
  }

  function choose(permitType: string): void {
    component.applicationInfo.permitType = permitType;
    component.onPermitTypeChange();
    component.applicationInfo.scopeDescription = 'Two-storey house.';
  }

  for (const permitType of ['Building Permit', 'Certificate of Occupancy']) {
    it(`asks it, with the eleven options, and will not leave the step without it — ${permitType}`, () => {
      mount();
      choose(permitType);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.textContent).toContain('Use or character of occupancy');
      expect(el.textContent).toContain("The building's use, as grouped in the National Building Code.");
      const options = [...el.querySelectorAll('select[name="occupancyGroup"] option')].map((o) => o.textContent?.trim());
      expect(options).toContain('Group A — Residential, Dwellings');
      expect(options).toContain('Group D — Institutional');
      expect(options).toContain('Others (specify)');
      expect(options.length).toBe(12); // the placeholder and the eleven

      component.next();
      expect(component.currentStep()).toBe('application');
      expect(component.currentStepErrors()).toContain('Choose the use or character of occupancy.');

      component.occupancy.group = 'D';
      component.next();
      expect(component.currentStep()).toBe('documents');
    });
  }

  it('is not asked of any other permit type, and is not sent for one', async () => {
    mount();
    fileOnBehalfResult = { kind: 'done', applicationId: 'APP-3', referenceNumber: 'E-BPCO-2026-000103', applicantId: 'APL-3' };
    choose('Fencing Permit');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('select[name="occupancyGroup"]')).toBeNull();
    expect(component.currentStepErrors()).not.toContain('Choose the use or character of occupancy.');

    await component.saveAsDraft();
    expect(fileOnBehalfCalls[0].form?.['occupancyGroup']).toBeUndefined();
    expect(fileOnBehalfCalls[0].form?.['occupancyOther']).toBeUndefined();
  });

  it('"Others (specify)" asks for the use, 3 to 120 characters, and files both', async () => {
    mount();
    fileOnBehalfResult = { kind: 'done', applicationId: 'APP-3', referenceNumber: 'E-BPCO-2026-000103', applicantId: 'APL-3' };
    choose('Building Permit');
    component.occupancy.group = 'other';
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Specify the use');
    component.occupancy.other = 'ab';
    expect(component.currentStepErrors()).toContain('Specify the use of the building, in 3 to 120 characters.');

    component.occupancy.other = '  Chapel  ';
    expect(component.currentStepErrors()).toEqual([]);
    expect(component.occupancyReviewLabel()).toBe('Others — Chapel');
    await component.saveAsDraft();
    expect(fileOnBehalfCalls[0].form).toMatchObject({ occupancyGroup: 'other', occupancyOther: 'Chapel' });
  });

  it('files a chosen group with no use beside it', async () => {
    mount();
    fileOnBehalfResult = { kind: 'done', applicationId: 'APP-3', referenceNumber: 'E-BPCO-2026-000103', applicantId: 'APL-3' };
    choose('Certificate of Occupancy');
    component.occupancy.group = 'E';
    await component.saveAsDraft();
    expect(fileOnBehalfCalls[0].form).toMatchObject({ occupancyGroup: 'E', occupancyOther: null });
  });

  it('takes the server’s refusal back to the field it is about', async () => {
    mount();
    fileOnBehalfResult = {
      kind: 'refused', message: 'The use or character of occupancy must be one of Groups A to J, or Others (specify).',
    };
    choose('Building Permit');
    component.occupancy.group = 'A';
    component.next();
    attachAllRequiredDocuments(component);
    component.next();
    expect(component.currentStep()).toBe('review');

    await component.submit();

    expect(component.currentStep()).toBe('application');
    expect(component.submitError()).toContain('Groups A to J');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.field-error')?.textContent)
      .toContain('The use or character of occupancy must be one of Groups A to J');

    component.occupancy.group = 'B';
    component.onOccupancyChange();
    expect(component.occupancyServerError()).toBeNull();
  });
});

/**
 * Another LGU: the site line, its reading back (the pattern is built from
 * the settings, with the LGU's name escaped) and the business's city and
 * province follow whichever LGU is configured.
 */
describe('ApplicationIntake — another LGU', () => {
  it('writes and reads back a site line for a city in another province', () => {
    installLgu(NAGA_TEST_SETTINGS, NAGA_TEST_BARANGAYS);
    const line = siteLine(' Purok 2, Panganiban Drive ', 'Dinaga');
    expect(line).toBe('Purok 2, Panganiban Drive, Barangay Dinaga, City of Naga, Camarines Sur');
    expect(parseSiteLine(line)).toEqual({ street: 'Purok 2, Panganiban Drive', barangay: 'Dinaga' });
    // A line written for another LGU is not mistaken for this one's.
    expect(parseSiteLine(`Purok 2, Barangay Sabang, ${TEST_TAIL}`)).toBeNull();
  });

  it('escapes the LGU name, so a name with regex characters still matches only itself', () => {
    installLgu({
      ...NAGA_TEST_SETTINGS,
      lgu: { ...NAGA_TEST_SETTINGS.lgu!, name: 'Sta. Cruz (Pob.)', officialName: 'Municipality of Sta. Cruz (Pob.)', kind: 'municipality' },
    });
    expect(parseSiteLine(siteLine('Lot 1', 'Uno'))).toEqual({ street: 'Lot 1', barangay: 'Uno' });
    expect(parseSiteLine('Lot 1, Barangay Uno, StaX Cruz (Pob.), Camarines Sur')).toBeNull();
  });

  it('prints no province for a Metro Manila city', () => {
    installLgu(MANILA_TEST_SETTINGS, MANILA_TEST_BARANGAYS);
    const line = siteLine('1600 Taft Avenue', 'Barangay 659-A');
    expect(line).toBe('1600 Taft Avenue, Barangay Barangay 659-A, City of Manila');
    expect(parseSiteLine(line)).toEqual({ street: '1600 Taft Avenue', barangay: 'Barangay 659-A' });
  });

  it('offers that LGU’s barangays and files the business in its city and province', async () => {
    installLgu(NAGA_TEST_SETTINGS, NAGA_TEST_BARANGAYS);
    const calls: FileOnBehalfInput[] = [];
    TestBed.configureTestingModule({
      imports: [ApplicationIntake],
      providers: [
        {
          provide: StaffApplicationsApi,
          useValue: {
            fileOnBehalf: (input: FileOnBehalfInput) => {
              calls.push(input);
              return Promise.resolve({ kind: 'refused', message: 'Stopped here by the test.' });
            },
            attachDocument: () => Promise.resolve({ kind: 'done', documentId: 'DOC-1' }),
            page: () => Promise.resolve({ rows: [], nextCursor: null }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ApplicationIntake);
    const component: any = fixture.componentInstance;
    fixture.detectChanges();
    expect(component.barangays()).toEqual(NAGA_TEST_BARANGAYS);

    fillApplicant(component);
    component.next();
    component.applyingAs = 'business';
    fillBusiness(component);
    component.next();
    fillApplication(component, 'Building Permit');
    component.next();
    attachAllRequiredDocuments(component);
    component.next();
    expect(component.currentStep()).toBe('review');
    fixture.detectChanges();
    // The Review step writes it as a list does, "Brgy. X" (EV-19); the filed location keeps "Barangay X".
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(`Brgy. ${NAGA_TEST_BARANGAYS[0]}, City of Naga, Camarines Sur`);

    await component.submit();
    expect(calls.length).toBe(1);
    expect(calls[0].location).toBe(`${component.business.addressLine.trim()}, Barangay ${NAGA_TEST_BARANGAYS[0]}, City of Naga, Camarines Sur`);
    expect(calls[0].business).toMatchObject({ city: 'City of Naga', province: 'Camarines Sur' });
  });
});
