import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Businesses } from './businesses';
import { ApplicationStore } from '../../core/domain/application-store';
import { API_BASE_URL } from '../../core/api/api.config';
import { SAMPLE_TEST_SETTINGS, installSampleLgu, resetLgu } from '../../core/lgu/lgu-settings.testing';

const TEST_CITY = SAMPLE_TEST_SETTINGS.lgu!.name;
const TEST_PROVINCE = SAMPLE_TEST_SETTINGS.lgu!.province!.name;

beforeEach(() => installSampleLgu());
afterEach(() => resetLgu());


// `protected` members are accessed via `as any` throughout — the standard
// pattern in this codebase for exercising component-internal state from a
// spec without loosening the component's own public API (see
// business-stages-board.spec.ts).
describe('Businesses — business rows and linked permits are genuinely store-sourced', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<Businesses>>;
  let component: any;
  let store: ApplicationStore;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [Businesses],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(Businesses);
    component = fixture.componentInstance;
    store = TestBed.inject(ApplicationStore);
    fixture.detectChanges();
  });

  it('shows no invented hostname for a business', () => {

    const el: HTMLElement = fixture.nativeElement;

    const text = el.textContent ?? '';


    // `subdomain` was `slugify(name)` + the LGU's web domain — a hostname

    // invented on the LGU's REAL government domain, in a table column, the

    // detail panel, the CSV export and the search filter. None resolve; the

    // parent domain does, which is what made it plausible. The API refused to

    // serve it as "leftovers from a multi-tenant template" (P-F3).

    expect(text).not.toMatch(/\.[a-z]+\.gov\.ph/);

    expect(text).not.toContain('Sub Domain');

    expect(text).not.toContain('yourapp.gov.ph');

  });


  it('businessRows() ids are exactly the real ApplicationStore business ids (no fabricated dataset)', () => {
    const rowIds: string[] = component.businessRows().map((r: { id: string }) => r.id);
    const realIds = new Set(store.businesses().map((b) => b.id));
    for (const id of rowIds) expect(realIds.has(id)).toBe(true);
    expect(rowIds.length).toBe(store.businesses().length);
  });

  it('each business row is a real join to its owning Applicant — contact name never fabricated', () => {
    const business = store.businesses()[0];
    const row = component.businessRows().find((r: { id: string }) => r.id === business.id);
    expect(row).toBeTruthy();
    const owner = store.getApplicant(business.ownerApplicantId)!;
    expect(row.contactName).toBe(`${owner.firstName} ${owner.lastName}`);
  });

  it('opening a detail for a business with known linked applications produces matching permits', () => {
    const business = store.businesses()[0];
    const expectedAppIds = new Set(
      store
        .applications()
        .filter((a) => a.businessId === business.id)
        .map((a) => a.id),
    );
    const row = component.businessRows().find((r: { id: string }) => r.id === business.id);
    component.openDetail(row);
    fixture.detectChanges();

    const detail = component.businessDetail();
    expect(detail).toBeTruthy();
    const actualAppIds = new Set(
      detail.permits.map((p: { applicationId: string }) => p.applicationId),
    );
    expect(actualAppIds).toEqual(expectedAppIds);
  });

  it('a business with zero linked applications shows an empty permits list, never a random fallback count', () => {
    // Every real seeded business may have applications, so this proves
    // the "no linked applications" path directly by using a row id that
    // cannot match any real application's businessId.
    const fakeRow = {
      id: 'NO-SUCH-BUSINESS-ID',
      code: 'Ghost Business',
      category: 'Other',
      registrationNumber: 'DTI-0000-1111',
      city: 'Brgy. Sabang',
      street: null,
      contactName: '—',
      contactSortName: '—',
      contactPhone: '—',
      dateCreated: 'Just now',
      userCount: 1,
      status: 'Active',
    };
    component.openDetail(fakeRow);
    fixture.detectChanges();
    const detail = component.businessDetail();
    expect(detail.permits).toEqual([]);
  });
});

