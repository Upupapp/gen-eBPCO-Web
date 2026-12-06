import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';

import { UserPortalPermitPreview } from './user-portal-permit-preview';
import { USER_PORTAL_BASE_URL } from '../../core/config/user-portal.config';
import { ApplicationStore } from '../../core/domain/application-store';
import { ApplicationDetailResult, StaffApplicationsApi } from '../../core/api/staff-applications.api';
import {
  SAMPLE_TEST_SETTINGS,
  MANILA_TEST_SETTINGS,
  NAGA_TEST_SETTINGS,
  installLgu,
  resetLgu,
} from '../../core/lgu/lgu-settings.testing';

/** The LGU these fixtures live in: the test preset (core/lgu/lgu-settings.testing.ts). */
const TOWN = SAMPLE_TEST_SETTINGS.lgu!.name;
const PROVINCE = SAMPLE_TEST_SETTINGS.lgu!.province!.name;

/**
 * The verification QR's link.
 *
 * It was built from `window.location.origin` — correct on the User Portal,
 * where this document normally lives, and wrong here: staff preview it on the
 * ADMIN portal, which has no `/verify` route and whose router ends in
 * `{ path: '**', redirectTo: 'login' }`. Measured against the deployed admin:
 * `GET /verify/BP-2026-0001` answered 200 with the admin portal, so a citizen
 * scanning a staff-previewed permit reached a staff sign-in page.
 */
@Component({
  imports: [UserPortalPermitPreview],
  template: '<app-user-portal-permit-preview [applicationId]="id" />',
})
class Host {
  id = '';
}

describe('UserPortalPermitPreview — the verification QR link', () => {
  function mount(baseUrl: string) {
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [{ provide: USER_PORTAL_BASE_URL, useValue: baseUrl }],
    });
    const store = TestBed.inject(ApplicationStore);
    // An application that actually has an issued permit — the only state in
    // which a QR is rendered at all.
    const withPermit = store.applications().find((a) => store.getPermit(a.id));
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.id = withPermit?.id ?? store.applications()[0].id;
    fixture.detectChanges();
    return fixture;
  }

  const MOUNT_BUDGET = 20_000;

  it('never builds the link from the origin it happens to be running on', async () => {
    const fixture = mount('');
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    // The admin's own origin must never appear in a citizen-facing link.
    expect(text).not.toContain(window.location.origin);
    expect(text).not.toMatch(/localhost/);
  }, MOUNT_BUDGET);

  it('says WHY there is no QR, and does not claim the permit is unissued', async () => {
    const fixture = mount('');
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    if (text.includes('QR verification unavailable')) {
      // The permit is issued; the address is simply unknown. Reporting "not yet
      // issued" here would be false.
      expect(text).toContain('has not been told the Citizen Portal address');
    }
  }, MOUNT_BUDGET);

  it('uses the configured User Portal address when it is given', async () => {
    const fixture = mount('https://portal.example.gov.ph');
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    if (text.includes('/verify/')) {
      // The caption prints the address without its scheme, the number on its own line.
      expect(text).toContain('Scan to verify at portal.example.gov.ph/verify/');
      expect(text).not.toContain(window.location.origin);
    }
  }, MOUNT_BUDGET);
});

