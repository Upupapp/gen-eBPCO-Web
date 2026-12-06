import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

import { Applications } from './applications';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { ApplicationStore } from '../../core/domain/application-store';
import { PermitReleaseSessionCache } from '../../core/domain/permit-release-session-cache';
import { PermitReleaseApi } from '../../core/api/permit-release.api';
import { ApplicationRecord, withProjectedFields } from '../../core/domain/application.model';
import { SAMPLE_TEST_SETTINGS, installSampleLgu, resetLgu } from '../../core/lgu/lgu-settings.testing';

const TEST_CITY = SAMPLE_TEST_SETTINGS.lgu!.name;
const TEST_PROVINCE = SAMPLE_TEST_SETTINGS.lgu!.province!.name;
const TEST_TAIL = `${TEST_CITY}, ${TEST_PROVINCE}`;

beforeEach(() => installSampleLgu());
afterEach(() => resetLgu());


/**
 * The queue-failure state, rendered.
 *
 * The store specs already prove a failed load empties the store. They cannot
 * prove the officer is TOLD, because they never render a template — and the
 * first version of this feature put the alert inside the page's `detail`
 * branch instead of its `list` branch. Every spec passed. The portal showed a
 * cleared table reading "No applications match your search" with no error
 * anywhere: "there is nothing there" in place of "we could not ask", which is
 * the one claim ADR 0001 forbids. It was found by running the app and looking
 * at it, not by the suite.
 *
 * So this asserts the alert reaches the DOM of the screen the officer is
 * actually on.
 */
