import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { HolderLinkPanel } from './holder-link-panel';

/**
 * "Link to an account" (migration 069; backend 174cf81): a suggested citizen
 * is linked by applicant id, one the officer found in the Citizens list by
 * account id -- and the confirm names the citizen and their barangay.
 */

const HOLDER = 'b1111111-1111-4111-8111-111111111111';
const ACCOUNT = 'c1111111-1111-4111-8111-111111111111';

const holderDetail = (candidates: unknown[] = []) => ({
  holder: { id: HOLDER, name: 'MARIA ELENA DELA CRUZ', barangay: 'Poblacion', birthDate: null, mobile: null, email: null, importRef: 'IMP-2026-0001' },
  records: {
    permits: [{
      id: 'p1', referenceNumber: 'PRE-2019-000001', permitType: 'Building Permit', permitNumber: 'BP-2019-0412',
      dateIssued: '2019-03-14', validUntil: null, location: null, scopeOfWork: null, businessName: null, issuedBy: null, registerRef: null,
    }],
    businesses: [],
  },
  linkedTo: null,
  candidates,
});

type Fixture = ReturnType<typeof TestBed.createComponent<HolderLinkPanel>>;

async function settle(fixture: Fixture): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('HolderLinkPanel', () => {
  let fixture: Fixture;
  let component: any;
  let http: HttpTestingController;
  const text = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';

  async function mount(candidates: unknown[] = []): Promise<void> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [HolderLinkPanel],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(HolderLinkPanel);
    fixture.componentRef.setInput('holderId', HOLDER);
    fixture.componentRef.setInput('canKeep', true);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await settle(fixture);
    http.expectOne((r) => r.url === `/staff/records/holders/${HOLDER}`).flush(holderDetail(candidates));
    await settle(fixture);
  }

  afterEach(() => http.verify());

  it('finds a citizen the matcher did not suggest, shows their barangay, and links by account id', async () => {
    await mount();
    expect(text()).toContain('Search for another citizen');

    component.searchText.set('santos');
    void component.search();
    const search = http.expectOne((r) => r.url === '/staff/citizens');
    expect(search.request.params.get('search')).toBe('santos');
    search.flush({
      rows: [
        {
          id: ACCOUNT, firstName: 'Maria', lastName: 'Santos', email: 'maria.santos@example.ph', emailVerified: true,
          mobileVerified: false, status: 'active', hasPhoto: false, erasedAt: null, registeredAt: '2026-01-15T00:00:00.000Z',
          businessCount: 0, applicationCount: 0, accountVerification: 'verified',
        },
        {
          id: 'c9999999-9999-4999-8999-999999999999', firstName: 'Gone', lastName: 'Santos', email: 'x@example.ph',
          emailVerified: false, mobileVerified: false, status: 'disabled', hasPhoto: false, erasedAt: '2026-02-01T00:00:00.000Z',
          registeredAt: '2026-01-15T00:00:00.000Z', businessCount: 0, applicationCount: 0,
        },
      ],
      page: 1, pageSize: 8, total: 2,
    });
    await settle(fixture);
    expect(text()).toContain('Maria Santos');
    // An erased account is never offered.
    expect(text()).not.toContain('Gone Santos');

    void component.pickFound(component.results()[0]);
    http.expectOne((r) => r.url === `/staff/citizens/${ACCOUNT}`).flush({
      id: ACCOUNT, firstName: 'Maria', middleName: 'Cruz', lastName: 'Santos', barangay: 'Poblacion',
    });
    await settle(fixture);
    expect(component.choiceLabel()).toBe('Maria Cruz Santos (Barangay Poblacion)');
    expect(text()).toContain('To: Maria Cruz Santos (Barangay Poblacion)');

    const linkButton = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.records-dialog-foot .btn-primary')][0]!;
    expect(linkButton.disabled).toBe(false);
    linkButton.click();
    fixture.detectChanges();
    expect(text()).toContain('Link to Maria Cruz Santos (Barangay Poblacion)?');

    void component.link();
    const link = http.expectOne((r) => r.url === `/staff/records/holders/${HOLDER}/link`);
    // Every record ticked: the citizen alone, by account id.
    expect(link.request.body).toEqual({ accountId: ACCOUNT });
    link.flush({ permits: 1, businesses: 0 });
    await settle(fixture);
    http.expectOne((r) => r.url === `/staff/records/holders/${HOLDER}`).flush(holderDetail());
    await settle(fixture);
  });

  it('links a suggested citizen by applicant id, naming only the records still ticked', async () => {
    await mount([{
      applicantId: 'a1111111-1111-4111-8111-111111111111', accountId: ACCOUNT, name: 'Maria Elena Dela Cruz',
      barangay: 'Poblacion', verification: 'verified', strength: 'strong', reasons: ['same name', 'same barangay'],
    }]);
    expect(component.choiceLabel()).toBe('Maria Elena Dela Cruz (Barangay Poblacion)');

    component.toggle('permits', 'p1');
    expect(component.selectedCount()).toBe(0);
    component.toggle('permits', 'p1');

    void component.link();
    const link = http.expectOne((r) => r.url === `/staff/records/holders/${HOLDER}/link`);
    expect(link.request.body).toEqual({ applicantId: 'a1111111-1111-4111-8111-111111111111' });
    link.flush({ permits: 1, businesses: 0 });
    await settle(fixture);
    http.expectOne((r) => r.url === `/staff/records/holders/${HOLDER}`).flush(holderDetail());
    await settle(fixture);
  });
});