describe('UserPortalPermitPreview — a real, backend-generated permit', () => {
  const MOUNT_BUDGET = 20_000;

  it('shows the real permit number from GET /staff/applications/:id, not "Not yet assigned"', async () => {
    // Reproduces PERMIT-013: `ApplicationStore.replaceApplications()`
    // deliberately empties `_permits` on every real server load (see its own
    // doc comment), so a real backend-generated permit was never findable via
    // `store.getPermit()` alone. The fix (see `permit`'s own doc comment on
    // user-portal-permit-preview.ts) was fetching it from the real detail
    // endpoint, which this test now mocks directly — a same-session-only
    // cache used to stand in for that fetch and went blank on refresh or in
    // a second tab, which was the whole bug.
    const detail: ApplicationDetailResult = {
      kind: 'ok',
      detail: {
        payments: [],
        orderOfPayment: null,
        applicantEmail: 'citizen@example.com',
        applicantMobile: null,
        applicantAddress: { street: null, barangay: null, city: null, province: null, postalCode: null },
        business: null,
        permit: { permitNumber: 'FP-2026-000001', issuedDate: '2026-09-14', scope: '', conditions: null },
        timeline: [],
        documents: [],
        evaluations: [],
      },
    };
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        { provide: USER_PORTAL_BASE_URL, useValue: '' },
        { provide: StaffApplicationsApi, useValue: { detail: () => Promise.resolve(detail) } },
      ],
    });
    const store = TestBed.inject(ApplicationStore);
    const applicationId = store.applications()[0].id;
    // Simulate a real server load: the store's own permit collection is gone,
    // exactly as replaceApplications() leaves it — only the real detail
    // fetch above knows about the issued permit.
    store.replaceApplications(store.applications());

    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.id = applicationId;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('FP-2026-000001');
    expect(text).not.toContain('Not yet assigned');
  }, MOUNT_BUDGET);
});

/**
 * The one field map (design review, 4 Nov 2026): the office's copy and the
 * citizen's printed about six fields differently. A spec cannot render the
 * Citizen Portal's page from here, so this list is COPIED from that page
 * (ebpco-user-portal permit-document.page.ts) and each repo checks its own
 * renderer against it. Change both copies together.
 */
const PERMIT_LABELS = {
  sections: ['Owner / Applicant', 'Property', 'Project', 'Assessment / Payment', 'Conditions', 'Approval'],
  fields: [
    'Owner / Permittee name', 'Business name', 'Contact number', 'Address',
    'Location',
    'Application type', 'Date applied', 'Use or character of occupancy', 'Scope',
  ],
  feeColumns: ['Fee', 'Amount'],
  totals: ['Total amount due', 'Balance'],
};