describe('Applications — a failed queue load is visible on the list', () => {
  function mount(page: () => Promise<unknown>) {
    TestBed.configureTestingModule({
      imports: [Applications],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: StaffApplicationsApi, useValue: { page } },
      ],
    });
    const fixture = TestBed.createComponent(Applications);
    fixture.detectChanges();
    return fixture;
  }

  // Mounting this component compiles a ~1300-line template with a dozen child
  // components. It fits inside vitest's 5s default on an idle machine and does
  // not when other sessions are running, so these carry their own budget — a
  // guard that fails on load is not a guard.
  const MOUNT_BUDGET = 20_000;

  it('renders the error and a retry on the LIST screen, not only in the detail branch', async () => {
    const fixture = mount(() => Promise.reject(new Error('The queue is down for maintenance.')));
    await fixture.whenStable();
    // The fetch moved into QueueLoader (T-02), so the page awaits the loader
    // which awaits the API — one more promise hop than when the request was
    // made here. `whenStable` resolves before the store has been told.
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('The queue could not be loaded, so no applications are shown.');
    expect(text).toContain('The queue is down for maintenance.');

    const alerts = (fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]');
    expect(alerts.length).toBeGreaterThan(0);

    const retry = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).filter((b) => b.textContent?.includes('Try Again'));
    expect(retry.length).toBe(1);
  }, MOUNT_BUDGET);

  it('clears the seeded rows rather than showing applications that do not exist', async () => {
    // `inject` before `configureTestingModule` instantiates the module and the
    // configure call then throws — mount first, resolve the store after.
    const fixture = mount(() => Promise.reject(new Error('nope')));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(TestBed.inject(ApplicationStore).applications()).toEqual([]);
  }, MOUNT_BUDGET);

  it('renders the application no., never the internal id under it (EV-12)', async () => {
    const row = {
      id: 'SRV-1', referenceNumber: 'BP-2026-0042',
      businessId: '', businessName: '—', applicantId: '', applicant: 'Raul Villanueva',
      location: 'Barangay Sabang', permitType: 'Building Permit',
      applicationAction: 'New', officer: '—', dateSubmitted: '2026-08-01',
      dateValue: new Date('2026-08-01T00:00:00.000Z'), lifecycleStatus: 'Submitted',
      evaluationStage: 'Initial', evaluationResult: 'Pending',
      paymentStatus: 'Not Yet Available', permitReleaseStatus: 'Not Ready',
      assessedAmountCentavos: null, type: 'Building Permit',
      status: 'Under Review',
    };
    const fixture = mount(() => Promise.resolve({ rows: [row], nextCursor: null }));
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    // The reference is what an applicant quotes; the id stays out of sight
    // (routes and selection still use it).
    expect(text).toContain('BP-2026-0042');
    expect(text).not.toContain('SRV-1');
  }, MOUNT_BUDGET);

  it('shows no error when the queue loads', async () => {
    const fixture = mount(() => Promise.resolve({ rows: [], nextCursor: null }));
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).not.toContain('The queue could not be loaded');
  }, MOUNT_BUDGET);

  // Demo check 2026-11-04: a step whose team had nobody on it read "Unassigned — any member of the team can
  // take it" beside "no officer … only a super admin can act". Both now say the same.
  it('says only a super admin can act when the step\'s team has no officer, and any member can take it otherwise', async () => {
    const fixture = mount(() => Promise.resolve({ rows: [], nextCursor: null }));
    await fixture.whenStable();
    const c = fixture.componentInstance as unknown as {
      selectedRow: { set(v: unknown): void };
      teamHasNobody(): boolean;
      assignedLine(row: unknown): string;
      assignedTeam(row: unknown): { label: string; names: string } | null;
    };
    const responsibility = { step: 'Receiving', holder: 'Receiving', stage: null, awaitingApplicant: false, officers: [], team: 'receiving', assignee: null };
    const empty = { id: 'APP-1', officer: '', responsibility };
    c.selectedRow.set(empty);
    expect(c.teamHasNobody()).toBe(true);
    expect(c.assignedLine(empty)).toContain('only a super admin can act');

    const staffed = { ...empty, responsibility: { ...responsibility, officers: [{ id: 'o1', name: 'Ana Reyes' }] } };
    c.selectedRow.set(staffed);
    expect(c.teamHasNobody()).toBe(false);
    // "Unassigned" on the tile; the team and its names under a toggle (design review, 4 Nov 2026).
    expect(c.assignedLine(staffed)).toBe('Unassigned');
    expect(c.assignedTeam(staffed)).toEqual({ label: 'Receiving team (1)', names: 'Ana Reyes' });
  }, MOUNT_BUDGET);

  // Live test 2026-10-12: right after generating FP-2026-000001 the panel read
  // "Not recorded by the office" for all three, because the session cache
  // (number and date only) was read before the record that had them.
  it('shows the permit validity, official and office from the record even when this session generated it', async () => {
    const fixture = mount(() => Promise.resolve({ rows: [], nextCursor: null }));
    await fixture.whenStable();
    const c = fixture.componentInstance as unknown as {
      selectedRow: { set(v: unknown): void };
      realDetail: { set(v: unknown): void };
      permitResult(): unknown;
    };
    TestBed.inject(PermitReleaseSessionCache).recordPermit('APP-1', { permitNumber: 'FP-2026-000001', issuedDate: '2026-10-12' });
    c.selectedRow.set({ id: 'APP-1' });
    expect(c.permitResult()).toEqual({ permitNumber: 'FP-2026-000001', issuedDate: '2026-10-12' });

    c.realDetail.set({
      permit: {
        permitNumber: 'FP-2026-000001', issuedDate: '2026-10-12', scope: 'Fence', conditions: [],
        expiresOn: '2027-10-12', approvingOfficial: 'Engr. Antonio Salvador', approvingOffice: 'Office of the Building Official',
      },
    });
    expect(c.permitResult()).toEqual({
      permitNumber: 'FP-2026-000001', issuedDate: '2026-10-12', expiryDate: '2027-10-12',
      approvingOfficial: 'Engr. Antonio Salvador', approvingOffice: 'Office of the Building Official',
    });
  }, MOUNT_BUDGET);
});

/**
 * Records before eBPCO (ebpco-api migration 069): the permits imported from
 * the Municipality's register are a view of this page, never rows of the
 * working queue, and one opens as the register record it is.
 */
