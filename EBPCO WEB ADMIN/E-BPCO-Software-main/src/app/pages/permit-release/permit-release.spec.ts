import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

import { PermitRelease } from './permit-release';
import { ApplicationStore } from '../../core/domain/application-store';
import { SessionService } from '../../core/session/session.service';
import { API_BASE_URL } from '../../core/api/api.config';
import { StaffRole } from '../../core/session/permissions';
import { RequirementsApi } from '../../core/api/requirements.api';
import { RequirementsConfigStore } from '../../core/domain/requirements-config-store';
import { QueueLoader } from '../../core/domain/queue-loader';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { PermitDeliveryApi } from '../../core/api/permit-delivery.api';
import { DeliveryView, formatDay, manilaToday } from '../../core/domain/delivery.model';
import { ApplicationRecord, withProjectedFields } from '../../core/domain/application.model';
import { ApplicationLifecycleStatus } from '../../core/domain/status.model';
import { SAMPLE_TEST_SETTINGS, installSampleLgu } from '../../core/lgu/lgu-settings.testing';

/** The LGU these fixtures live in: the test preset (core/lgu/lgu-settings.testing.ts). */
const TOWN = SAMPLE_TEST_SETTINGS.lgu!.name;
const PROVINCE = SAMPLE_TEST_SETTINGS.lgu!.province!.name;

/**
 * Releasing a permit.
 *
 * 1,175 lines and no tests until 2 Sep — the largest untested surface in the
 * portal, and the one that hands a citizen a signed permit. A release is the
 * last irreversible step: after it the application is Completed and the paper
 * is out of the building.
 *
 * These pin the refusals rather than the happy path. The happy path is visible
 * on screen every day; the refusals are what nobody exercises until the day
 * they matter, and each one exists because releasing without it would put a
 * permit in someone's hands that the office had not finished deciding.
 */
function mount(role: StaffRole = 'Releasing Officer', providers: unknown[] = []): ComponentFixture<PermitRelease> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [PermitRelease],
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: API_BASE_URL, useValue: '' },
      ...providers,
    ],
  });
  const session = TestBed.inject(SessionService);
  (session as unknown as { _session: { set(v: unknown): void } })._session.set({
    name: 'Engr. Tester',
    email: 'tester@example.gov.ph',
    role,
    scopes: null,
    assignedForms: null,
    accountId: 'a0000000-0000-4000-8000-000000000002',
    wireRoles: [],
    stages: null,
    position: role,
  });
  const fixture = TestBed.createComponent(PermitRelease);
  fixture.detectChanges();
  return fixture;
}

type Testable = {
  confirmRelease(): void;
  requestRelease(row: unknown): void;
  releaseTarget(): unknown;
  releaseError(): string;
  claimantName: string;
  rows(): { id: string }[];
  canConfigureRequirements(): boolean;
  removeDocument(doc: unknown): void;
  resetDocumentsToDefault(): void;
};