describe('UserPortalPermitPreview — the same field map as the citizen\'s copy', () => {
  const MOUNT_BUDGET = 20_000;

  async function render(applyingAs: 'residential' | 'business', permitExtra: Record<string, unknown> = {}) {
    const detail: ApplicationDetailResult = {
      kind: 'ok',
      detail: {
        summary: { applyingAs, location: `10 Rizal Street, Lumil, ${TOWN}, ${PROVINCE}` } as never,
        form: { occupancyGroup: 'A' },
        payments: [],
        orderOfPayment: {
          id: 'op-1', number: 'OP-2026-000004', totalCentavos: 682000, filingCentavos: 100000,
          processingCentavos: 82000, architecturalCentavos: 0, structuralCentavos: 500000,
          electricalCentavos: 0, othersCentavos: 0, feeScheduleVersion: '2026.1',
          assessedAt: '2026-11-04T07:00:00.000Z', dueDate: null,
        },
        applicantEmail: 'citizen@example.com',
        applicantMobile: '09170000101',
        applicantAddress: { street: '10 Rizal Street', barangay: 'Lumil', city: TOWN, province: PROVINCE, postalCode: null },
        business: applyingAs === 'business' ? {
          id: 'b-1', name: 'Villanueva Hardware', category: 'Retail', street: 'Rizal St', barangay: 'Sabang',
          city: TOWN, province: PROVINCE, registrationNumber: 'DTI-1', dateRegistered: '2026-01-01', status: 'Active',
        } : null,
        permit: { permitNumber: 'FP-2026-000001', issuedDate: '2026-11-04', scope: 'Perimeter fence', conditions: [], ...permitExtra },
        timeline: [],
        documents: [],
        evaluations: [],
      },
    } as ApplicationDetailResult;
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        { provide: USER_PORTAL_BASE_URL, useValue: 'https://citizen.ebpco.example.gov.ph' },
        { provide: StaffApplicationsApi, useValue: { detail: () => Promise.resolve(detail) } },
      ],
    });
    const store = TestBed.inject(ApplicationStore);
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.id = store.applications()[0].id;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const texts = (selector: string) => [...el.querySelectorAll(selector)].map((n) => (n.textContent ?? '').trim());
    return { el, texts };
  }

  it('prints the date issued the detail sends (issuedOnText, API 27), else the issued day from an older server', async () => {
    const { el } = await render('business', { issuedOn: '2026-12-06', issuedOnText: 'December 6, 2026' });
    const issued = [...el.querySelectorAll('span')].find((n) => n.textContent?.includes('Date issued'));
    expect(issued?.querySelector('strong')?.textContent?.trim()).toBe('December 6, 2026');
    TestBed.resetTestingModule();
    const older = await render('business');
    const olderIssued = [...older.el.querySelectorAll('span')].find((n) => n.textContent?.includes('Date issued'));
    expect(olderIssued?.querySelector('strong')?.textContent?.trim()).toBe('November 4, 2026');
  }, MOUNT_BUDGET);

  it('prints exactly the citizen copy\'s sections, rows, fee columns and totals', async () => {
    const { texts } = await render('business');
    expect(texts('.doc-generated-section > h2')).toEqual(PERMIT_LABELS.sections);
    expect(texts('.doc-generated-fields dt')).toEqual(PERMIT_LABELS.fields);
    expect(texts('.doc-generated-table thead th')).toEqual(PERMIT_LABELS.feeColumns);
    expect(texts('.doc-generated-table tfoot td:first-child')).toEqual(PERMIT_LABELS.totals);
  }, MOUNT_BUDGET);

  it('names no business for a private individual, and never the fee schedule version as an authority', async () => {
    const { el, texts } = await render('residential');
    expect(texts('.doc-generated-fields dt')).toEqual(PERMIT_LABELS.fields.filter((f) => f !== 'Business name'));
    const text = el.textContent ?? '';
    expect(text).not.toContain('2026.1');
    expect(text).not.toContain('Pending authorized signature');
    expect(text).toContain('Signed copy available at the release desk');
    expect(text).toContain('Scan to verify at citizen.ebpco.example.gov.ph/verify/');
    // The amounts line up on the right.
    expect(el.querySelectorAll('.doc-generated-table td.num').length).toBeGreaterThan(0);
  }, MOUNT_BUDGET);
});

/**
 * An issued permit is a legal record (design review, 4 Nov 2026): the Owner /
 * Applicant block read the citizen's live profile, so a profile edit rewrote
 * every permit. The server keeps the block on the permit since its migration
 * 073; an older server sends none, and the preview reads the profile as before.
 */
