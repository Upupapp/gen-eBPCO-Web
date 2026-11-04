import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { Dashboard } from './dashboard';
import { ApplicationStore } from '../../core/domain/application-store';
import { ApplicationRecord, withProjectedFields } from '../../core/domain/application.model';
import { SessionService } from '../../core/session/session.service';
import { StaffRole } from '../../core/session/permissions';

/**
 * The dashboard's overdue panel.
 *
 * It rendered "Nothing overdue right now." whenever its list came back empty,
 * and against live data the list is ALWAYS empty: the panel requires
 * `evaluationResult === 'Pending'`, and the queue endpoint sends no review
 * state at all — `staff-applications.api.ts` sets it to null for every row.
 *
 * So the portal issued an all-clear on the LGU's backlog without having been
 * told one thing about it. These tests pin the difference between none and
 * unknown, which is the distinction the whole sweep turns on.
 */
const row = (over: Partial<ApplicationRecord> = {}): ApplicationRecord =>
  withProjectedFields({
    id: 'APP-1',
    businessId: 'BIZ-1',
    businessName: 'Villanueva Hardware',
    applicantId: 'APL-1',
    applicant: 'Raul Villanueva',
    location: 'Barangay Poblacion',
    permitType: 'Building Permit',
    applicationAction: 'New',
    officer: 'Engr. Tester',
    dateSubmitted: '2026-08-01',
    dateValue: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    lifecycleStatus: 'Under Evaluation',
    evaluationStage: null,
    evaluationResult: null,
    ...over,
  } as ApplicationRecord);

function mount(rows: ApplicationRecord[]) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [Dashboard],
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  });
  TestBed.inject(ApplicationStore).replaceApplications(rows);
  const fixture = TestBed.createComponent(Dashboard);
  fixture.detectChanges();
  return (fixture.nativeElement as HTMLElement).textContent ?? '';
}

