import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { CitizenEarlierRecords, groupByHolder } from './citizen-earlier-records';
import { CitizenRecords, EarlierBusiness, EarlierPermit } from '../../core/api/staff-records.api';

/**
 * A citizen's records from before eBPCO (migration 069): the linked ones come
 * with the register person they belong to (backend 174cf81), and that
 * person's records are unlinked together, in one request.
 */

const H1 = 'b1111111-1111-4111-8111-111111111111';
const H2 = 'b2222222-2222-4222-8222-222222222222';

const permit = (id: string, holderId?: string): EarlierPermit => ({
  id, referenceNumber: `PRE-2019-${id}`, permitType: 'Building Permit', permitNumber: `BP-${id}`, dateIssued: '2019-03-14',
  validUntil: null, location: null, scopeOfWork: null, businessName: null, issuedBy: null, registerRef: null,
  ...(holderId ? { holderId } : {}),
});
const business = (id: string, holderId?: string): EarlierBusiness => ({
  id, name: `Store ${id}`, registrationNumber: `DTI-${id}`, dateRegistered: '2015-06-01', barangay: 'Poblacion', status: 'Active',
  ...(holderId ? { holderId } : {}),
});

describe('groupByHolder', () => {
  it('puts one register person\'s permits and businesses together, and a record without one alone', () => {
    const groups = groupByHolder([permit('p1', H1), permit('p2', H2), permit('p3', H1), permit('p4')], [business('b1', H1)]);
    expect(groups.map((g) => [g.holderId, g.permits.map((p) => p.id), g.businesses.map((b) => b.id)])).toEqual([
      [H1, ['p1', 'p3'], ['b1']],
      [H2, ['p2'], []],
      [null, ['p4'], []],
    ]);
  });
});

describe('CitizenEarlierRecords — unlink per register person', () => {
  it('unlinks all of one person\'s records in a single request, named by id', async () => {
    TestBed.configureTestingModule({
      imports: [CitizenEarlierRecords],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(CitizenEarlierRecords);
    const records: CitizenRecords = {
      applicantId: 'a1111111-1111-4111-8111-111111111111',
      linked: { permits: [permit('p1', H1), permit('p2', H1), permit('p9', H2)], businesses: [business('b1', H1)] },
      suggestions: [],
      claims: [],
    };
    fixture.componentRef.setInput('records', records);
    fixture.componentRef.setInput('canKeep', true);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    const el = fixture.nativeElement as HTMLElement;

    const buttons = [...el.querySelectorAll<HTMLButtonElement>('.er-group-foot button')];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Unlink all 3', 'Unlink']);

    buttons[0]!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    expect(el.textContent).toContain('Unlink these 3 records?');

    const component = fixture.componentInstance as unknown as { unlink(reason: string): Promise<void> };
    void component.unlink('Same name, different person');
    const req = http.expectOne((r) => r.url === `/staff/records/holders/${H1}/unlink`);
    expect(req.request.body).toEqual({
      reason: 'Same name, different person', applicationIds: ['p1', 'p2'], businessIds: ['b1'],
    });
    req.flush({ permits: 2, businesses: 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // No record was read first: the holder came with the list.
    http.verify();
  });
});