describe('Applications — records before eBPCO', () => {
  const MOUNT_BUDGET = 20_000;
  const mark = {
    importRef: 'IMP-2026-0001', permitNumber: 'BP-2019-0412', dateIssued: '2019-03-15',
    holderName: 'MARIA ELENA DELA CRUZ', holderId: 'h1', registerRef: 'Book 3, p. 41', linked: false,
  };
  const importedRow = {
    id: 'IMP-APP-1', referenceNumber: 'PRE-2019-000001',
    businessId: '', businessName: '—', applicantId: '', applicant: 'MARIA DELA CRUZ',
    location: `Sabang, ${TEST_TAIL}`, permitType: 'Building Permit', filedAs: 'Building Permit',
    applicationAction: 'New', officer: '—', dateSubmitted: '2019-03-14',
    dateValue: new Date('2019-03-14T16:00:00.000Z'), lifecycleStatus: 'Completed',
    evaluationStage: null, evaluationResult: null,
    paymentStatus: 'Not Yet Available', permitReleaseStatus: 'Released',
    assessedAmountCentavos: null, type: 'Building Permit', status: 'Approved', imported: mark,
  };

  function mount(inputs: Record<string, string>, calls: unknown[] = []) {
    const api = {
      page: (options: { source?: string }) => {
        calls.push(options);
        return Promise.resolve({ rows: options.source === 'imported' ? [importedRow] : [], nextCursor: null });
      },
      detail: () => Promise.resolve({
        kind: 'ok',
        detail: {
          summary: {
            id: 'IMP-APP-1', referenceNumber: 'PRE-2019-000001', permitType: 'Building Permit', applicationAction: 'New',
            lifecycleStatus: 'Completed', businessName: null, applicantName: 'MARIA DELA CRUZ', location: `Sabang, ${TEST_TAIL}`,
            submittedAt: '2019-03-14T16:00:00.000Z', assessedAmountCentavos: null, paymentVerified: false, imported: mark,
          },
          payments: [], orderOfPayment: null, applicantEmail: '', applicantMobile: null,
          applicantAddress: { street: null, barangay: null, city: null, province: null, postalCode: null },
          business: null,
          form: { imported: { orNumber: '7654321', amountPaid: 2500, row: 7 } },
          permit: { permitNumber: 'BP-2019-0412', issuedDate: '2019-03-14T16:00:00.000Z', scope: 'Two-storey house', conditions: null, expiresOn: null, approvingOfficial: 'Engr. Juan Reyes' },
          timeline: [], documents: [], evaluations: [],
        },
      }),
      listNotes: () => Promise.resolve({ kind: 'ok', notes: [] }),
    };
    TestBed.configureTestingModule({
      imports: [Applications],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: StaffApplicationsApi, useValue: api }],
    });
    const fixture = TestBed.createComponent(Applications);
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    return fixture;
  }

  const settle = async (fixture: ReturnType<typeof mount>, ms = 0) => {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, ms));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('lists imported permits under their own view, marked, with the register\'s number', async () => {
    const calls: { source?: string }[] = [];
    const fixture = mount({ source: 'imported' }, calls);
    await settle(fixture, 400);

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Records before eBPCO');
    expect(text).toContain('Imported · before eBPCO');
    expect(text).toContain('BP-2019-0412');
    expect(text).toContain('MARIA ELENA DELA CRUZ');
    expect(text).toContain('Not linked');
    // The working queue was loaded without a source (live only); the records view asked for imported ones.
    expect(calls.some((c) => c.source === 'imported')).toBe(true);
    expect(calls.filter((c) => c.source !== 'imported').every((c) => c.source === undefined)).toBe(true);
  }, MOUNT_BUDGET);

  it('opens an imported permit as a register record: no workflow, no placeholder address', async () => {
    const fixture = mount({ id: 'IMP-APP-1' });
    await settle(fixture, 50);

    const el = fixture.nativeElement as HTMLElement;
    const text = el.textContent ?? '';
    expect(text).toContain('Imported · issued before eBPCO');
    expect(text).toContain('BP-2019-0412');
    expect(text).toContain('Book 3, p. 41');
    expect(text).toContain('7654321');
    expect(text).not.toContain('Application not found');
    expect(text).not.toContain('records.ebpco.invalid');
    expect(text).not.toContain('Lifecycle Progress');
    const buttons = Array.from(el.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? '');
    expect(buttons).not.toContain('Action');
  }, MOUNT_BUDGET);
});