describe('Dashboard — overdue panel', () => {
  it('does not claim an all-clear, nor say "unknown", when the rows carry no review state', () => {
    // Exactly what the live queue returns: real applications, null review state,
    // and the evaluation queue has not answered: the panel is not shown at all.
    const text = mount([row(), row({ id: 'APP-2' })]);

    expect(text).not.toContain('Nothing overdue right now');
    expect(text).not.toContain('Overdue work unknown');
    expect(text).not.toContain('Overdue reviews');
  });

  it('counts real overdue reviews from the evaluation queue, by the Evaluations page’s stage names', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    TestBed.inject(ApplicationStore).replaceApplications([row(), row({ id: 'APP-2', applicant: 'Ana Reyes' })]);
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();
    const day = 24 * 60 * 60 * 1000;
    const evalRow = (over: Record<string, unknown>) => ({
      applicationId: 'APP-1', referenceNumber: 'E-BPCO-2026-000001', permitType: 'Building Permit',
      lifecycleStatus: 'Under Evaluation', applicantName: 'Raul Villanueva', businessId: null, businessName: null,
      submittedAt: new Date(Date.now() - 20 * day).toISOString(), evaluations: [], nextStage: 'Initial',
      requiredDocumentCount: 5, attachedDocumentCount: 5, ...over,
    });
    for (const req of TestBed.inject(HttpTestingController).match((r) => r.url === '/staff/evaluations')) {
      req.flush({
        items: [
          evalRow({
            nextStage: 'OBO',
            evaluations: [{ id: 'E1', stage: 'Fire Safety', result: 'Passed', remarks: null,
              evaluatedAt: new Date(Date.now() - 8 * day).toISOString() }],
          }),
          // Decided two days ago: not overdue.
          evalRow({
            applicationId: 'APP-2', applicantName: 'Ana Reyes', nextStage: 'Zoning',
            evaluations: [{ id: 'E2', stage: 'Initial', result: 'Passed', remarks: null,
              evaluatedAt: new Date(Date.now() - 2 * day).toISOString() }],
          }),
        ],
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(text).toContain("Raul Villanueva's application is waiting at OBO Evaluation for 8 days");
    expect(text).not.toContain("Ana Reyes's application is waiting");
    expect(text).not.toContain('OBO Review');
  });

  it('says nothing is overdue once the evaluation queue answers with nothing waiting too long', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    TestBed.inject(ApplicationStore).replaceApplications([row()]);
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();
    for (const req of TestBed.inject(HttpTestingController).match((r) => r.url === '/staff/evaluations')) {
      req.flush({ items: [] });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Nothing overdue right now');
  });

  it('says nothing is overdue when there is genuinely nothing to be overdue', () => {
    // No applications at all: nothing CAN be overdue, so the all-clear is true.
    expect(mount([])).toContain('Nothing overdue right now');
  });

  it('still reports real overdue work when review state is present', () => {
    const text = mount([row({ evaluationResult: 'Pending', evaluationStage: 'Zoning' })]);

    expect(text).toContain('Raul Villanueva');
    expect(text).not.toContain('Nothing overdue right now');
    expect(text).not.toContain('cannot be identified');
  });
});

/**
 * Migration 067: the officers who verify citizen accounts see how many are
 * waiting, and nobody else is asked about it.
 */
describe('Dashboard — citizen accounts waiting for verification', () => {
  async function mountAs(role: StaffRole | null, pending: number): Promise<{ text: string; asked: number }> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    if (role !== null) {
      const session = TestBed.inject(SessionService);
      session.devBypass();
      session.setRole(role);
    }
    TestBed.inject(ApplicationStore).replaceApplications([]);
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();
    const metrics = TestBed.inject(HttpTestingController).match((r) => r.url === '/staff/citizens/metrics');
    for (const req of metrics) {
      req.flush({
        total: 5, active: 5, disabled: 0, emailVerified: 5, mobileVerified: 0, newLast30Days: 1,
        pendingVerification: pending,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    return { text: (fixture.nativeElement as HTMLElement).textContent ?? '', asked: metrics.length };
  }

  it('shows an Administrator how many accounts are waiting', async () => {
    const { text, asked } = await mountAs('Administrator', 3);
    expect(asked).toBe(1);
    expect(text).toContain('Citizen accounts waiting for verification');
    expect(text).toContain('3');
  });

  it('says nothing when none are waiting', async () => {
    const { text } = await mountAs('Administrator', 0);
    expect(text).not.toContain('Citizen accounts waiting for verification');
  });

  it('does not ask, or show it, for an officer who cannot verify', async () => {
    const { text, asked } = await mountAs('Evaluator', 3);
    expect(asked).toBe(0);
    expect(text).not.toContain('Citizen accounts waiting for verification');
  });
});

/**
 * Records before eBPCO (migration 069): a card of its own, apart from the live
 * figures -- which never ask for imported records.
 */
describe('Dashboard — records before eBPCO', () => {
  async function mount(summary: object): Promise<{ text: string; queueSources: (string | null)[] }> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const session = TestBed.inject(SessionService);
    session.devBypass();
    session.setRole('Administrator');
    TestBed.inject(ApplicationStore).replaceApplications([]);
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    const queue = http.match((r) => r.url === '/staff/applications');
    for (const req of http.match((r) => r.url === '/staff/records/summary')) req.flush(summary);
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    return {
      text: (fixture.nativeElement as HTMLElement).textContent ?? '',
      queueSources: queue.map((r) => r.request.params.get('source')),
    };
  }

  it('shows what was imported and how much is linked', async () => {
    const { text, queueSources } = await mount({
      permits: { total: 120, linked: 30, byYear: [{ year: '2019', count: 70 }, { year: '2020', count: 50 }], byType: [] },
      businesses: { total: 30, linked: 0 }, holdersWaiting: 95, claimsPending: 2, imports: 2,
    });
    expect(text).toContain('Records before eBPCO');
    expect(text).toContain('also counted in the figures above');
    expect(text).toContain('120');
    expect(text).toContain('20%');
    expect(text).toContain('Claims waiting');
    expect(text).toContain('2019');
    // Whatever loads the queue here never asks for imported records.
    expect(queueSources.every((source) => source === null)).toBe(true);
  });

  it('says plainly when nothing has been imported', async () => {
    const { text } = await mount({
      permits: { total: 0, linked: 0, byYear: [], byType: [] }, businesses: { total: 0, linked: 0 },
      holdersWaiting: 0, claimsPending: 0, imports: 0,
    });
    expect(text).toContain('Nothing imported yet');
  });

  /** Owner, 4 Nov 2026: imported records reflect in the KPI cards and charts, not only in their own card. */
  it('adds imported permits to Total applications and Approved, and says how many came from before eBPCO', async () => {
    const { text } = await mount({
      permits: {
        total: 120, linked: 30, byYear: [{ year: '2019', count: 120 }],
        byType: [{ permitType: 'Building Permit', count: 120 }],
        byMonth: [{ month: '2019-03', count: 120 }],
        byStatus: [{ status: 'Completed', count: 120 }],
        byBusiness: [],
      },
      businesses: { total: 0, linked: 0 }, holdersWaiting: 0, claimsPending: 0, imports: 1,
    });
    expect(text).toContain('All time · 120 from before eBPCO');
    expect(text).toContain('Approved through Completed · 120 from before eBPCO');
  });

  it('adds nothing for an older server that gives no breakdown', async () => {
    const { text } = await mount({
      permits: { total: 0, linked: 0, byYear: [], byType: [] }, businesses: { total: 0, linked: 0 },
      holdersWaiting: 0, claimsPending: 0, imports: 0,
    });
    expect(text).not.toContain('from before eBPCO');
  });
});
