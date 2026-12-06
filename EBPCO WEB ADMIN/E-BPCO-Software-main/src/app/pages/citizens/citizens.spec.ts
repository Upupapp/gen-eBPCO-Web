import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { Citizens } from './citizens';
import { LiveRefresh } from '../../core/session/live-refresh';
import { SessionService } from '../../core/session/session.service';
import { CitizenDetail, CitizenRow, CitizenVerification } from '../../core/api/staff-citizens.api';
import { SAMPLE_TEST_SETTINGS, installSampleLgu, resetLgu } from '../../core/lgu/lgu-settings.testing';

const TEST_CITY = SAMPLE_TEST_SETTINGS.lgu!.name;
const TEST_PROVINCE = SAMPLE_TEST_SETTINGS.lgu!.province!.name;
const TEST_ZIP = SAMPLE_TEST_SETTINGS.contact.zipCode;

beforeEach(() => installSampleLgu());
afterEach(() => resetLgu());


// `protected` members are accessed via `as any` throughout — the standard
// pattern this codebase already uses for exercising component-internal
// state from a spec (see businesses.spec.ts's own note on this).

type CitizensFixture = ReturnType<typeof TestBed.createComponent<Citizens>>;

/**
 * Lets a `flush()`'d HTTP response actually reach the component's signals
 * and the rendered DOM before the next assertion — the same settle dance
 * `user-roles.spec.ts`'s own `mount()` uses, for the identical reason: a
 * `flush()` resolves the Observable synchronously, but the `async`
 * method awaiting it (here, every `Citizens` load/action method) only
 * resumes on a LATER microtask, and `detectChanges()` called before that
 * has happened renders the state from before the response arrived.
 */
async function settle(fixture: CitizensFixture): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
}

/**
 * Records before eBPCO (migration 069): the list also asks for the claims
 * waiting (`/staff/records/summary`) and a citizen's page for their earlier
 * records (`/staff/records/citizens/:id`). Tests about other things answer
 * those empty, so `verify()` still proves nothing else went unanswered.
 */
const EMPTY_SUMMARY = {
  permits: { total: 0, linked: 0, byYear: [], byType: [] }, businesses: { total: 0, linked: 0 },
  holdersWaiting: 0, claimsPending: 0, imports: 0,
};
function answerRecords(http: HttpTestingController | undefined): void {
  if (http === undefined) return;
  for (const req of http.match((r) => r.url.startsWith('/staff/records/'))) {
    req.flush(req.request.url.endsWith('/summary')
      ? EMPTY_SUMMARY
      : { applicantId: 'a1111111-1111-4111-8111-111111111111', linked: { permits: [], businesses: [] }, suggestions: [], claims: [] });
  }
}

function citizenRow(overrides: Partial<CitizenRow> = {}): CitizenRow {
  return {
    id: 'c1111111-1111-4111-8111-111111111111',
    firstName: 'Maria',
    lastName: 'Santos',
    email: 'maria.santos@example.ph',
    emailVerified: true,
    mobileVerified: false,
    status: 'active',
    hasPhoto: false,
    erasedAt: null,
    registeredAt: '2026-01-15T00:00:00.000Z',
    businessCount: 1,
    applicationCount: 2,
    ...overrides,
  };
}

function citizenDetail(overrides: Partial<CitizenDetail> = {}): CitizenDetail {
  return {
    ...citizenRow(),
    mobileNumber: '09171234567',
    disabledAt: null,
    disabledReason: null,
    middleName: null,
    street: 'Purok 3',
    barangay: 'Sabang',
    city: TEST_CITY,
    province: TEST_PROVINCE,
    postalCode: TEST_ZIP,
    dateOfBirth: '1990-05-12',
    sex: 'Female',
    civilStatus: 'Single',
    nationality: 'Filipino',
    businesses: [],
    applications: [],
    sessions: [],
    auditEntries: [],
    ...overrides,
  };
}