/**
 * The LGU's initial findings (ebpco-api 071, 4 Nov 2026), on the record: the
 * use or character of occupancy beside "Applying as", "If applicable" in place
 * of "Optional", and how many hard copies each document needs.
 */
describe('Applications — occupancy, if-applicable documents and hard copies (071)', () => {
  const MOUNT_BUDGET = 20_000;

  const row = withProjectedFields({
    id: 'APP-71', referenceNumber: 'E-BPCO-2026-000071', businessId: '', businessName: '—', applicantId: '',
    applicant: 'Rosa Dela Cruz', location: `Purok 2, Barangay Sabang, ${TEST_TAIL}`,
    permitType: 'Building Permit', applicationAction: 'New', officer: '—', dateSubmitted: '2026-11-04',
    dateValue: new Date('2026-11-04T00:00:00.000Z'), lifecycleStatus: 'Submitted', evaluationStage: 'Initial',
    evaluationResult: 'Pending', paymentStatus: 'Not Yet Available', permitReleaseStatus: 'Not Ready',
    assessedAmountCentavos: null, applyingAs: 'residential',
  } as ApplicationRecord);

  const detail = {
    summary: {
      id: 'APP-71', referenceNumber: 'E-BPCO-2026-000071', permitType: 'Building Permit', applicationAction: 'New',
      lifecycleStatus: 'Submitted', businessName: null, applicantName: 'Rosa Dela Cruz', location: row.location,
      submittedAt: '2026-11-04T00:00:00.000Z', assessedAmountCentavos: null, paymentVerified: false,
      renewsPermitNumber: null, priorPermitClaim: null, applyingAs: 'residential',
    },
    payments: [], orderOfPayment: null,
    applicantEmail: 'rosa@example.com', applicantEmailVerifiedAt: null, applicantMobile: null,
    applicantAddress: { street: null, barangay: null, city: null, province: null, postalCode: null },
    business: null,
    form: { scopeOfWork: 'Two-storey house', applyingAs: 'residential', occupancyGroup: 'A', occupancyOther: null },
    permit: null, timeline: [], documents: [], evaluations: [],
    checklist: [
      {
        code: 'bpnc-fire-safety-clearance', label: 'Fire Safety Evaluation Clearance', required: true,
        stage: 'Fire Safety', hardCopies: 1, hardCopyNote: `The BFP requires a hard copy. Submit it at the ${TEST_CITY} Fire Station.`,
      },
      { code: 'bpnc-road-clearance', label: 'Road Clearance', required: false, stage: 'OBO', hardCopies: 0, hardCopyNote: null },
    ],
  };

  async function openDocuments() {
    TestBed.configureTestingModule({
      imports: [Applications],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: StaffApplicationsApi,
          useValue: {
            page: () => Promise.resolve({ rows: [row], nextCursor: null }),
            detail: () => Promise.resolve({ kind: 'ok', detail }),
            listNotes: () => Promise.resolve({ kind: 'ok', notes: [] }),
          },
        },
      ],
    });
    // Opened the way a link opens it: by id, once the queue holds the row.
    const fixture = TestBed.createComponent(Applications);
    fixture.componentRef.setInput('id', 'APP-71');
    fixture.detectChanges();
    await fixture.whenStable();
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const c = fixture.componentInstance as unknown as {
      detailTab: { set(v: string): void };
      documentRows(): { label: string; hardCopies: { text: string; note: string | null } }[];
    };
    c.detailTab.set('documents');
    fixture.detectChanges();
    return { fixture, c };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('says how many hard copies each document needs, from the application’s own checklist', async () => {
    const { c } = await openDocuments();
    expect(c.documentRows().map((r) => [r.label, r.hardCopies.text, r.hardCopies.note])).toEqual([
      ['Fire Safety Evaluation Clearance', 'Hard copies: 1', `The BFP requires a hard copy. Submit it at the ${TEST_CITY} Fire Station.`],
      ['Road Clearance', 'Online only, no hard copy', null],
    ]);
  }, MOUNT_BUDGET);

  it('shows the occupancy beside "Applying as", "If applicable" for a document not required, and the hard copies', async () => {
    const { fixture } = await openDocuments();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="detail-occupancy"]')?.textContent).toContain('Group A — Residential, Dwellings');
    const badges = [...el.querySelectorAll('.badge-req')].map((b) => b.textContent?.trim());
    expect(badges).toEqual(['Required', 'If applicable']);
    const copies = [...el.querySelectorAll('[data-testid="doc-hard-copies"]')].map((d) => d.textContent?.trim());
    // Online only prints nothing on the row (design review, 4 Nov 2026): only the BFP's copy shows.
    expect(copies).toEqual(['Hard copies: 1']);
    expect(el.textContent).toContain(`Submit it at the ${TEST_CITY} Fire Station.`);
  }, MOUNT_BUDGET);
});

