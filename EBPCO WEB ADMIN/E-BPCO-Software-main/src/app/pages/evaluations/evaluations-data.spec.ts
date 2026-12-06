import { EvaluationDecision, EvaluationQueueRow } from '../../core/api/staff-evaluations.api';
import { STAGE_TABS, buildEvalRingStats, buildEvalRows, buildEvalTypeCards, submittedDay } from './evaluations-data';

function makeRow(overrides: Partial<EvaluationQueueRow> = {}): EvaluationQueueRow {
  return {
    applicationId: 'E-BPCO-2026-000001',
    referenceNumber: 'E-BPCO-2026-000001',
    permitType: 'Building Permit',
    lifecycleStatus: 'Under Evaluation',
    applicantName: 'Raul Villanueva',
    businessId: 'BIZ-001',
    businessName: 'Villanueva Hardware',
    submittedAt: '2026-01-01T00:00:00.000Z',
    evaluations: [] as readonly EvaluationDecision[],
    nextStage: 'Initial',
    requiredDocumentCount: 0,
    attachedDocumentCount: 0,
    ...overrides,
  };
}

describe('buildEvalRows — business/project context is preserved unchanged', () => {
  it('copies businessId and businessName straight off the source application, unmodified', () => {
    const row = makeRow({
      businessId: 'BIZ-042',
      businessName: 'Fajota Bakeshop',
      applicantName: 'Grace Fajota',
    });
    const [result] = buildEvalRows([row], 'initial');
    expect(result.businessId).toBe('BIZ-042');
    expect(result.businessName).toBe('Fajota Bakeshop');
    expect(result.businessName).not.toBe(result.applicant);
  });

  it('never substitutes the applicant name for a missing/empty business name', () => {
    const row = makeRow({ businessId: '', businessName: '', applicantName: 'Grace Fajota' });
    const [result] = buildEvalRows([row], 'initial');
    expect(result.businessName).toBe('');
    expect(result.businessName).not.toBe('Grace Fajota');
  });

  it('two applications from the same applicant but different businesses keep distinct business fields', () => {
    const rowOne = makeRow({
      applicationId: 'E-BPCO-2026-000010',
      businessId: 'BIZ-010',
      businessName: 'Villanueva Hardware',
      applicantName: 'Raul Villanueva',
    });
    const rowTwo = makeRow({
      applicationId: 'E-BPCO-2026-000011',
      businessId: 'BIZ-011',
      businessName: 'Villanueva Auto Parts',
      applicantName: 'Raul Villanueva',
    });
    const results = buildEvalRows([rowOne, rowTwo], 'initial');
    expect(results).toHaveLength(2);
    expect(results[0].businessId).not.toBe(results[1].businessId);
    expect(results[0].businessName).not.toBe(results[1].businessName);
  });

  it('carries the permit reference an applicant quotes, not just the internal id', () => {
    const row = makeRow({
      applicationId: '2567fda0-6f7a-41e0-bdd1-9bd67291a202',
      referenceNumber: 'E-BPCO-2026-000059',
    });
    const [result] = buildEvalRows([row], 'initial');
    expect(result.id).toBe('2567fda0-6f7a-41e0-bdd1-9bd67291a202');
    expect(result.referenceNumber).toBe('E-BPCO-2026-000059');
  });

  it('only includes applications whose next stage matches the requested stage key', () => {
    const initialRow = makeRow({ applicationId: 'E-BPCO-2026-000020', nextStage: 'Initial' });
    const zoningRow = makeRow({ applicationId: 'E-BPCO-2026-000021', nextStage: 'Zoning' });
    const results = buildEvalRows([initialRow, zoningRow], 'initial');
    expect(results.map((r) => r.id)).toEqual(['E-BPCO-2026-000020']);
  });
});


/**
 * Rows whose evaluation stage the server never sent.
 *
 * The staff queue carries no stage, and the mapper used to stamp every server
 * row `'Initial'`. `buildEvalTypeCards` therefore counted them all under Initial
 * Evaluation and `scopedApps` never placed one in a later stage's queue — an
 * officer opening Final Approval saw it empty with applications sitting in it.
 * Owner ruling, 29 Aug: give them their own bucket rather than a claim.
 */
describe('evaluations-data — applications with no recorded stage', () => {
  const unknown = makeRow({ applicationId: 'SRV-1', nextStage: null, evaluations: [] });
  const initial = makeRow({ applicationId: 'SEED-1', nextStage: 'Initial' });

  it('shows exactly the five evaluation stages', () => {
    expect(buildEvalTypeCards([]).map((c) => c.key)).toEqual(['initial', 'zoning', 'fire', 'obo', 'final']);
  });

  it('never counts them under Initial', () => {
    const cards = buildEvalTypeCards([unknown, initial]);
    // The whole defect: this used to be 2.
    expect(cards.find((c) => c.key === 'initial')!.count).toBe(1);
  });

  it('keeps them out of every stage queue', () => {
    for (const key of ['initial', 'zoning', 'fire', 'obo', 'final'] as const) {
      const ids = buildEvalRows([unknown], key).map((r) => r.id);
      expect(ids).not.toContain('SRV-1');
    }
  });
});

describe('Evaluations: the submitted day is the Manila day (30 Nov 2026)', () => {
  it('reads a moment filed at 1:40 AM Manila time as that day, not the UTC day before', () => {
    expect(submittedDay('2026-11-29T17:40:00.000Z')).toBe('2026-11-30');
    expect(submittedDay('2026-11-30T03:00:00Z')).toBe('2026-11-30');
  });
  it('keeps a plain day as it is', () => {
    expect(submittedDay('2026-11-30')).toBe('2026-11-30');
  });
});

// Standards round (6 Dec 2026): the stored words, and the sorted name for exports.
describe('Evaluations: one word per status (ED-35) and the sorted name (API change 5)', () => {
  const passed = makeRow({
    applicationId: 'A-1', nextStage: 'Zoning',
    evaluations: [{ id: 'E-1', stage: 'Initial', result: 'Passed', remarks: null, evaluatedAt: '2026-11-30T03:00:00Z' }],
  });

  it('says "Passed", never "Accepted", for a stage that passed', () => {
    const [row] = buildEvalRows([passed], 'initial');
    expect(row.status).toBe('Passed');
    expect(buildEvalRingStats([passed], 'initial').map((s) => s.label)).toContain('Passed');
    expect(buildEvalRingStats([passed], 'initial').map((s) => s.label)).not.toContain('Accepted');
  });

  it('names the returned tab "Revision Required", never "Returned"', () => {
    expect(STAGE_TABS.map((t) => t.label)).toEqual(['Under Review', 'Revision Required', 'Passed']);
  });

  it('keeps the display name and exports the sorted one, falling back for an older server', () => {
    const [sorted] = buildEvalRows([makeRow({ applicantName: 'Juan S. Dela Cruz Jr.', applicantNameSort: 'Dela Cruz, Juan S. Jr.' })], 'initial');
    expect(sorted.applicant).toBe('Juan S. Dela Cruz Jr.');
    expect(sorted.applicantSort).toBe('Dela Cruz, Juan S. Jr.');
    const [older] = buildEvalRows([makeRow({ applicantName: 'Raul Villanueva' })], 'initial');
    expect(older.applicantSort).toBe('Raul Villanueva');
  });
});