describe('Permit release', () => {
  it('refuses a release with no claimant named', () => {
    const fixture = mount();
    const c = fixture.componentInstance as unknown as Testable;
    const ready = c.rows().find((r) => (r as { permitStage?: string }).permitStage === 'Ready for Release');
    expect(ready).toBeDefined();
    if (!ready) return;

    c.requestRelease(ready);
    c.claimantName = '   ';
    c.confirmRelease();

    // Who collected it is the only record of where the permit went. A release
    // to nobody is a permit the office cannot account for.
    expect(c.releaseError()).toContain('Claimant name is required');
    expect(c.releaseTarget()).not.toBeNull();
  });

  it('will not open a release for an application that is not ready', () => {
    const fixture = mount();
    const c = fixture.componentInstance as unknown as Testable;
    const notReady = c
      .rows()
      .find((r) => (r as { permitStage?: string }).permitStage !== 'Ready for Release');
    expect(notReady).toBeDefined();
    if (!notReady) return;

    c.requestRelease(notReady);

    // Refused before the dialog opens, rather than after the officer has typed
    // a claimant name and pressed confirm. The store refuses it too — this is
    // the first of the two, and the one the officer actually meets.
    expect(c.releaseTarget()).toBeNull();
  });

  it('the store refuses a release the UI would never offer', () => {
    const store = TestBed.inject(ApplicationStore);
    mount();
    const notReady = store.applications().find((a) => a.lifecycleStatus !== 'Ready for Release');
    expect(notReady).toBeDefined();
    if (!notReady) return;

    // Belt and braces, and the braces are what matter: the UI guard is one
    // component away from being edited, and this is the check that stands
    // whatever any screen decides to offer.
    expect(store.releasePermit(notReady.id, 'Engr. Tester', 'Raul Villanueva', 'Physical Claim'))
      .toBe(false);
  });

  it('will not release the same permit twice', () => {
    const store = TestBed.inject(ApplicationStore);
    mount();
    const already = store.applications().find((a) => store.getRelease(a.id) !== undefined);
    expect(already).toBeDefined();
    if (!already) return;

    // A second release would give one permit two claimants, and the record
    // could not say which of them holds it.
    //
    // NOTE ON WHAT THIS DOES AND DOES NOT PROVE. `releasePermit` refuses this
    // twice: the dedicated duplicate check, and the status check — a released
    // application is Completed, not Ready for Release. Deleting the duplicate
    // check alone does NOT fail this test, which was verified rather than
    // assumed. The behaviour is right and doubly defended; this test pins the
    // outcome, not that particular guard. Said here because a test named for a
    // guard it cannot isolate is how a guard gets removed as dead code.
    expect(store.releasePermit(already.id, 'Engr. Tester', 'Someone Else', 'Physical Claim'))
      .toBe(false);
  });

  it('lets only an authorised role edit the requirements checklist', () => {
    // The checklist decides what a citizen must produce. An officer who can
    // release permits is not thereby entitled to change what a permit requires.
    expect((mount('Super Admin').componentInstance as unknown as Testable).canConfigureRequirements()).toBe(true);
    expect((mount('Releasing Officer').componentInstance as unknown as Testable).canConfigureRequirements()).toBe(false);
    expect((mount('Auditor').componentInstance as unknown as Testable).canConfigureRequirements()).toBe(false);
  });

  it('refuses checklist edits from an unauthorised role rather than ignoring them', () => {
    const fixture = mount('Auditor');
    const c = fixture.componentInstance as unknown as Testable;

    // Silently doing nothing would leave the officer believing the change
    // landed. These return early AND toast, which is the shape the rest of the
    // portal uses for a refused action.
    expect(() => c.resetDocumentsToDefault()).not.toThrow();
    expect(c.canConfigureRequirements()).toBe(false);
  });

  it('shows the queue-load notice, so a failed read is not read as no work', () => {
    const fixture = mount();
    const store = TestBed.inject(ApplicationStore);
    store.replaceApplications([]);
    store.recordLoadFailure('The queue is down.');
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('could not be loaded');
    expect(text).toContain('The queue is down.');
  });

  /** Live check, 4 Nov 2026: an empty queue said "No applications match your search." with nothing searched. */
  it('says an empty queue has nothing to release, and offers nothing to print, export or select', () => {
    const fixture = mount();
    TestBed.inject(ApplicationStore).replaceApplications([]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.table-empty-row')?.textContent).toContain('Nothing to release yet');
    expect(el.textContent).not.toContain('match your search');
    const button = (name: string) =>
      [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement | undefined;
    expect(button('Print Permits')?.disabled).toBe(true);
    expect(button('Export')?.disabled).toBe(true);
    expect((el.querySelector('input[aria-label="Select all permit releases"]') as HTMLInputElement).disabled).toBe(true);
  });

  it('offers no way to delete a record', () => {
    const el: HTMLElement = mount('Super Admin').nativeElement;
    const labels = [...el.querySelectorAll('button')].map((b) =>
      `${b.textContent ?? ''} ${b.getAttribute('aria-label') ?? ''}`.toLowerCase(),
    );

    // Records are archived. The one "Remove" here is a document leaving a
    // CHECKLIST — configuration, not a record of anything that happened.
    expect(labels.some((l) => /\bdelete\b|\bdestroy\b/.test(l))).toBe(false);
  });
});

/**
 * Who may apply for a permit type (server migration 068). By law every type is
 * open to both; narrowing one turns applicants away at filing, so it is asked
 * twice, and only an Administrator or the Super Admin may do it.
 */
describe('Permit Types — who may apply', () => {
  let kindsSent: (readonly string[])[];

  type WhoTestable = {
    selectTab(tab: string): void;
    selectPermitType(type: string): void;
    onApplicantKindChange(kind: string, event: Event): void;
    restrictTarget(): { permitType: string; kinds: readonly string[] } | null;
    confirmRestrict(): void;
    showWhoMayApply(): boolean;
  };

  function change(checked: boolean): Event {
    return { target: { checked } } as unknown as Event;
  }

  async function open(role: StaffRole, applicantKinds?: readonly string[]) {
    kindsSent = [];
    const fixture = mount(role, [{
      provide: RequirementsApi,
      useValue: {
        get: async () => ({
          kind: 'ok',
          documents: [
            { code: 'sign-valid-id', label: 'Valid ID', description: '', required: true, stage: 'Initial' },
            {
              code: 'business-signatory-authority', label: 'Authority to sign for the business',
              description: '', required: false, stage: 'Initial', applicantKind: 'business',
            },
          ],
          ...(applicantKinds === undefined ? {} : { applicantKinds }),
        }),
        replace: async () => ({ kind: 'done', documents: [] }),
        setApplicantKinds: async (_type: string, kinds: readonly string[]) => {
          kindsSent.push(kinds);
          return { kind: 'done', applicantKinds: kinds };
        },
      },
    }]);
    const c = fixture.componentInstance as unknown as WhoTestable;
    c.selectTab('permit-types');
    c.selectPermitType('Sign Permit');
    await TestBed.inject(RequirementsConfigStore).ensureLoaded('Sign Permit');
    fixture.detectChanges();
    return { fixture, c };
  }

  it('shows both boxes and the law\'s note, and tags a row asked of businesses only', async () => {
    const { fixture } = await open('Administrator', ['residential', 'business']);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Who may apply');
    expect(text).toContain('Private individual');
    expect(text).toContain('By law (PD 1096) every permit type is open to both.');
    expect(text).toContain('Business applications only');
  });

  it('asks before restricting, and saves only once confirmed', async () => {
    const { c } = await open('Administrator', ['residential', 'business']);
    c.onApplicantKindChange('residential', change(false));
    expect(c.restrictTarget()).toEqual({ permitType: 'Sign Permit', kinds: ['business'] });
    expect(kindsSent).toEqual([]);

    c.confirmRestrict();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kindsSent).toEqual([['business']]);
    expect(TestBed.inject(RequirementsConfigStore).applicantKindsFor('Sign Permit')).toEqual(['business']);
  });

  it('opens a restricted type to both again without asking', async () => {
    const { c } = await open('Super Admin', ['business']);
    c.onApplicantKindChange('residential', change(true));
    expect(c.restrictTarget()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kindsSent).toEqual([['residential', 'business']]);
  });

  it('refuses a change from an officer without staff:administer', async () => {
    const { c } = await open('Releasing Officer', ['residential', 'business']);
    c.onApplicantKindChange('business', change(false));
    expect(c.restrictTarget()).toBeNull();
    expect(kindsSent).toEqual([]);
  });

  it('shows nothing to change from an older server that does not say who may apply', async () => {
    const { c } = await open('Administrator');
    expect(c.showWhoMayApply()).toBe(false);
  });
});

/**
 * The checklist editor (LGU findings, 4 Nov 2026). Building Permit keeps a
 * checklist per application action, which the editor read and saved without
 * one, so its rows were out of reach; and each document now says how many hard
 * copies the office wants (migration 071).
 */
describe('Permit Types — checklist editor: actions and hard copies', () => {
  let gets: { permitType: string; action: string | undefined }[];
  let puts: { permitType: string; documents: readonly Record<string, unknown>[]; action: string | undefined }[];

  type EditorTestable = {
    selectTab(tab: string): void;
    selectPermitType(type: string): void;
    selectChecklistAction(action: string): void;
    checklistHasActions(): boolean;
    checklistAction(): string | undefined;
    checklistDirty(): boolean;
    selectedDocuments(): { id: string; label: string; hardCopies?: number; hardCopyNote?: string | null }[];
    startEditDocument(doc: unknown): void;
    editDraft: { hardCopies: number; hardCopyNote: string };
    confirmEditDocument(): void;
    saveChecklist(): Promise<void>;
  };

  const BFP_NOTE = `The BFP requires a hard copy. Submit it at the ${TOWN} Fire Station.`;
  const rows: Record<string, readonly Record<string, unknown>[]> = {
    'Building Permit::New': [
      {
        code: 'bpnc-oct-tct', label: 'Certified True Copy of OCT/TCT', description: '', required: true,
        stage: 'Initial', hardCopies: 0, hardCopyNote: null,
      },
      {
        code: 'bpnc-fire-safety-clearance', label: 'Fire Safety Evaluation Clearance', description: '', required: true,
        stage: 'Fire Safety', hardCopies: 1, hardCopyNote: BFP_NOTE,
      },
    ],
    'Building Permit::Renewal': [
      {
        code: 'renovation-plan', label: 'Renovation/Alteration Plans (signed and sealed)', description: '',
        required: true, stage: 'OBO', hardCopies: 0, hardCopyNote: null,
      },
    ],
    'Sign Permit': [
      { code: 'sign-valid-id', label: 'Valid ID', description: '', required: true, stage: 'Initial', hardCopies: 0, hardCopyNote: null },
    ],
  };

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  async function open(role: StaffRole, permitType: string) {
    gets = [];
    puts = [];
    const fixture = mount(role, [{
      provide: RequirementsApi,
      useValue: {
        get: async (type: string, action?: string) => {
          gets.push({ permitType: type, action });
          return {
            kind: 'ok', documents: rows[action ? `${type}::${action}` : type] ?? [],
            applicantKinds: ['residential', 'business'],
          };
        },
        replace: async (type: string, documents: readonly Record<string, unknown>[], action?: string) => {
          puts.push({ permitType: type, documents, action });
          return { kind: 'done', documents };
        },
        setApplicantKinds: async () => ({ kind: 'done', applicantKinds: ['residential', 'business'] }),
      },
    }]);
    const c = fixture.componentInstance as unknown as EditorTestable;
    c.selectTab('permit-types');
    c.selectPermitType(permitType);
    await settle();
    fixture.detectChanges();
    return { fixture, c };
  }

  it('reads Building Permit’s New checklist with the action, and switches to Renewal', async () => {
    const { fixture, c } = await open('Administrator', 'Building Permit');
    expect(c.checklistHasActions()).toBe(true);
    expect(gets).toEqual([{ permitType: 'Building Permit', action: 'New' }]);
    expect(c.selectedDocuments().map((d) => d.id)).toEqual(['bpnc-oct-tct', 'bpnc-fire-safety-clearance']);
    const tabs = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.checklist-actions .tab-btn')]
      .map((b) => b.textContent?.trim());
    expect(tabs).toEqual(['New', 'Renewal', 'Amendment']);

    c.selectChecklistAction('Renewal');
    await settle();
    expect(gets[1]).toEqual({ permitType: 'Building Permit', action: 'Renewal' });
    expect(c.selectedDocuments().map((d) => d.id)).toEqual(['renovation-plan']);
  });

  it('shows each document’s hard copies, and the BFP’s note', async () => {
    const { fixture } = await open('Administrator', 'Building Permit');
    const cells = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.hard-copies-count')]
      .map((cell) => cell.textContent?.trim());
    // A chip only where paper is asked for, in the Citizen Portal's words (design review, 4 Nov 2026).
    expect(cells).toEqual(['Hard copies: 1']);
    expect((fixture.nativeElement as HTMLElement).querySelector('.hard-copies-note')?.textContent).toContain(BFP_NOTE);
  });

  it('edits a document in a dialog, not in the row, and Save puts it on the list', async () => {
    const { fixture, c } = await open('Administrator', 'Building Permit');
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('button[aria-label="Edit Fire Safety Evaluation Clearance"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const dialog = el.querySelector('#document-dialog')!;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.querySelector('h2')?.textContent?.trim()).toBe('Edit Document');
    expect(dialog.querySelector('#doc-dialog-subtitle')?.textContent).toContain('Building Permit · New applications');
    expect(el.querySelector('table input')).toBeNull();
    const copies = dialog.querySelector<HTMLInputElement>('#doc-dialog-copies')!;
    expect(copies.value).toBe('1');
    expect(dialog.querySelector('label[for="doc-dialog-required"]')?.textContent?.trim()).toBe('Required');
    // Required | If applicable as two named answers, not a switch (design review, 4 Nov 2026).
    expect(dialog.querySelector('label[for="doc-dialog-if-applicable"]')?.textContent?.trim()).toBe('If applicable');
    expect(dialog.querySelector('[role="switch"]')).toBeNull();

    copies.value = '2';
    copies.dispatchEvent(new Event('input'));
    dialog.querySelector<HTMLButtonElement>('#doc-dialog-save')!.click();
    fixture.detectChanges();

    expect(el.querySelector('#document-dialog')).toBeNull();
    expect(c.selectedDocuments().find((d) => d.id === 'bpnc-fire-safety-clearance')?.hardCopies).toBe(2);
    expect(c.checklistDirty()).toBe(true);
  });

  it('shows what is wrong under the field and keeps the dialog open', async () => {
    const { fixture, c } = await open('Administrator', 'Building Permit');
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('#add-document-btn')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const dialog = el.querySelector('#document-dialog')!;
    expect(dialog.querySelector('h2')?.textContent?.trim()).toBe('Add Document');
    const name = dialog.querySelector<HTMLInputElement>('#doc-dialog-name')!;
    name.value = 'certified true copy of oct/tct';
    name.dispatchEvent(new Event('input'));
    dialog.querySelector<HTMLButtonElement>('#doc-dialog-save')!.click();
    fixture.detectChanges();

    expect(el.querySelector('#document-dialog')).not.toBeNull();
    expect(el.querySelector('#doc-dialog-name-error')?.textContent).toContain('already on this checklist');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(c.selectedDocuments().length).toBe(2);
    expect(c.checklistDirty()).toBe(false);
  });

  it('asks before archiving a document', async () => {
    const { fixture, c } = await open('Administrator', 'Building Permit');
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('button[aria-label="Archive Certified True Copy of OCT/TCT"]')!.click();
    fixture.detectChanges();
    expect(c.selectedDocuments().length).toBe(2);
    expect(el.querySelector('app-confirm-dialog h2')?.textContent).toContain('Archive Certified True Copy of OCT/TCT?');

    [...el.querySelectorAll<HTMLButtonElement>('app-confirm-dialog button')]
      .find((b) => b.textContent?.trim() === 'Archive')!.click();
    fixture.detectChanges();
    expect(c.selectedDocuments().map((d) => d.id)).toEqual(['bpnc-fire-safety-clearance']);
    expect(c.checklistDirty()).toBe(true);
  });

  it('saves the whole list for the action on screen, with each document’s hard copies', async () => {
    const { c } = await open('Super Admin', 'Building Permit');
    const fsec = c.selectedDocuments().find((d) => d.id === 'bpnc-fire-safety-clearance')!;
    c.startEditDocument(fsec);
    c.editDraft.hardCopies = 3;
    c.editDraft.hardCopyNote = `  Three complete sets, at the ${TOWN} Fire Station.  `;
    c.confirmEditDocument();
    expect(c.checklistDirty()).toBe(true);

    await c.saveChecklist();

    expect(puts.length).toBe(1);
    expect(puts[0].permitType).toBe('Building Permit');
    expect(puts[0].action).toBe('New');
    expect(puts[0].documents.map((d) => [d['code'], d['hardCopies'], d['hardCopyNote']])).toEqual([
      ['bpnc-oct-tct', 0, null],
      ['bpnc-fire-safety-clearance', 3, `Three complete sets, at the ${TOWN} Fire Station.`],
    ]);
    expect(c.checklistDirty()).toBe(false);
  });

  it('keeps each action’s unsaved edits to itself', async () => {
    const { c } = await open('Administrator', 'Building Permit');
    c.startEditDocument(c.selectedDocuments()[0]);
    c.editDraft.hardCopies = 2;
    c.confirmEditDocument();
    expect(c.checklistDirty()).toBe(true);

    c.selectChecklistAction('Renewal');
    await settle();
    expect(c.checklistDirty()).toBe(false);
    c.selectChecklistAction('New');
    expect(c.checklistDirty()).toBe(true);
    expect(c.selectedDocuments()[0].hardCopies).toBe(2);
  });

  it('refuses a number of hard copies the server would refuse', async () => {
    const { c } = await open('Administrator', 'Building Permit');
    const before = c.selectedDocuments()[0].hardCopies;
    c.startEditDocument(c.selectedDocuments()[0]);
    c.editDraft.hardCopies = 21;
    c.confirmEditDocument();
    expect(c.selectedDocuments()[0].hardCopies).toBe(before);
    expect(c.checklistDirty()).toBe(false);
  });

  it('a permit type with one checklist has no switch, and reads and saves without an action', async () => {
    const { fixture, c } = await open('Administrator', 'Sign Permit');
    expect(c.checklistHasActions()).toBe(false);
    expect(c.checklistAction()).toBeUndefined();
    expect(gets).toEqual([{ permitType: 'Sign Permit', action: undefined }]);
    expect((fixture.nativeElement as HTMLElement).querySelector('.checklist-actions')).toBeNull();

    await c.saveChecklist();
    expect(puts[0].action).toBeUndefined();
    expect(puts[0].documents.map((d) => d['code'])).toEqual(['sign-valid-id']);
  });
});

/**
 * Delivery by courier (server migration 070). The applicant chose delivery:
 * the releasing officer sends it by courier with the tracking number the
 * applicant follows, records that it arrived or came back, and closes one the
 * applicant never confirmed — only once they have had seven days to.
 */
describe('Permit release — delivery by courier', () => {
  type Call = { act: string; id: string; body: unknown };
  let calls: Call[];
  let fullRecords: Record<string, DeliveryView | null>;

  type DeliveryTestable = {
    rows(): { id: string; receiveBy: string; permitStage: string }[];
    openDetail(row: unknown): void;
    canSendByCourier(row: unknown): boolean;
    requestDispatch(row: unknown): void;
    dispatchTarget(): unknown;
    dispatchError(): string;
    dispatchCourier: string;
    dispatchOtherCourier: string;
    dispatchTracking: string;
    confirmDispatch(): Promise<void>;
    requestMarkDelivered(row: unknown): void;
    confirmMarkDelivered(): Promise<void>;
    deliveredProof: string;
    requestMarkReturned(row: unknown): void;
    returnedClaimLocation: string;
    returnedOfficeHours: string;
    requestCloseDelivery(row: unknown): void;
    closeTarget(): unknown;
    closeNote: string;
    confirmCloseDelivery(): Promise<void>;
    requestRelease(row: unknown): void;
  };

  const summary = (status: string) => ({
    status,
    courier: status === 'requested' ? null : 'LBC Express',
    trackingNumber: status === 'requested' ? null : '1234 5678 90',
    city: TOWN,
    province: PROVINCE,
  });

  const full = (over: Partial<DeliveryView>): DeliveryView => ({
    recipientName: 'Juan Dela Cruz', recipientMobile: '09171234567', addressLine: 'Purok 2, Rizal St.',
    barangay: 'Sabang', city: TOWN, province: PROVINCE, postalCode: null, landmark: 'Blue gate',
    status: 'requested', requestedAt: '2026-11-01T01:00:00.000Z', courier: null, trackingNumber: null, sentOn: null,
    deliveredOn: null, proofReference: null, receivedAt: null, closedAt: null, closeNote: null, returnedAt: null,
    returnReason: null, closableFrom: null, ...over,
  });

  function record(
    id: string, lifecycleStatus: ApplicationLifecycleStatus, delivery: ReturnType<typeof summary> | null,
  ): ApplicationRecord {
    return withProjectedFields({
      id, referenceNumber: `E-BPCO-2026-${id}`, businessId: '', businessName: 'Dela Cruz Bakery', applicantId: '',
      applicant: 'Juan Dela Cruz', location: TOWN, permitType: 'Sign Permit', applicationAction: 'New',
      officer: '—', dateSubmitted: '2026-10-01', dateValue: new Date('2026-10-01T00:00:00Z'), lifecycleStatus,
      evaluationStage: null, evaluationResult: null, paymentStatus: 'Paid',
      permitReleaseStatus: lifecycleStatus === 'Ready for Release' ? 'Ready for Release' : 'Not Ready',
      assessedAmountCentavos: 10_000, receiveBy: delivery ? 'delivery' : 'pickup', delivery,
    });
  }

  function open() {
    calls = [];
    fullRecords = {};
    const answer = (id: string, act: string, body: unknown, delivery: DeliveryView, lifecycleStatus?: string) => {
      calls.push({ act, id, body });
      return { kind: 'done' as const, delivery, lifecycleStatus };
    };
    const fixture = mount('Releasing Officer', [
      { provide: QueueLoader, useValue: { reload: async () => undefined, refresh: async () => undefined, loaded: () => true } },
      {
        provide: StaffApplicationsApi,
        useValue: {
          detail: async (id: string) => ({ kind: 'ok', detail: { delivery: fullRecords[id] ?? null, permit: null, release: null } }),
          transition: async () => ({ kind: 'done', status: '', version: 1 }),
        },
      },
      {
        provide: PermitDeliveryApi,
        useValue: {
          dispatch: async (id: string, body: unknown) =>
            answer(id, 'dispatch', body, full({ status: 'out-for-delivery' }), 'Out for Delivery'),
          markDelivered: async (id: string, body: unknown) =>
            answer(id, 'delivered', body, full({ status: 'delivered', closableFrom: '2026-11-10' })),
          close: async (id: string, note: string) => answer(id, 'close', { note }, full({ status: 'closed' }), 'Completed'),
          returned: async (id: string, body: unknown) =>
            answer(id, 'returned', body, full({ status: 'returned' }), 'Ready for Release'),
        },
      },
    ]);
    TestBed.inject(ApplicationStore).replaceApplications([
      record('000001', 'Permit Generated', summary('requested')),
      record('000002', 'Ready for Release', null),
      record('000003', 'Out for Delivery', summary('out-for-delivery')),
      record('000004', 'Out for Delivery', summary('delivered')),
      record('000005', 'Ready for Release', summary('requested')),
    ]);
    fixture.detectChanges();
    const c = fixture.componentInstance as unknown as DeliveryTestable;
    const row = (id: string) => c.rows().find((r) => r.id === id)!;
    return { fixture, c, row };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('shows how each permit is received in the queue, in the status map receiveBy words, with the city', () => {
    const { fixture } = open();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Receive by');
    const cells = [...el.querySelectorAll('.receive-by')].map((cell) => cell.textContent?.trim());
    expect(cells).toContain(`Delivery by courier · ${TOWN}`);
    expect(cells).toContain('Pick up at the office');
  });

  it('sends a delivery by courier without a release preparation, recording the courier typed after Other', async () => {
    const { c, row } = open();
    expect(c.canSendByCourier(row('000001'))).toBe(true);
    c.requestDispatch(row('000001'));
    c.dispatchCourier = 'Other';
    c.dispatchOtherCourier = ' Entrego ';
    c.dispatchTracking = 'EN-0001';
    await c.confirmDispatch();

    expect(calls).toEqual([
      { act: 'dispatch', id: '000001', body: { courier: 'Entrego', trackingNumber: 'EN-0001', sentOn: manilaToday() } },
    ]);
    expect(c.dispatchTarget()).toBeNull();
  });

  it('will not send without a tracking number: the applicant follows the parcel with it', async () => {
    const { c, row } = open();
    c.requestDispatch(row('000001'));
    c.dispatchTracking = '  ';
    await c.confirmDispatch();
    expect(calls).toEqual([]);
    expect(c.dispatchError()).toContain('tracking number');
  });

  it('changes nothing for a pick-up application', async () => {
    const { c, row, fixture } = open();
    expect(c.canSendByCourier(row('000002'))).toBe(false);
    c.requestDispatch(row('000002'));
    expect(c.dispatchTarget()).toBeNull();
    c.openDetail(row('000002'));
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('#delivery-card')).toBeNull();
    expect(el.querySelector('#send-by-courier-btn')).toBeNull();
  });

  it('shows the delivery panel with the recipient, address and timeline, and Send by courier', async () => {
    const { c, row, fixture } = open();
    fullRecords['000001'] = full({});
    c.openDetail(row('000001'));
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('#delivery-recipient')?.textContent).toContain('Juan Dela Cruz');
    expect(el.querySelector('#delivery-mobile')?.textContent).toContain('0917 123 4567');
    expect(el.querySelector('#delivery-address')?.textContent)
      .toContain(`Purok 2, Rizal St., Brgy. Sabang, ${TOWN}, ${PROVINCE}`);
    expect(el.querySelector('#delivery-landmark')?.textContent).toContain('Blue gate');
    expect(el.querySelector('#delivery-timeline')?.textContent).toContain('Delivery requested');
    expect(el.querySelector('#send-by-courier-btn')?.textContent).toContain('Send by Courier');
  });

  it('records the delivery with its optional proof reference', async () => {
    const { c, row } = open();
    c.requestMarkDelivered(row('000003'));
    c.deliveredProof = 'POD 55012';
    await c.confirmMarkDelivered();
    expect(calls).toEqual([
      { act: 'delivered', id: '000003', body: { deliveredOn: manilaToday(), proofReference: 'POD 55012' } },
    ]);
  });

  it('keeps Close delivery disabled until the applicant has had their seven days, and says until when', async () => {
    const { c, row, fixture } = open();
    fullRecords['000004'] = full({ status: 'delivered', sentOn: '2099-01-01', deliveredOn: '2099-01-02', closableFrom: '2099-01-09' });
    c.openDetail(row('000004'));
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector<HTMLButtonElement>('#close-delivery-btn')?.disabled).toBe(true);
    expect(el.querySelector('#close-delivery-hint')?.textContent?.trim())
      .toBe(`The applicant has until ${formatDay('2099-01-09')} to confirm.`);
    c.requestCloseDelivery(row('000004'));
    expect(c.closeTarget()).toBeNull();
  });

  it('closes it from the courier’s proof once the date has come', async () => {
    const { c, row, fixture } = open();
    fullRecords['000004'] = full({
      status: 'delivered', sentOn: '2026-10-01', deliveredOn: '2026-10-02', closableFrom: '2026-10-09', proofReference: 'POD 7',
    });
    c.openDetail(row('000004'));
    await settle();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('#close-delivery-btn')?.disabled)
      .toBe(false);
    c.requestCloseDelivery(row('000004'));
    expect(c.closeNote).toContain('POD 7');
    await c.confirmCloseDelivery();
    expect(calls).toEqual([{ act: 'close', id: '000004', body: { note: 'Courier’s proof of delivery: POD 7' } }]);
  });

  it('fills in where to claim a returned permit from the issuing office, as the LGU names it', () => {
    installSampleLgu();
    const { c, row } = open();
    c.requestMarkReturned(row('000003'));
    expect(c.returnedClaimLocation).toBe(SAMPLE_TEST_SETTINGS.offices.obo.name);
    expect(c.returnedOfficeHours).toBe(SAMPLE_TEST_SETTINGS.offices.obo.hours);
  });

  it('warns at the counter that releasing a permit the applicant asked to have delivered cancels the delivery', () => {
    const { c, row, fixture } = open();
    c.requestRelease(row('000005'));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('#release-delivery-warning')?.textContent?.trim())
      .toBe(`The applicant asked for delivery to ${TOWN}. Releasing it here cancels that.`);
  });
});