/**
 * The generate-permit form (backend 655acc6): the server fills a permit's
 * expiry from its type when none is sent, so the date is optional, prefilled
 * with the type's own validity (none for a Certificate of Occupancy), and an
 * empty one is not sent at all.
 */
describe('Applications — generate permit: Valid until is optional', () => {
  const MOUNT_BUDGET = 20_000;

  type Testable = {
    selectedRow: { set(v: unknown): void };
    canGeneratePermit: () => boolean;
    openGeneratePermitModal(): void;
    confirmGeneratePermit(): Promise<void>;
    generatePermitScope: string;
    generatePermitExpiresOn: string;
    generatePermitApprovingOfficial: string;
    generatePermitApprovingOffice: string;
    generatePermitError(): string;
  };

  function mount(sent: Record<string, unknown>[]) {
    TestBed.configureTestingModule({
      imports: [Applications],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: StaffApplicationsApi,
          useValue: {
            page: () => Promise.resolve({ rows: [], nextCursor: null }),
            detail: () => Promise.resolve({ kind: 'failed', message: 'not in this test' }),
          },
        },
        {
          provide: PermitReleaseApi,
          useValue: {
            generatePermit: async (_id: string, input: Record<string, unknown>) => {
              sent.push(input);
              return { kind: 'done', permitNumber: 'CO-2026-000001', issuedDate: '2026-11-04', lifecycleStatus: 'Permit Generated' };
            },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(Applications);
    fixture.detectChanges();
    const c = fixture.componentInstance as unknown as Testable;
    c.canGeneratePermit = () => true;
    return c;
  }

  it('prefills nothing for a Certificate of Occupancy, and sends no date when it is empty', async () => {
    const sent: Record<string, unknown>[] = [];
    const c = mount(sent);
    c.selectedRow.set({ id: 'APP-9', permitType: 'Certificate of Occupancy' });
    c.openGeneratePermitModal();
    expect(c.generatePermitExpiresOn).toBe('');

    c.generatePermitScope = 'Occupancy of a two-storey residence';
    c.generatePermitApprovingOfficial = 'Engr. Antonio Salvador';
    c.generatePermitApprovingOffice = 'Office of the Building Official';
    await c.confirmGeneratePermit();

    expect(c.generatePermitError()).toBe('');
    expect(sent.length).toBe(1);
    expect('expiresOn' in sent[0]).toBe(false);
  }, MOUNT_BUDGET);

  it('prefills a Demolition Permit with six months', () => {
    const c = mount([]);
    c.selectedRow.set({ id: 'APP-8', permitType: 'Demolition Permit' });
    c.openGeneratePermitModal();
    const months = (Date.parse(c.generatePermitExpiresOn) - Date.now()) / (30.4 * 24 * 60 * 60 * 1000);
    expect(Math.round(months)).toBe(6);
  }, MOUNT_BUDGET);
});