describe('Citizens — list', () => {
  let fixture: CitizensFixture;
  let component: any;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Citizens],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(Citizens);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    // <app-topbar>'s own constructor always fetches the notifications inbox,
    // regardless of which page hosts it — not this page's own concern, so
    // every test here flushes it once, up front, rather than repeating this
    // in each `it()`.
    http.expectOne((r) => r.url === '/staff/notifications').flush({ notifications: [], unread: 0 });
  });

  afterEach(() => {
    answerRecords(http);
    http.verify();
  });

  it('renders rows from the API response, not a fabricated dataset', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({
      rows: [citizenRow()], page: 1, pageSize: 10, total: 1,
    });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 1, active: 1, disabled: 0, emailVerified: 1, mobileVerified: 0, newLast30Days: 1,
    });
    await settle(fixture);

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Maria');
    expect(text).toContain('Santos');
    expect(component.rows().length).toBe(1);
  });

  it('renders the real metrics onto the KPI cards', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 42, active: 40, disabled: 2, emailVerified: 30, mobileVerified: 10, newLast30Days: 5,
    });
    await settle(fixture);

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('42');
    expect(text).toContain('40');
    // The server counts the last 30 days, and the tile says so (EV-05).
    expect(text).toContain('New in the last 30 days');
    expect(text).not.toContain('New this month');
  });

  it('shows the server\'s display name ("Juan S. Dela Cruz Jr."), or builds it from the parts an older server sends', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({
      rows: [
        citizenRow({ middleName: 'Santos', suffix: 'Jr.', name: 'Maria S. Santos Jr.', nameSort: 'Santos, Maria S. Jr.' }),
        citizenRow({ id: 'c2222222-2222-4222-8222-222222222222', firstName: 'Jose', lastName: 'Rizal', middleName: 'Protasio' }),
      ],
      page: 1, pageSize: 10, total: 2,
    });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 2, active: 2, disabled: 0, emailVerified: 2, mobileVerified: 0, newLast30Days: 0,
    });
    await settle(fixture);

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Maria S. Santos Jr.');
    expect(text).toContain('Jose P. Rizal');
  });

  it('debounces search input and sends it as `search=` once, not per keystroke', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 0, active: 0, disabled: 0, emailVerified: 0, mobileVerified: 0, newLast30Days: 0,
    });
    await settle(fixture);

    vi.useFakeTimers();
    try {
      component.searchTerm.set('San');
      component.onSearchChange();
      component.searchTerm.set('Santos');
      component.onSearchChange();

      http.expectNone((r) => r.url === '/staff/citizens' && r.params.get('search') !== null);
      vi.advanceTimersByTime(400);

      const req = http.expectOne((r) => r.url === '/staff/citizens');
      expect(req.request.params.get('search')).toBe('Santos');
      req.flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('pagination sends the requested page number', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({ rows: [], page: 1, pageSize: 10, total: 30 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 30, active: 30, disabled: 0, emailVerified: 0, mobileVerified: 0, newLast30Days: 0,
    });
    await settle(fixture);

    component.onPageChange(3);
    const req = http.expectOne((r) => r.url === '/staff/citizens');
    expect(req.request.params.get('page')).toBe('3');
    req.flush({ rows: [], page: 3, pageSize: 10, total: 30 });
    await settle(fixture);
  });

  it('shows each row’s account verification as a chip, and the email check as the secondary line (067)', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({
      rows: [citizenRow({ accountVerification: 'pending', verificationSubmittedAt: '2026-10-21T01:00:00.000Z', registeredAs: 'both' })],
      page: 1, pageSize: 10, total: 1,
    });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 1, active: 1, disabled: 0, emailVerified: 1, mobileVerified: 0, newLast30Days: 1, pendingVerification: 1,
    });
    await settle(fixture);

    const page = fixture.nativeElement as HTMLElement;
    // The status map's words and colour (EV-09): the chip, the filter and the detail say the same.
    expect(page.querySelector('tbody .status-pill.tone-blue')?.textContent?.trim()).toBe('Pending');
    expect(page.textContent).toContain('Email verified');
    expect(page.textContent).toContain('Pending verification (1)');
  });

  it('the "Pending verification" chip filters the list to accounts an officer has to decide, and back', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 3, active: 3, disabled: 0, emailVerified: 3, mobileVerified: 0, newLast30Days: 0, pendingVerification: 2,
    });
    await settle(fixture);

    component.toggleWaitingFilter();
    const filtered = http.expectOne((r) => r.url === '/staff/citizens');
    expect(filtered.request.params.get('accountVerification')).toBe('pending');
    filtered.flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    await settle(fixture);
    expect(component.activeFilterCount()).toBe(1);

    component.toggleWaitingFilter();
    const all = http.expectOne((r) => r.url === '/staff/citizens');
    expect(all.request.params.has('accountVerification')).toBe(false);
    all.flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    await settle(fixture);
  });

  it('a /citizens?verification=pending link (Dashboard, the "Account to verify" notice) opens the list filtered', async () => {
    http.expectOne((r) => r.url === '/staff/citizens').flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 0, active: 0, disabled: 0, emailVerified: 0, mobileVerified: 0, newLast30Days: 0, pendingVerification: 0,
    });
    await settle(fixture);

    fixture.componentRef.setInput('verification', 'pending');
    fixture.detectChanges();
    const filtered = http.expectOne((r) => r.url === '/staff/citizens');
    expect(filtered.request.params.get('accountVerification')).toBe('pending');
    filtered.flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 0, active: 0, disabled: 0, emailVerified: 0, mobileVerified: 0, newLast30Days: 0, pendingVerification: 0,
    });
    await settle(fixture);

    // Anything but one of the four statuses is ignored, not sent.
    fixture.componentRef.setInput('verification', 'everyone');
    fixture.detectChanges();
    const unfiltered = http.expectOne((r) => r.url === '/staff/citizens');
    expect(unfiltered.request.params.has('accountVerification')).toBe(false);
    unfiltered.flush({ rows: [], page: 1, pageSize: 10, total: 0 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({
      total: 0, active: 0, disabled: 0, emailVerified: 0, mobileVerified: 0, newLast30Days: 0, pendingVerification: 0,
    });
    await settle(fixture);
  });

  it('shows an unavailable notice on a 501, without fabricating rows', async () => {
    http.expectOne((r) => r.url === '/staff/citizens')
      .flush({ type: '/problems/not-implemented', title: 'not implemented', status: 501 }, { status: 501, statusText: 'Not Implemented' });
    http.expectOne((r) => r.url === '/staff/citizens/metrics')
      .flush({ type: '/problems/not-implemented', title: 'not implemented', status: 501 }, { status: 501, statusText: 'Not Implemented' });
    await settle(fixture);

    expect(component.listUnavailable()).toBe(true);
    expect(component.rows()).toEqual([]);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toMatch(/isn't reachable/);
  });

  it('a live update reads the list again quietly: the rows stay, with no loading state, until the new ones arrive', async () => {
    const metrics = { total: 1, active: 1, disabled: 0, emailVerified: 1, mobileVerified: 0, newLast30Days: 1 };
    http.expectOne((r) => r.url === '/staff/citizens').flush({ rows: [citizenRow()], page: 1, pageSize: 10, total: 1 });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush(metrics);
    answerRecords(http);
    await settle(fixture);

    expect(await TestBed.inject(LiveRefresh).pulse(new Set(['citizens']))).toBe(true);
    fixture.detectChanges();
    // The bell follows every pulse.
    http.expectOne((r) => r.url === '/staff/notifications').flush({ notifications: [], unread: 0 });
    const again = http.expectOne((r) => r.url === '/staff/citizens');
    expect(component.listLoading()).toBe(false);
    expect(component.rows().length).toBe(1);

    again.flush({
      rows: [citizenRow(), citizenRow({ id: 'c2222222-2222-4222-8222-222222222222', firstName: 'Jose' })],
      page: 1, pageSize: 10, total: 2,
    });
    http.expectOne((r) => r.url === '/staff/citizens/metrics').flush({ ...metrics, total: 2, active: 2 });
    answerRecords(http);
    await settle(fixture);

    expect(component.rows().length).toBe(2);
    expect(component.total()).toBe(2);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Jose');
  });
});

