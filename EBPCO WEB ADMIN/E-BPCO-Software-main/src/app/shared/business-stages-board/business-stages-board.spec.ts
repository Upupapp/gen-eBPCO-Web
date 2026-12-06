import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BusinessStagesBoard } from './business-stages-board';
import { ApplicationStore } from '../../core/domain/application-store';
import { barangayOf } from '../../core/domain/application.model';
import { SAMPLE_TEST_BARANGAYS, SAMPLE_TEST_SETTINGS, installSampleLgu, resetLgu } from '../../core/lgu/lgu-settings.testing';

beforeEach(() => installSampleLgu());
afterEach(() => resetLgu());


// `protected` members are accessed via `as any` throughout — the
// standard pattern for exercising component-internal filter state from a
// spec without loosening the component's own public API.
describe('BusinessStagesBoard — combined filtering', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<BusinessStagesBoard>>;
  let component: any;
  let store: ApplicationStore;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BusinessStagesBoard],
      providers: [provideRouter([])],
    });
    fixture = TestBed.createComponent(BusinessStagesBoard);
    component = fixture.componentInstance;
    store = TestBed.inject(ApplicationStore);
    fixture.detectChanges();
  });

  it('defaults to showing every business regardless of barangay or date', () => {
    expect(component.barangayFilter()).toBe('All');
    expect(component.preset()).toBe('all');
    const total = component.totalCount();
    expect(total).toBeGreaterThan(0);
  });

  it('barangay options are the configured LGU’s barangays, sorted, with "All" first', () => {
    // Deliberately NOT derived from the application data any more — that was
    // how a city name (the old seed's own city-name placeholder, not
    // a real barangay) ended up as a filter option (found live 2026-09-20,
    // see this component's own module comment on `barangayOptions`). Every
    // real barangay has to be selectable regardless of whether the current
    // queue happens to hold an application from it yet.
    const options: string[] = component.barangayOptions();
    expect(options[0]).toBe('All');
    expect(options.slice(1)).toEqual(SAMPLE_TEST_BARANGAYS);
  });

  it('filtering narrows to real applications via the same barangayOf the board uses internally', () => {
    // `barangayOf` (application.model.ts) is exercised directly here rather
    // than through a second, options-derived expectation — see the test
    // above for why the dropdown's own options no longer come from the data.
    const counts = new Map<string, number>();
    for (const app of store.applications()) {
      const b = barangayOf(app);
      counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    expect(counts.size).toBeGreaterThan(0);
    for (const [b, n] of counts) {
      expect(SAMPLE_TEST_BARANGAYS).toContain(b);
      expect(n).toBeGreaterThan(0);
    }
  });

  it('filtering by one real barangay only returns applications from that barangay', () => {
    const [, oneBarangay] = component.barangayOptions();
    component.selectBarangay(oneBarangay);
    const columns = component.columns();
    for (const col of columns) {
      for (const app of col.apps) expect(barangayOf(app)).toBe(oneBarangay);
    }
  });

  it('combines the barangay filter with the evaluation-stage filter (both must match)', () => {
    const [, oneBarangay] = component.barangayOptions();
    component.selectBarangay(oneBarangay);
    component.selectStageFilter('Zoning');
    const columns = component.columns();
    for (const col of columns) {
      for (const app of col.apps) {
        expect(barangayOf(app)).toBe(oneBarangay);
        expect(app.evaluationStage).toBe('Zoning');
      }
    }
  });

  it('combines the barangay filter with a date preset (This Week) — every visible app falls in both filters', () => {
    const [, oneBarangay] = component.barangayOptions();
    component.selectBarangay(oneBarangay);
    component.selectPreset('week');
    const columns = component.columns();
    const totalVisible = columns.reduce((sum: number, c: any) => sum + c.apps.length, 0);
    // Not asserting a specific count (the seed is time-relative), just
    // that every visible row still satisfies the barangay filter.
    for (const col of columns) {
      for (const app of col.apps) expect(barangayOf(app)).toBe(oneBarangay);
    }
    expect(totalVisible).toBe(component.totalCount());
  });

  it('a custom date range narrows results and still respects the barangay filter simultaneously', () => {
    const [, oneBarangay] = component.barangayOptions();
    component.selectBarangay(oneBarangay);
    component.selectPreset('custom');
    const today = new Date().toISOString().slice(0, 10);
    component.draftStart.set(today);
    component.draftEnd.set(today);
    component.applyCustomRange();
    const columns = component.columns();
    for (const col of columns) {
      for (const app of col.apps) expect(barangayOf(app)).toBe(oneBarangay);
    }
  });

  it('status columns (Under Review/Approved/Rejected) partition every visible application exactly once', () => {
    const columns = component.columns();
    const seen = new Set<string>();
    for (const col of columns) {
      for (const app of col.apps) {
        expect(seen.has(app.id)).toBe(false); // never in two columns
        seen.add(app.id);
        expect(app.status).toBe(col.status);
      }
    }
  });

  it('clearFilter() resets stage, date, and barangay filters together', () => {
    const [, oneBarangay] = component.barangayOptions();
    component.selectBarangay(oneBarangay);
    component.selectStageFilter('OBO');
    component.selectPreset('last7');
    component.clearFilter();
    expect(component.barangayFilter()).toBe('All');
    expect(component.stageFilter()).toBe('All');
    expect(component.preset()).toBe('all');
  });

  it('shows an empty state (totalCount() === 0) for a barangay/stage combination with no real matches', () => {
    const [, oneBarangay] = component.barangayOptions();
    component.selectBarangay(oneBarangay);
    // Pick a stage this barangay's apps are guaranteed not to occupy by
    // exhausting every stage until one yields zero, rather than assuming
    // a specific stage — keeps the test valid across seed regeneration.
    const stages = ['Initial', 'Zoning', 'Fire Safety', 'OBO', 'Final Approval'];
    const barangayApps = store.applications().filter((a) => barangayOf(a) === oneBarangay);
    const occupiedStages = new Set(barangayApps.map((a) => a.evaluationStage));
    const emptyStage = stages.find((s) => !occupiedStages.has(s as any));
    if (!emptyStage) return; // this barangay happens to touch every stage — nothing to assert
    component.selectStageFilter(emptyStage);
    expect(component.totalCount()).toBe(0);
  });
});