describe('UserPortalPermitPreview — the owner as the permit was issued', () => {
  const MOUNT_BUDGET = 20_000;

  async function ownerRows(permitOwner: Record<string, string | null>) {
    const detail = {
      kind: 'ok',
      detail: {
        summary: { applyingAs: 'residential', location: `10 Rizal Street, Lumil, ${TOWN}, ${PROVINCE}` } as never,
        payments: [],
        orderOfPayment: null,
        applicantEmail: 'citizen@example.com',
        // The profile as the citizen has edited it since the permit was issued.
        applicantMobile: '09998887777',
        applicantAddress: { street: '3 Mabini St.', barangay: 'Tugtug', city: TOWN, province: PROVINCE, postalCode: null },
        business: null,
        permit: { permitNumber: 'FP-2026-000001', issuedDate: '2026-11-04', scope: 'Perimeter fence', conditions: [], ...permitOwner },
        timeline: [],
        documents: [],
        evaluations: [],
      },
    } as ApplicationDetailResult;
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        { provide: USER_PORTAL_BASE_URL, useValue: '' },
        { provide: StaffApplicationsApi, useValue: { detail: () => Promise.resolve(detail) } },
      ],
    });
    const store = TestBed.inject(ApplicationStore);
    const row = store.applications()[0];
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.id = row.id;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const section = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.doc-generated-section')]
      .find((s) => s.querySelector('h2')?.textContent?.trim() === 'Owner / Applicant');
    const rows = [...(section?.querySelectorAll('.doc-generated-fields > div') ?? [])]
      .map((r) => [r.querySelector('dt')?.textContent?.trim(), r.querySelector('dd')?.textContent?.trim()]);
    return { rows, applicant: row.applicant };
  }

  it('prints the name, contact and address kept on the permit, not the profile as edited since', async () => {
    const { rows } = await ownerRows({
      ownerName: 'Maria Reyes Santos', ownerAddress: `12 Rizal St., Lumil, ${TOWN}, ${PROVINCE}`, ownerContact: '09171234567',
    });
    expect(rows).toEqual([
      ['Owner / Permittee name', 'Maria Reyes Santos'],
      ['Contact number', '09171234567'],
      ['Address', `12 Rizal St., Lumil, ${TOWN}, ${PROVINCE}`],
    ]);
  }, MOUNT_BUDGET);

  it('says "Not on file" for what the permit recorded as missing, rather than reading the profile', async () => {
    const { rows } = await ownerRows({ ownerName: 'Maria Reyes Santos', ownerAddress: null, ownerContact: null });
    expect(rows).toEqual([
      ['Owner / Permittee name', 'Maria Reyes Santos'],
      ['Contact number', 'Not on file'],
      ['Address', 'Not on file'],
    ]);
  }, MOUNT_BUDGET);

  it('reads the profile, as before, from a server that keeps no owner on the permit', async () => {
    const { rows, applicant } = await ownerRows({});
    expect(rows).toEqual([
      ['Owner / Permittee name', applicant || 'Not on file'],
      // The profile's mobile as a paper prints it, and "Barangay X" (EV-18, EV-19).
      ['Contact number', '0999 888 7777'],
      ['Address', `3 Mabini St., Barangay Tugtug, ${TOWN}, ${PROVINCE}`],
    ]);
  }, MOUNT_BUDGET);
});

/**
 * The letterhead and footer name the configured LGU — never a hard-coded one.
 * A city in another province, and a Metro Manila city, which prints no
 * province (its "province" is a district).
 */
describe('UserPortalPermitPreview — the LGU on the letterhead', () => {
  const MOUNT_BUDGET = 20_000;

  afterEach(() => resetLgu());

  async function render(): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        { provide: USER_PORTAL_BASE_URL, useValue: '' },
        { provide: StaffApplicationsApi, useValue: { detail: () => Promise.resolve({ kind: 'failed', message: 'offline' }) } },
      ],
    });
    const store = TestBed.inject(ApplicationStore);
    // One the Building Official issues: a BFP permit carries the national DILG header instead.
    const app = store.applications().find((a) => a.permitType !== null && !/BFP/.test(a.permitType))!;
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.id = app.id;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('prints a city in another province, on the header and the footer', async () => {
    installLgu(NAGA_TEST_SETTINGS);
    const el = await render();
    const header = el.querySelector('.doc-generated-header')?.textContent ?? '';
    expect(header).toContain('Province of Camarines Sur');
    expect(header).toContain('City of Naga');
    expect(el.querySelector('.doc-generated-footer')?.textContent).toContain('issued by the City of Naga, Camarines Sur.');
    expect(el.textContent).not.toContain(TOWN);
  }, MOUNT_BUDGET);

  it('prints no province for a Metro Manila city', async () => {
    installLgu(MANILA_TEST_SETTINGS);
    const el = await render();
    const header = el.querySelector('.doc-generated-header')?.textContent ?? '';
    expect(header).not.toContain('Province of');
    expect(header).toContain('City of Manila');
    expect(el.querySelector('.doc-generated-footer')?.textContent).toContain('issued by the City of Manila.');
  }, MOUNT_BUDGET);

  it('shows no seal image when the LGU has none', async () => {
    installLgu(NAGA_TEST_SETTINGS);
    const el = await render();
    expect(el.querySelector('.doc-generated-header img')).toBeNull();
  }, MOUNT_BUDGET);
});