describe('Citizens — detail', () => {
  let fixture: CitizensFixture;
  let component: any;
  let http: HttpTestingController;
  let session: SessionService;

  async function mount(id: string): Promise<void> {
    fixture = TestBed.createComponent(Citizens);
    fixture.componentRef.setInput('id', id);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    // Same Topbar-inbox fetch as the list describe block above.
    http.expectOne((r) => r.url === '/staff/notifications').flush({ notifications: [], unread: 0 });
    await settle(fixture);
  }

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Citizens],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    session = TestBed.inject(SessionService);
    session.devBypass();
    session.setRole('Administrator');
  });

  afterEach(() => {
    answerRecords(http);
    http.verify();
  });

  it('loads a citizen and switches tabs', async () => {
    await mount('c1111111-1111-4111-8111-111111111111');
    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111')
      .flush(citizenDetail({ applications: [{ id: 'a1', referenceNumber: 'BP-1', permitType: 'Fencing Permit', lifecycleStatus: 'Submitted', submittedAt: null }] }));
    await settle(fixture);

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Maria');

    component.selectDetailTab('businesses-applications');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('BP-1');
  });

  it('a live update never reads an open citizen again: each read of one is audited', async () => {
    await mount('c1111111-1111-4111-8111-111111111111');
    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111').flush(citizenDetail());
    await settle(fixture);

    expect(await TestBed.inject(LiveRefresh).pulse(new Set(['citizens']))).toBe(true);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/staff/notifications').flush({ notifications: [], unread: 0 });

    expect(http.match((r) => r.url.startsWith('/staff/citizens'))).toEqual([]);
  });

  it('renders a not-found notice for a 404, without a crash', async () => {
    await mount('c2222222-2222-4222-8222-222222222222');
    http.expectOne((r) => r.url === '/staff/citizens/c2222222-2222-4222-8222-222222222222')
      .flush({ type: '/problems/not-found', title: 'No such resource', status: 404 }, { status: 404, statusText: 'Not Found' });
    await settle(fixture);

    expect(component.detailNotFound()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No such citizen account');
  });

  it('Disable posts a real Idempotency-Key and the given reason, and reloads on success', async () => {
    await mount('c1111111-1111-4111-8111-111111111111');
    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111')
      .flush(citizenDetail());
    await settle(fixture);

    component.disableTarget.set(component.detail());
    void component.confirmDisable('front-desk correction, citizen present');
    await new Promise((resolve) => setTimeout(resolve, 0));

    const req = http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111/disable');
    expect(req.request.body).toEqual({ reason: 'front-desk correction, citizen present' });
    expect(req.request.headers.has('idempotency-key')).toBe(true);
    req.flush({ status: 'disabled', reason: 'front-desk correction, citizen present' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111')
      .flush(citizenDetail({ status: 'disabled', disabledAt: '2026-09-20T00:00:00.000Z', disabledReason: 'front-desk correction, citizen present' }));
    await settle(fixture);

    expect(component.detail()?.status).toBe('disabled');
  });

  it('never calls disable/enable/erase without a reason — ConfirmDialog withholds `confirmed` until one is typed', async () => {
    await mount('c1111111-1111-4111-8111-111111111111');
    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111')
      .flush(citizenDetail());
    await settle(fixture);

    component.disableTarget.set(component.detail());
    fixture.detectChanges();

    const confirmButton = (fixture.nativeElement as HTMLElement)
      .querySelector('app-confirm-dialog .modal-actions button.modal-btn:not(.neutral)') as HTMLButtonElement | null;
    expect(confirmButton).toBeTruthy();
    // No reason typed — clicking Confirm must not fire the API call.
    confirmButton?.click();
    fixture.detectChanges();
    http.expectNone((r) => r.url.includes('/disable'));
  });

  it('a role with no citizen-administration permission sees no action buttons', async () => {
    session.setRole('Auditor');
    await mount('c1111111-1111-4111-8111-111111111111');
    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111')
      .flush(citizenDetail());
    await settle(fixture);

    expect(component.canDisable()).toBe(false);
    expect(component.canErase()).toBe(false);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).not.toContain('Disable Account');
    expect(text).not.toContain('Erase Account');
  });

  it('erasure requires a request reference before Erase Account is enabled', async () => {
    await mount('c1111111-1111-4111-8111-111111111111');
    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111')
      .flush(citizenDetail());
    await settle(fixture);

    expect(component.eraseReferenceValid()).toBe(false);
    component.eraseReference.set('walk-in-log-42');
    expect(component.eraseReferenceValid()).toBe(true);
  });

  it('erasure is a genuine two-step confirm: the reason dialog does not itself call the API', async () => {
    await mount('c1111111-1111-4111-8111-111111111111');
    http.expectOne((r) => r.url === '/staff/citizens/c1111111-1111-4111-8111-111111111111')
      .flush(citizenDetail());
    await settle(fixture);

    component.eraseReference.set('walk-in-log-42');
    component.startErase();
    expect(component.eraseStep()).toBe(1);

    component.onEraseStep1Confirmed('citizen requested erasure in person');
    // Step 1 only advances to the final confirmation — no HTTP call yet.
    expect(component.eraseStep()).toBe(2);
    http.expectNone((r) => r.url.includes('/erasure'));
  });
});