describe('Businesses — real business directory (P-4b, GET /staff/businesses)', () => {
  async function mountReal(
    respond: (http: HttpTestingController) => void,
  ): Promise<{ fixture: ReturnType<typeof TestBed.createComponent<Businesses>>; component: any }> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Businesses],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '' },
      ],
    });
    // Flips `store.isSeedData()` to false before the component ever reads
    // it, the same way a real AdminLayout queue load already would have.
    TestBed.inject(ApplicationStore).replaceApplications([]);
    const fixture = TestBed.createComponent(Businesses);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    respond(http);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance as any };
  }

  const realBusiness = (over: Record<string, unknown> = {}) => ({
    id: 'BIZ-1',
    name: 'Reyes Hardware & Construction Supply',
    category: 'Construction',
    street: '12 Rizal St',
    barangay: 'Sabang',
    city: TEST_CITY,
    province: TEST_PROVINCE,
    registrationNumber: 'REG-0001',
    dateRegistered: '2026-01-05',
    status: 'Active',
    createdAt: '2026-01-05T00:00:00.000Z',
    owner: {
      applicantId: 'APL-1',
      name: 'Ana Reyes',
      email: 'ana@example.com',
      mobileNumber: '09171234567',
    },
    applicationCount: 1,
    ...over,
  });

  it('lists a real business from the server, including a category the seed vocabulary never had', async () => {
    const { component } = await mountReal((http) =>
      http.expectOne('/staff/businesses').flush({ data: [realBusiness()] }),
    );
    const rows = component.businessRows();
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe('BIZ-1');
    // 'Construction' is real (businesses.controller.ts's own category enum)
    // but was never in this page's seed-only BusinessCategory union — proves
    // the category field is no longer narrowed to the seed vocabulary.
    expect(rows[0].category).toBe('Construction');
    expect(rows[0].contactName).toBe('Ana Reyes');
    // EV-18: shown "0917 123 4567"; EV-19: "Brgy. X" in lists.
    expect(rows[0].contactPhone).toBe('0917 123 4567');
    expect(rows[0].city).toBe('Brgy. Sabang');
    // An older server sends no nameSort: the export falls back to the display name.
    expect(rows[0].contactSortName).toBe('Ana Reyes');
    expect(rows[0].status).toBe('Active');
  });

  it('shows the owner\'s display name and exports the server\'s sorted name (API 5)', async () => {
    const { component } = await mountReal((http) =>
      http.expectOne('/staff/businesses').flush({
        data: [realBusiness({
          street: null,
          owner: {
            applicantId: 'APL-1', accountId: 'ACC-1', name: 'Juan S. Dela Cruz Jr.', nameSort: 'Dela Cruz, Juan S. Jr.',
            email: 'juan@example.com', mobileNumber: null, hasPhoto: false,
          },
        })],
      }),
    );
    const [row] = component.businessRows();
    expect(row.contactName).toBe('Juan S. Dela Cruz Jr.');
    expect(row.contactSortName).toBe('Dela Cruz, Juan S. Jr.');
    // EV-17: no "Not provided"; ED-13: a null street is "—" too.
    expect(row.contactPhone).toBe('—');
    expect(row.street).toBeNull();
    const csv = component.businessCsvRow(row);
    expect(csv.Contact).toBe('Dela Cruz, Juan S. Jr.');
    expect(csv['Registration no.']).toBe('REG-0001');
    expect(csv.Street).toBe('—');
  });

  it('offers the eight real categories in the filter, plus any other a row still holds (ED-18)', async () => {
    const { component } = await mountReal((http) =>
      http.expectOne('/staff/businesses').flush({ data: [realBusiness(), realBusiness({ id: 'BIZ-9', category: 'Wholesale' })] }),
    );
    expect(component.categoryOptions()).toEqual([
      'Retail', 'Food Service', 'Services', 'Manufacturing', 'Construction', 'Transport', 'Agriculture', 'Other', 'Wholesale',
    ]);
    // The Create and Edit forms offer only the eight.
    expect(component.REAL_CATEGORY_OPTIONS).not.toContain('Wholesale');
  });

  // Records before eBPCO (migration 069): a business from the registry kept
  // before eBPCO is marked, its owner (no account yet) shown without contact
  // details, and the Source filter tells the two kinds apart.
  it('marks a business imported from the registry, and shows its owner has no account yet', async () => {
    const { fixture, component } = await mountReal((http) =>
      http.expectOne('/staff/businesses').flush({
        data: [
          realBusiness(),
          realBusiness({
            id: 'BIZ-2', name: 'Aling Nena Store', registrationNumber: 'DTI-1',
            owner: { applicantId: 'H-1', accountId: null, name: 'Nena Santos', email: null, mobileNumber: null, isRecordHolder: true, hasPhoto: false },
            imported: { importRef: 'IMP-2026-0002', registerRef: 'Book 1, p. 7', holderId: 'H-1', linked: false },
          }),
        ],
      }),
    );
    const rows = component.businessRows();
    const imported = rows.find((r: { id: string }) => r.id === 'BIZ-2');
    expect(imported.contactPhone).toBe('No account yet (from the register)');
    expect(imported.contactAccountId).toBeNull();
    expect(imported.imported.registerRef).toBe('Book 1, p. 7');
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Imported · before eBPCO');
    expect(text).not.toContain('records.ebpco.invalid');

    component.sourceFilter.set('imported');
    expect(component.filteredBusinessRows().map((r: { id: string }) => r.id)).toEqual(['BIZ-2']);
    component.sourceFilter.set('live');
    expect(component.filteredBusinessRows().map((r: { id: string }) => r.id)).toEqual(['BIZ-1']);
  });

  it('shows an honest business-directory error rather than a silent empty table when the fetch fails', async () => {
    const { component } = await mountReal((http) =>
      http.expectOne('/staff/businesses').flush('boom', { status: 500, statusText: 'Server Error' }),
    );
    expect(component.businessRows()).toEqual([]);
    expect(component.realListError()).toBeTruthy();
  });

  it('opens a real detail via GET /staff/businesses/:id and shows its real linked application', async () => {
    const { fixture, component } = await mountReal((http) =>
      http.expectOne('/staff/businesses').flush({ data: [realBusiness()] }),
    );
    const http = TestBed.inject(HttpTestingController);
    component.openDetail(component.businessRows()[0]);
    fixture.detectChanges();
    http.expectOne('/staff/businesses/BIZ-1').flush({
      ...realBusiness(),
      applications: [
        {
          id: 'APP-1',
          referenceNumber: 'E-BPCO-2026-000001',
          permitType: 'Fencing Permit',
          applicationAction: 'New',
          lifecycleStatus: 'Released',
          submittedAt: '2026-01-06T00:00:00.000Z',
        },
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const detail = component.businessDetail();
    expect(detail.permits.length).toBe(1);
    expect(detail.permits[0].applicationId).toBe('E-BPCO-2026-000001');
    // EV-02: the real status ("Released"), as the Applications screen shows
    // it, no longer the coarse "Approved"; it still counts as approved.
    expect(detail.permits[0].status).toBe('Released');
    expect(detail.metrics.approvedPermits).toBe(1);
    // 00:00 UTC on Jan 6 is 8:00 AM on Jan 6 in Manila.
    expect(detail.permits[0].dateSubmitted).toBe('Jan 6, 2026');
    // The chip's label and colour come from the status map.
    component.selectDetailTab('applications');
    fixture.detectChanges();
    const chip = (fixture.nativeElement as HTMLElement).querySelector('.detail-table .status-pill');
    expect(chip?.textContent?.trim()).toBe('Released');
    expect(chip?.classList.contains('tone-green')).toBe(true);
    expect(chip?.classList.contains('status-pill')).toBe(true);
  });

  // ── Businesses > Create (ED-02, ED-37, API 6 and 10) ──────────────────────

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** Answers the reads a save makes afterwards (detail, then list), one after another. */
  async function drain(http: HttpTestingController, business = realBusiness()): Promise<void> {
    for (let round = 0; round < 3; round += 1) {
      await tick();
      http.match((r) => r.method === 'GET').forEach((r) => r.flush(
        r.request.url.endsWith('/staff/businesses') ? { data: [business] } : { ...business, applications: [] },
      ));
    }
  }

  function fillCreateForm(component: any, over: Record<string, string> = {}): void {
    component.openCreate();
    Object.assign(component.newBusiness, {
      businessName: '  Dela  Cruz   Sari-Sari Store ',
      type: 'Retail',
      street: ' Purok 2,   Rizal St ',
      registrationNumber: ' dti-1234 5678 ',
      dateRegistered: '2026-11-04',
      ownerFirstName: 'Juan',
      ownerMiddleName: 'Santos',
      ownerLastName: 'Dela Cruz',
      ownerSuffix: 'Jr.',
      contactEmail: 'Juan@Example.com',
      contactPhone: '+63 917 123 4567',
      barangay: 'Sabang',
      ...over,
    });
  }

  const created = (over: Record<string, unknown> = {}) => ({
    businessId: 'BIZ-NEW', applicantId: 'APL-NEW', ownerNextStep: null, ...over,
  });

  it('sends the owner\'s four name parts, never a name split at the first space, and the number as typed', async () => {
    const { component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    fillCreateForm(component);
    const saving = component.createBusiness();
    await tick();
    const req = http.expectOne((r) => r.method === 'POST' && r.url === '/staff/businesses');
    expect(req.request.body.owner).toEqual({
      firstName: 'Juan',
      middleName: 'Santos',
      lastName: 'Dela Cruz',
      suffix: 'Jr.',
      email: 'juan@example.com',
      mobileNumber: '09171234567',
    });
    expect(req.request.body.business).toEqual({
      name: 'Dela Cruz Sari-Sari Store',
      category: 'Retail',
      street: 'Purok 2, Rizal St',
      barangay: 'Sabang',
      city: TEST_CITY,
      province: TEST_PROVINCE,
      // API 16: the server trims and compares by key; nothing upper-cased here.
      registrationNumber: ' dti-1234 5678 ',
      dateRegistered: '2026-11-04',
    });
    req.flush(created());
    await drain(http);
    await saving;
    expect(component.view()).toBe('list');
  });

  it('leaves out the middle name and suffix when none, and sends no placeholder phone', async () => {
    const { component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    fillCreateForm(component, { ownerMiddleName: '  ', ownerSuffix: '', contactPhone: '' });
    const saving = component.createBusiness();
    await tick();
    const req = http.expectOne((r) => r.method === 'POST' && r.url === '/staff/businesses');
    expect('middleName' in req.request.body.owner).toBe(false);
    expect('suffix' in req.request.body.owner).toBe(false);
    expect(req.request.body.owner.mobileNumber).toBeUndefined();
    req.flush(created());
    await drain(http);
    await saving;
  });

  it('refuses a blank registration number here, never sending "PENDING" (ED-37)', async () => {
    const { component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    fillCreateForm(component, { registrationNumber: '   ' });
    await component.createBusiness();
    http.expectNone((r) => r.method === 'POST' && r.url === '/staff/businesses');
    expect(component.registrationNumberError()).toContain('registration number');
    expect(component.view()).toBe('create');
  });

  it('shows a number already on record (409) beside the box and keeps the form open (API 10)', async () => {
    const { fixture, component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    fillCreateForm(component);
    const saving = component.createBusiness();
    await tick();
    const detail = 'This registration number is already on record for another business.';
    http.expectOne((r) => r.method === 'POST' && r.url === '/staff/businesses').flush(
      { type: 'https://errors.ebpco/conflict', title: 'The resource is not in a state that permits this', status: 409, detail },
      { status: 409, statusText: 'Conflict' },
    );
    await saving;
    expect(component.view()).toBe('create');
    expect(component.registrationNumberError()).toBe(detail);
    expect(component.newBusiness.ownerLastName).toBe('Dela Cruz');
    fixture.detectChanges();
    const shown = (fixture.nativeElement as HTMLElement).querySelector('#business-reg-number-error');
    expect(shown?.textContent).toContain(detail);
  });

  it('links the business a 409 names as holding the number (API 28)', async () => {
    const { fixture, component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    fillCreateForm(component);
    const saving = component.createBusiness();
    await tick();
    const detail = 'This registration number is already on record for "Reyes Hardware". Open that business instead.';
    http.expectOne((r) => r.method === 'POST' && r.url === '/staff/businesses').flush(
      {
        type: 'https://errors.ebpco/conflict', title: 'The resource is not in a state that permits this', status: 409, detail,
        reason: 'registration-taken', businessId: 'BIZ-OLD', businessName: 'Reyes Hardware',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await saving;
    fixture.detectChanges();
    const shown = (fixture.nativeElement as HTMLElement).querySelector('#business-reg-number-error');
    expect(shown?.textContent).toContain(detail);
    const link = shown?.querySelector('a.taken-link');
    expect(link?.textContent?.trim()).toBe('Open Reyes Hardware');
    expect(link?.getAttribute('href')).toBe('/businesses/BIZ-OLD');
  });

  it('a 409 from an older server (no business named) shows the sentence without a link', async () => {
    const { fixture, component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    fillCreateForm(component);
    const saving = component.createBusiness();
    await tick();
    const detail = 'This registration number is already on record for another business.';
    http.expectOne((r) => r.method === 'POST' && r.url === '/staff/businesses').flush(
      { type: 'https://errors.ebpco/conflict', title: 'The resource is not in a state that permits this', status: 409, detail },
      { status: 409, statusText: 'Conflict' },
    );
    await saving;
    fixture.detectChanges();
    expect(component.registrationTakenBy()).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('a.taken-link')).toBeNull();
  });

  it('opens the business a /businesses/:id link names, read from the server when not in the list', async () => {
    const { fixture, component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    const other = { ...realBusiness({ id: 'BIZ-OLD', name: 'Reyes Hardware' }), applications: [] };
    fixture.componentRef.setInput('id', 'BIZ-OLD');
    fixture.detectChanges();
    for (let round = 0; round < 3; round += 1) {
      await tick();
      http.match('/staff/businesses/BIZ-OLD').forEach((r) => r.flush(other));
    }
    expect(component.view()).toBe('detail');
    expect(component.selectedBusiness()?.id).toBe('BIZ-OLD');
  });

  it('shows the server\'s same-name warning and a name check after the save, without blocking it', async () => {
    const { fixture, component } = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [] }));
    const http = TestBed.inject(HttpTestingController);
    fillCreateForm(component);
    const saving = component.createBusiness();
    await tick();
    const message = 'This owner already has a business named "Dela Cruz Sari-Sari Store". Check that it is not the same business.';
    http.expectOne((r) => r.method === 'POST' && r.url === '/staff/businesses').flush(created({
      ownerNameUnsure: true,
      warnings: [{ code: 'same-name', message, businessId: 'BIZ-OLD' }],
    }));
    await drain(http);
    await saving;
    expect(component.view()).toBe('list');
    const notices = component.saveNotices();
    expect(notices.length).toBe(2);
    expect(notices[0]).toEqual({ text: message, businessId: 'BIZ-OLD' });
    expect(notices[1].text).toContain('Check the owner\'s name');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.save-notices')?.textContent).toContain(message);
  });

  // ── Edit Business (ED-08, ED-13) ──────────────────────────────────────────

  it('saves the trimmed, space-collapsed name and street, with the LGU's city and province fixed', async () => {
    const { fixture, component } = await mountReal((http) =>
      http.expectOne('/staff/businesses').flush({ data: [realBusiness()] }),
    );
    const http = TestBed.inject(HttpTestingController);
    component.openDetail(component.businessRows()[0]);
    fixture.detectChanges();
    http.expectOne('/staff/businesses/BIZ-1').flush({ ...realBusiness(), applications: [] });
    await tick();
    component.startEditBusiness();
    component.editForm.set({ name: '  Reyes   Hardware ', category: 'Retail', street: ' 12   Rizal St ', barangay: 'Sabang' });
    const saving = component.saveEditBusiness();
    await tick();
    const req = http.expectOne((r) => r.method === 'PATCH' && r.url === '/staff/businesses/BIZ-1');
    expect(req.request.body).toEqual({
      name: 'Reyes Hardware', category: 'Retail', street: '12 Rizal St', barangay: 'Sabang',
      city: TEST_CITY, province: TEST_PROVINCE,
    });
    req.flush(realBusiness({ name: 'Reyes Hardware', category: 'Retail', street: '12 Rizal St' }));
    await drain(http);
    await saving;
    expect(component.editingBusiness()).toBe(false);
  });

  async function openEdit() {
    const mounted = await mountReal((http) => http.expectOne('/staff/businesses').flush({ data: [realBusiness()] }));
    const http = TestBed.inject(HttpTestingController);
    mounted.component.openDetail(mounted.component.businessRows()[0]);
    mounted.fixture.detectChanges();
    http.expectOne('/staff/businesses/BIZ-1').flush({ ...realBusiness(), applications: [] });
    await tick();
    mounted.component.startEditBusiness();
    mounted.component.editForm.set({ name: 'Reyes Hardware', category: 'Retail', street: '12 Rizal St', barangay: 'Poblacion' });
    return { ...mounted, http };
  }

  it('shows the same-name warning a staff edit returns, after the save (API 29)', async () => {
    const { fixture, component, http } = await openEdit();
    const saving = component.saveEditBusiness();
    await tick();
    const message = 'This owner already has a business named "Reyes Hardware". Check that it is not the same business.';
    http.expectOne((r) => r.method === 'PATCH' && r.url === '/staff/businesses/BIZ-1').flush({
      ...realBusiness({ name: 'Reyes Hardware' }), warnings: [{ code: 'same-name', message, businessId: 'BIZ-2' }],
    });
    await drain(http);
    await saving;
    expect(component.editingBusiness()).toBe(false);
    expect(component.saveNotices()).toEqual([{ text: message, businessId: 'BIZ-2' }]);
    fixture.detectChanges();
    const notices = (fixture.nativeElement as HTMLElement).querySelector('.save-notices');
    expect(notices?.textContent).toContain(message);
    expect(notices?.textContent).toContain('Open That Business');
  });

  it('keeps the edit open on a 409 and links the business holding the number (API 28)', async () => {
    const { fixture, component, http } = await openEdit();
    const saving = component.saveEditBusiness();
    await tick();
    const detail = 'This registration number is already on record for "Santos Bakery". Open that business instead.';
    http.expectOne((r) => r.method === 'PATCH' && r.url === '/staff/businesses/BIZ-1').flush(
      {
        type: 'https://errors.ebpco/conflict', title: 'The resource is not in a state that permits this', status: 409, detail,
        reason: 'registration-taken', businessId: 'BIZ-9', businessName: 'Santos Bakery',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await saving;
    expect(component.editingBusiness()).toBe(true);
    expect(component.editError()).toBe(detail);
    fixture.detectChanges();
    const link = (fixture.nativeElement as HTMLElement).querySelector('.field.error a.taken-link');
    expect(link?.textContent?.trim()).toBe('Open Santos Bakery');
    expect(link?.getAttribute('href')).toBe('/businesses/BIZ-9');
  });
});
