import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { NOT_SENT, StaffApplicationsApi } from './staff-applications.api';
import { CASTILLA_TEST_SETTINGS } from '../lgu/lgu-settings.testing';

/** The LGU these fixtures live in: the test preset (core/lgu/lgu-settings.testing.ts). */
const TOWN = CASTILLA_TEST_SETTINGS.lgu!.name;
const PROVINCE = CASTILLA_TEST_SETTINGS.lgu!.province!.name;

/**
 * What the queue mapping actually produces.
 *
 * This is the only path by which real server data reaches the portal, and until
 * now nothing tested it — 308 tests passed while every server row carried a
 * `status` the rest of the app could not match and a `permitReleaseStatus` that
 * hid it from the release queue. A suite that never exercises the mapper proves
 * what the pages do with a record, never whether the record is right.
 *
 * Every assertion below fails against the mapper as it was written.
 */
describe('StaffApplicationsApi', () => {
  let api: StaffApplicationsApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), StaffApplicationsApi],
    });
    api = TestBed.inject(StaffApplicationsApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  /** A queue row with every field the server actually sends. */
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'APP-1',
    referenceNumber: 'BP-2026-0001',
    // What the wire actually sends: the service's INTERNAL key, not a
    // published name. The old fixture used 'Building Permit', which is a
    // service_domain value and not a permit type at all.
    permitType: 'New Construction',
    applicationAction: 'New',
    lifecycleStatus: 'Submitted',
    businessName: 'Villanueva Hardware',
    applicantName: 'Raul Villanueva',
    location: 'Barangay Poblacion',
    submittedAt: '2026-08-01T00:00:00.000Z',
    assessedAmountCentavos: null,
    paymentVerified: false,
    ...over,
  });

  const fetchOne = async (over: Record<string, unknown> = {}) => {
    const pending = api.page({ limit: 10 });
    const req = http.expectOne((r) => r.url === '/staff/applications');
    expect(req.request.method).toBe('GET');
    req.flush({ items: [row(over)], nextCursor: null });
    const { rows } = await pending;
    return rows[0];
  };

  it('projects status to the 3-value CoarseStatus, not the raw lifecycle status', async () => {
    // The dashboard counters and the status filter bucket on
    // 'Approved' | 'Under Review' | 'Rejected'. A row carrying its lifecycle
    // status here matches none of them and is silently uncounted.
    const submitted = await fetchOne({ lifecycleStatus: 'Submitted' });
    expect(submitted.status).toBe('Under Review');

    const ready = await fetchOne({ lifecycleStatus: 'Ready for Release' });
    expect(ready.status).toBe('Approved');

    const cancelled = await fetchOne({ lifecycleStatus: 'Cancelled' });
    expect(cancelled.status).toBe('Rejected');
  });

  it('derives permitReleaseStatus so the release queue can see server rows', async () => {
    // The Permit Release Queue filters on `permitReleaseStatus !== 'Not Ready'`.
    // Defaulting every row to 'Not Ready' made it permanently empty of real data.
    expect((await fetchOne({ lifecycleStatus: 'Ready for Release' })).permitReleaseStatus)
      .toBe('Ready for Release');
    expect((await fetchOne({ lifecycleStatus: 'Released' })).permitReleaseStatus).toBe('Released');
    expect((await fetchOne({ lifecycleStatus: 'Completed' })).permitReleaseStatus).toBe('Released');
    expect((await fetchOne({ lifecycleStatus: 'Submitted' })).permitReleaseStatus).toBe('Not Ready');
  });

  it('keeps the permit reference the server sends', async () => {
    // Mapped all along, but ApplicationRecord did not declare it, so no
    // template could bind it and the value was discarded on arrival.
    const record = await fetchOne({ referenceNumber: 'BP-2026-0042' });
    expect(record.referenceNumber).toBe('BP-2026-0042');
  });

  it('says the evaluation stage is unknown rather than guessing Initial', async () => {
    // The queue sends neither. Stamping 'Initial' counted every server row under
    // Initial Evaluation and kept it out of every later queue.
    const record = await fetchOne();
    expect(record.evaluationStage).toBeNull();
    expect(record.evaluationResult).toBeNull();
  });

  it('refuses an internal permit key rather than casting it into the union', async () => {
    // The service keys records on 'Civil/Structural'; PermitType holds the
    // published 'Civil / Structural Permit'. A cast used to let the
    // key through, and REQUIREMENTS_CATALOG[key] is undefined — whose callers
    // dereference it. A TypeError on real data, not a silent miss.
    const record = await fetchOne({ permitType: 'Civil/Structural' });
    expect(record.permitType).toBeNull();
    expect(record.type).toBeNull();
  });

  it('uses permitTypeName the moment the service sends it', async () => {
    const record = await fetchOne({
      permitType: 'Civil/Structural',
      permitTypeName: 'Civil / Structural Permit',
    });
    expect(record.permitType).toBe('Civil / Structural Permit');
    expect(record.type).toBe('Civil / Structural Permit');
  });

  it('ignores a permitTypeName that is not in the published vocabulary', async () => {
    // Two internal keys have no agreed published name. A client that trusted
    // whatever arrived would put an unpublished string in a published field.
    const record = await fetchOne({ permitType: 'X', permitTypeName: 'Sanitary/Plumbing' });
    expect(record.permitType).toBeNull();
  });

  it('still accepts a row that already speaks the published vocabulary', async () => {
    expect((await fetchOne({ permitType: 'Electrical Permit' })).type).toBe('Electrical Permit');
  });

  it('refuses a lifecycle status it does not recognise, loudly', async () => {
    // The vocabularies match today, so this is a drift tripwire: an
    // unrecognised status means the portal is older than the service. Coercing
    // would have shown the row as 'Under Review' — a confident claim about
    // where the application stands, made on no evidence.
    const pending = api.page({ limit: 10 });
    const req = http.expectOne((r) => r.url === '/staff/applications');
    req.flush({ items: [row({ lifecycleStatus: 'Awaiting Barangay Endorsement' })], nextCursor: null });
    await expect(pending).rejects.toThrow(/does not recognise: "Awaiting Barangay Endorsement"/);
  });

  it('accepts every terminal status, which the happy-path sequence omits', async () => {
    // LIFECYCLE_SEQUENCE holds only the 15-step happy path. Validating against
    // it would refuse 'Rejected', 'Cancelled', 'Expired' and 'Revision
    // Required' — all perfectly valid.
    for (const status of ['Rejected', 'Cancelled', 'Expired', 'Revision Required']) {
      const record = await fetchOne({ lifecycleStatus: status });
      expect(record.lifecycleStatus).toBe(status);
    }
  });

  it('accepts Out for Delivery (migration 070) with how the permit is received', async () => {
    // An older portal threw on this status and failed the whole queue load the
    // first time a permit went to a courier.
    const delivered = await fetchOne({
      lifecycleStatus: 'Out for Delivery',
      receiveBy: 'delivery',
      delivery: { status: 'out-for-delivery', courier: 'LBC Express', trackingNumber: '123', city: TOWN, province: PROVINCE },
    });
    expect(delivered.lifecycleStatus).toBe('Out for Delivery');
    expect(delivered.status).toBe('Approved');
    expect(delivered.permitReleaseStatus).toBe('Released');
    expect(delivered.receiveBy).toBe('delivery');
    expect(delivered.delivery?.courier).toBe('LBC Express');
  });

  it('reads a row from an older server, which says nothing about delivery, as a pick-up', async () => {
    const row = await fetchOne({ lifecycleStatus: 'Ready for Release' });
    expect(row.receiveBy).toBe('pickup');
    expect(row.delivery).toBeNull();
  });

  it('refuses an application action the union does not contain', async () => {
    expect((await fetchOne({ applicationAction: 'Reissuance' })).applicationAction).toBeNull();
    expect((await fetchOne({ applicationAction: 'Renewal' })).applicationAction).toBe('Renewal');
  });

  it('derives paymentStatus from the two fields the row does carry', async () => {
    expect((await fetchOne({ paymentVerified: true })).paymentStatus).toBe('Paid');
    expect((await fetchOne({ assessedAmountCentavos: null })).paymentStatus)
      .toBe('Not Yet Available');
    expect((await fetchOne({ assessedAmountCentavos: 50_000 })).paymentStatus)
      .toBe('Pending Verification');
  });

  it('marks absent fields as not-sent rather than blank', async () => {
    // A blank cell reads as "none"; these are "the server did not send it".
    const record = await fetchOne({ businessName: null, location: null });
    expect(record.businessName).toBe(NOT_SENT);
    expect(record.location).toBe(NOT_SENT);
    expect(record.officer).toBe(NOT_SENT);
  });

  it('keeps a missing submission date out of the sort order rather than dating it today', async () => {
    const record = await fetchOne({ submittedAt: null });
    expect(record.dateSubmitted).toBe(NOT_SENT);
    expect(record.dateValue.getTime()).toBe(0);
  });
});