describe('Citizens — account verification (migration 067)', () => {
  const ID = 'c1111111-1111-4111-8111-111111111111';
  let fixture: CitizensFixture;
  let component: any;
  let http: HttpTestingController;
  let session: SessionService;
  const realCreate = URL.createObjectURL;
  const realRevoke = URL.revokeObjectURL;

  function verification(overrides: Partial<CitizenVerification> = {}): CitizenVerification {
    return {
      status: 'pending', submittedAt: '2026-10-21T01:00:00.000Z', decidedAt: null, note: null,
      idType: 'PhilSys National ID (PhilID / ePhilID)', idNumber: '1234-5678-9012-3456',
      hasFront: false, hasBack: false, decidedBy: null,
      ...overrides,
    };
  }

  async function mount(detail: CitizenDetail): Promise<void> {
    fixture = TestBed.createComponent(Citizens);
    fixture.componentRef.setInput('id', ID);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/staff/notifications').flush({ notifications: [], unread: 0 });
    await settle(fixture);
    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(detail);
    await settle(fixture);
  }

  const text = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Citizens],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    session = TestBed.inject(SessionService);
    session.devBypass();
    session.setRole('Administrator');
    // jsdom has no object URLs; the page only needs a string back.
    let n = 0;
    URL.createObjectURL = (() => `blob:id-${++n}`) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;
  });

  afterEach(() => {
    answerRecords(http);
    http.verify();
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  });

  it('shows the ID details next to the profile they must match, with Verify and Return for an Administrator', async () => {
    await mount(citizenDetail({ accountVerification: 'pending', registeredAs: 'residential', verification: verification() }));

    expect(text()).toContain('Account Verification');
    expect(text()).toContain('PhilSys National ID (PhilID / ePhilID)');
    expect(text()).toContain('1234-5678-9012-3456');
    expect(text()).toContain('Private individual');
    // The date of birth in the house date format, never the raw YYYY-MM-DD (EV-06).
    expect(text()).toContain('May 12, 1990');
    expect(text()).not.toContain('1990-05-12');
    expect(text()).toContain('Verify Account');
    expect(text()).toContain('Return ID');
  });

  it('with no ID waiting, offers "Verify in Person" and no Return ID', async () => {
    await mount(citizenDetail({
      accountVerification: 'unsubmitted',
      verification: verification({ status: 'unsubmitted', submittedAt: null, idType: null, idNumber: null }),
    }));

    expect(text()).toContain('Verify in Person');
    expect(text()).not.toContain('Return ID');
    expect(text()).toContain('No ID uploaded.');
  });

  it('offers nothing to decide on a verified, a disabled, or an erased account', async () => {
    await mount(citizenDetail({
      accountVerification: 'verified',
      verification: verification({ status: 'verified', decidedAt: '2026-10-21T02:00:00.000Z', decidedBy: 'Ana Reyes' }),
    }));
    expect(text()).not.toContain('Verify Account');
    expect(text()).not.toContain('Verify in Person');
    expect(text()).toContain('Ana Reyes');

    component.detail.set(citizenDetail({ status: 'disabled', accountVerification: 'pending', verification: verification() }));
    fixture.detectChanges();
    expect(component.verifiable()).toBe(false);
    expect(text()).not.toContain('Return ID');

    component.detail.set(citizenDetail({
      status: 'disabled', erasedAt: '2026-10-01T00:00:00.000Z', accountVerification: 'pending', verification: verification(),
    }));
    expect(component.verifiable()).toBe(false);
  });

  it('says how many earlier records may be theirs, and opens them', async () => {
    await mount(citizenDetail({ accountVerification: 'pending', verification: verification() }));
    http.expectOne((r) => r.url === `/staff/records/citizens/${ID}`).flush({
      applicantId: 'a1111111-1111-4111-8111-111111111111',
      linked: { permits: [], businesses: [] },
      suggestions: [{
        holder: { id: 'h1', name: 'MARIA SANTOS', barangay: 'Sabang', birthDate: '1990-05-12', mobile: null, email: null, importRef: 'IMP-2026-0001' },
        strength: 'strong', reasons: ['same name', 'same birth date'],
        permits: [
          { id: 'p1', referenceNumber: 'PRE-2019-000001', permitType: 'Building Permit', permitNumber: 'BP-2019-0412', dateIssued: '2019-03-15', validUntil: null, location: null, scopeOfWork: null, businessName: null, issuedBy: null, registerRef: null },
          { id: 'p2', referenceNumber: 'PRE-2020-000002', permitType: 'Certificate of Occupancy', permitNumber: 'CO 2020/0033', dateIssued: '2020-01-05', validUntil: null, location: null, scopeOfWork: null, businessName: null, issuedBy: null, registerRef: null },
        ],
        businesses: [],
      }],
      claims: [],
    });
    await settle(fixture);

    expect(text()).toContain('2 earlier records may be theirs');
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.records-hint')?.click();
    fixture.detectChanges();
    expect(component.detailTab()).toBe('records');
    expect(text()).toContain('Strong match');
    expect(text()).toContain('BP-2019-0412');
    expect(text()).toContain('Link selected (2)');
    expect(text().toLowerCase()).toContain('not the same person');
  });

  it('a role without staff:administer sees the status and the ID, but no decision', async () => {
    session.setRole('Auditor');
    await mount(citizenDetail({ accountVerification: 'pending', verification: verification() }));

    expect(component.canVerify()).toBe(false);
    expect(text()).toContain('1234-5678-9012-3456');
    expect(text()).not.toContain('Verify Account');
    expect(text()).not.toContain('Return ID');
  });

  it('a refused ID reads "ID not accepted", in red, as the citizen reads it (EV-09)', async () => {
    await mount(citizenDetail({
      accountVerification: 'rejected',
      verification: verification({ status: 'rejected', decidedAt: '2026-10-21T02:00:00.000Z', note: 'The photo is blurred.' }),
    }));

    const chip = (fixture.nativeElement as HTMLElement).querySelector('.verify-head .status-pill');
    expect(chip?.textContent?.trim()).toBe('ID not accepted');
    expect(chip?.classList.contains('tone-red')).toBe(true);
    expect(text()).not.toContain('ID returned');
  });

  it('corrects the suffix from the select, sending it only when it is the field chosen, and reads the name back', async () => {
    await mount(citizenDetail({ accountVerification: 'verified', verification: verification({ status: 'verified' }) }));

    component.chooseRectifyField('suffix');
    component.rectifyValue.set('Jr.');
    expect(component.rectifyValueValid()).toBe(true);
    void component.confirmRectify('Citizen showed a birth certificate');
    await new Promise((resolve) => setTimeout(resolve, 0));

    const req = http.expectOne((r) => r.url === `/staff/citizens/${ID}/rectification`);
    expect(req.request.body).toEqual({ reason: 'Citizen showed a birth certificate', changes: { suffix: 'Jr.' } });
    req.flush({ rectified: true, mobileVerificationCleared: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({
      suffix: 'Jr.', name: 'Maria Santos Jr.', nameSort: 'Santos, Maria Jr.',
      accountVerification: 'verified', verification: verification({ status: 'verified' }),
    }));
    await settle(fixture);

    expect(text()).toContain('Maria Santos Jr.');
  });

  it('sends a name correction without a suffix, a cleared suffix as "", and a mobile as 09XXXXXXXXX', async () => {
    await mount(citizenDetail({ suffix: 'Jr.', accountVerification: 'verified', verification: verification({ status: 'verified' }) }));

    component.chooseRectifyField('lastName');
    component.rectifyValue.set('Dela Cruz');
    void component.confirmRectify('Typed wrong at sign-up');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const nameReq = http.expectOne((r) => r.url === `/staff/citizens/${ID}/rectification`);
    expect(nameReq.request.body.changes).toEqual({ lastName: 'Dela Cruz' });
    nameReq.flush({ rectified: true, mobileVerificationCleared: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({
      lastName: 'Dela Cruz', suffix: 'Jr.', accountVerification: 'verified', verification: verification({ status: 'verified' }),
    }));
    await settle(fixture);

    component.chooseRectifyField('suffix');
    expect(component.rectifyValue()).toBe('');
    expect(component.rectifyValueValid()).toBe(true);
    void component.confirmRectify('Not a junior after all');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const clearReq = http.expectOne((r) => r.url === `/staff/citizens/${ID}/rectification`);
    expect(clearReq.request.body.changes).toEqual({ suffix: '' });
    clearReq.flush({ rectified: true, mobileVerificationCleared: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({
      accountVerification: 'verified', verification: verification({ status: 'verified' }),
    }));
    await settle(fixture);

    component.chooseRectifyField('mobileNumber');
    component.rectifyValue.set('+63 917 765 4321');
    expect(component.rectifyValueValid()).toBe(true);
    void component.confirmRectify('New SIM, citizen present');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const mobileReq = http.expectOne((r) => r.url === `/staff/citizens/${ID}/rectification`);
    expect(mobileReq.request.body.changes).toEqual({ mobileNumber: '09177654321' });
    mobileReq.flush({ rectified: true, mobileVerificationCleared: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({
      mobileNumber: '09177654321', accountVerification: 'verified', verification: verification({ status: 'verified' }),
    }));
    await settle(fixture);

    expect(text()).toContain('0917 765 4321');
  });

  it('Verify posts the optional note with an Idempotency-Key, then reloads the record', async () => {
    await mount(citizenDetail({ accountVerification: 'pending', verification: verification() }));

    component.verifyTarget.set(component.detail());
    void component.confirmVerify('  Verified in person at the counter  ');
    await new Promise((resolve) => setTimeout(resolve, 0));

    const req = http.expectOne((r) => r.url === `/staff/citizens/${ID}/verify`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ note: 'Verified in person at the counter' });
    expect(req.request.headers.has('idempotency-key')).toBe(true);
    req.flush({ verification: verification({ status: 'verified', decidedAt: '2026-10-21T02:00:00.000Z' }) });
    await new Promise((resolve) => setTimeout(resolve, 0));

    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({
      accountVerification: 'verified',
      verification: verification({ status: 'verified', decidedAt: '2026-10-21T02:00:00.000Z', note: 'Verified in person at the counter' }),
    }));
    await settle(fixture);

    expect(component.verificationStatus()).toBe('verified');
  });

  it('an empty note is sent as null, not as an empty string', async () => {
    await mount(citizenDetail({ accountVerification: 'unsubmitted', verification: verification({ status: 'unsubmitted' }) }));

    component.verifyTarget.set(component.detail());
    void component.confirmVerify('');
    await new Promise((resolve) => setTimeout(resolve, 0));

    const req = http.expectOne((r) => r.url === `/staff/citizens/${ID}/verify`);
    expect(req.request.body).toEqual({ note: null });
    req.flush({ verification: verification({ status: 'verified' }) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({ accountVerification: 'verified' }));
    await settle(fixture);
  });

  it('Return ID posts the reason word for word and reloads; the dialog will not confirm a reason under 10 characters', async () => {
    await mount(citizenDetail({ accountVerification: 'pending', verification: verification() }));

    component.returnTarget.set(component.detail());
    fixture.detectChanges();
    const confirmButton = (fixture.nativeElement as HTMLElement)
      .querySelector('app-confirm-dialog .modal-actions button.modal-btn:not(.neutral)') as HTMLButtonElement | null;
    expect(confirmButton).toBeTruthy();
    confirmButton?.click();
    fixture.detectChanges();
    http.expectNone((r) => r.url.includes('/verification/reject'));

    void component.confirmReturn('The photo is blurred; the ID number cannot be read.');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const req = http.expectOne((r) => r.url === `/staff/citizens/${ID}/verification/reject`);
    expect(req.request.body).toEqual({ reason: 'The photo is blurred; the ID number cannot be read.' });
    req.flush({ verification: verification({ status: 'rejected', note: 'The photo is blurred; the ID number cannot be read.' }) });
    await new Promise((resolve) => setTimeout(resolve, 0));

    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({
      accountVerification: 'rejected',
      verification: verification({
        status: 'rejected', decidedAt: '2026-10-21T02:00:00.000Z', note: 'The photo is blurred; the ID number cannot be read.',
      }),
    }));
    await settle(fixture);

    expect(text()).toContain('Reason given to the citizen');
    expect(text()).toContain('The photo is blurred; the ID number cannot be read.');
  });

  it('a refusal (a colleague decided first) is shown, and the record is read again', async () => {
    await mount(citizenDetail({ accountVerification: 'pending', verification: verification() }));

    component.returnTarget.set(component.detail());
    void component.confirmReturn('The photo is blurred; the ID number cannot be read.');
    await new Promise((resolve) => setTimeout(resolve, 0));
    http.expectOne((r) => r.url === `/staff/citizens/${ID}/verification/reject`).flush(
      { type: '/problems/conflict', title: 'Conflict', status: 409, detail: 'This account is not waiting for verification.' },
      { status: 409, statusText: 'Conflict' },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    http.expectOne((r) => r.url === `/staff/citizens/${ID}`).flush(citizenDetail({
      accountVerification: 'verified', verification: verification({ status: 'verified' }),
    }));
    await settle(fixture);
    expect(component.verificationStatus()).toBe('verified');
  });

  it('fetches each side of the ID the server holds with the officer token, and shows it from an object URL', async () => {
    await mount(citizenDetail({ accountVerification: 'pending', verification: verification({ hasFront: true, hasBack: true }) }));

    http.expectOne((r) => r.url === `/staff/citizens/${ID}/verification/front`)
      .flush(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }));
    http.expectOne((r) => r.url === `/staff/citizens/${ID}/verification/back`)
      .flush(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }));
    await settle(fixture);

    expect(component.idImages().front).toMatch(/^blob:/);
    expect(component.idImages().back).toMatch(/^blob:/);
    expect(component.idImages().failed).toBe(false);
    const images = (fixture.nativeElement as HTMLElement).querySelectorAll('.id-thumb img');
    expect(images.length).toBe(2);

    component.enlargeId('front');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.id-lightbox img')).toBeTruthy();
  });

  it('never shows a response that is not a PNG or JPEG, and says the ID could not be loaded', async () => {
    await mount(citizenDetail({ accountVerification: 'pending', verification: verification({ hasFront: true }) }));

    http.expectOne((r) => r.url === `/staff/citizens/${ID}/verification/front`)
      .flush(new Blob(['<p>not an image</p>'], { type: 'text/html' }));
    await settle(fixture);

    expect(component.idImages().front).toBeNull();
    expect(component.idImages().failed).toBe(true);
    expect(text()).toContain('could not be loaded');
  });
});