// ED-12 (standards round 6 Dec 2026): the site barangay comes from its own
// field, else the "Barangay X" marker, else the one name of the LGU's list
// (its settings) the address holds — never the last comma part, which read
// the province for every citizen-filed and imported application.
describe('barangayOf', () => {
  const TAIL = `${SAMPLE_TEST_SETTINGS.lgu!.name}, ${SAMPLE_TEST_SETTINGS.lgu!.province!.name}`;

  it('reads the "Barangay X" marker the intake writes', () => {
    expect(barangayOf({ location: `Rizal St, Barangay Aguila, ${TAIL}` })).toBe('Aguila');
  });

  it("finds one of the LGU's barangays in a citizen-typed address with no marker", () => {
    expect(barangayOf({ location: `Purok 2, Calansayan, ${TAIL}` })).toBe('Calansayan');
    expect(barangayOf({ location: `purok 1, bagong pook, ${SAMPLE_TEST_SETTINGS.lgu!.name.toLowerCase()}` })).toBe('Bagong Pook');
  });

  it('reads a barangay whose own name holds the word "Barangay"', () => {
    expect(barangayOf({ location: `Purok 1, Poblacion Barangay II, ${TAIL}` })).toBe('Poblacion Barangay II');
  });

  it('never takes the province or town as the barangay', () => {
    expect(barangayOf({ location: TAIL })).toBe('');
    expect(barangayOf({ location: '' })).toBe('');
  });

  it('prefers the site barangay field when the server sends one, in the spelling of the list', () => {
    expect(barangayOf({ location: TAIL, siteBarangay: 'Brgy. dagatan' })).toBe('Dagatan');
  });

  it('follows the LGU: a barangay of another LGU is not found in an address with no marker', () => {
    resetLgu();
    expect(barangayOf({ location: `Purok 2, Calansayan, ${TAIL}` })).toBe('');
  });
});