describe('Citizens — earlier-permit claims (migration 069)', () => {
  let fixture: CitizensFixture;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Citizens],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const session = TestBed.inject(SessionService);
    session.devBypass();
    session.setRole('Administrator');
    fixture = TestBed.createComponent(Citizens);
    fixture.componentRef.setInput('view', 'claims');
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/staff/notifications').flush({ notifications: [], unread: 0 });
  });

  afterEach(() => {
    for (const req of http.match((r) => r.url === '/staff/citizens' || r.url === '/staff/citizens/metrics')) {
      req.flush(req.request.url.endsWith('metrics')
        ? { total: 0, active: 0, disabled: 0, emailVerified: 0, mobileVerified: 0, newLast30Days: 0 }
        : { rows: [], page: 1, pageSize: 10, total: 0 });
    }
    answerRecords(http);
    http.verify();
  });

  it('lists the waiting claims, with what was typed and what is on file', async () => {
    await settle(fixture);
    const req = http.expectOne((r) => r.url === '/staff/record-claims');
    expect(req.request.params.get('status')).toBe('pending');
    req.flush({
      items: [
        {
          id: 'k1', permitNumber: 'BP-2019-0412', dateIssued: '2019-03-15', orNumber: null, status: 'pending', note: null,
          createdAt: '2026-10-23T01:00:00.000Z', decidedAt: null,
          citizen: { accountId: 'c1111111-1111-4111-8111-111111111111', applicantId: 'a1', name: 'Maria Santos', verification: 'verified' },
          record: {
            id: 'p1', referenceNumber: 'PRE-2019-000001', permitType: 'Building Permit', permitNumber: 'BP-2019-0412',
            dateIssued: '2019-03-15', validUntil: null, location: null, scopeOfWork: null, businessName: null, issuedBy: null,
            registerRef: null,
            holder: { id: 'h1', name: 'MARIA SANTOS', barangay: 'Sabang', birthDate: null, mobile: null, email: null, importRef: 'IMP-2026-0001' },
            linkedToSomeoneElse: false, agrees: { dateIssued: true, orNumber: null }, match: { strength: 'strong', reasons: ['same name'] },
          },
        },
        {
          id: 'k2', permitNumber: 'XX-1', dateIssued: null, orNumber: '123', status: 'pending', note: null,
          createdAt: '2026-10-23T02:00:00.000Z', decidedAt: null,
          citizen: { accountId: 'c2222222-2222-4222-8222-222222222222', applicantId: 'a2', name: 'Jose Cruz', verification: 'pending' },
          record: null,
        },
      ],
    });
    await settle(fixture);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(text).toContain('Earlier-permit claims');
    expect(text).toContain('Maria Santos');
    expect(text).toContain('Date issued ✓');
    expect(text).toContain('Strong match');
    expect(text).toContain('No imported permit has this number.');
    const confirms = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.claim-actions .btn-primary')];
    expect(confirms.map((b) => b.disabled)).toEqual([false, true]);
  });
});
