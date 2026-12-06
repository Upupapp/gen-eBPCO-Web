import { ALL_PERMIT_TYPES } from './permit.model';
import { requirementsFor } from './requirements-catalog';
import {
  departmentById,
  departments,
  issuingOffices,
  departmentName,
  departmentsForStage,
} from './department.model';
import { EVALUATION_STAGE_ORDER } from './status.model';
import { SAMPLE_TEST_SETTINGS, NAGA_TEST_SETTINGS, installSampleLgu, installLgu, resetLgu } from '../lgu/lgu-settings.testing';

describe('Department registry — internal consistency', () => {
  it('has no duplicate department ids', () => {
    const ids = departments().map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has no duplicate department names (consistent naming everywhere)', () => {
    const names = departments().map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('every department is explicitly marked unverified sample data', () => {
    for (const d of departments()) expect(d.verified).toBe(false);
  });

  it('departmentById resolves every registered id, and returns undefined for an unknown one', () => {
    for (const d of departments()) expect(departmentById(d.id)?.name).toBe(d.name);
    expect(departmentById('not-a-real-department-id')).toBeUndefined();
  });

  it('departmentName falls back to the raw id for an unknown id, rather than throwing', () => {
    expect(departmentName('unknown-id')).toBe('unknown-id');
  });

  it('writes every office landline in the one shape, "(043) 123 4567", whatever the LGU typed (ED-10)', () => {
    installSampleLgu();
    try {
      for (const d of departments()) expect(d.contactPhone).toMatch(/^\(0\d{2}\) \d{3} \d{4}$/);
    } finally {
      resetLgu();
    }
  });

  it('every evaluation stage has at least one department that owns it', () => {
    for (const stage of EVALUATION_STAGE_ORDER) {
      expect(departmentsForStage(stage).length).toBeGreaterThan(0);
    }
  });
});

describe('Department registry — routing agrees with the requirements catalog', () => {
  it("every departmentId referenced by every permit type's evaluation sequence and documents resolves to a real department", () => {
    for (const type of ALL_PERMIT_TYPES) {
      const req = requirementsFor(type);
      for (const step of req.evaluationSequence) {
        expect(departmentById(step.departmentId)).toBeTruthy();
      }
      for (const doc of req.documents) {
        expect(departmentById(doc.reviewingDepartmentId)).toBeTruthy();
      }
      expect(departmentById(req.responsibleDepartmentId)).toBeTruthy();
    }
  });
});

describe('Department registry — names and contacts come from the LGU settings', () => {
  afterEach(() => resetLgu());

  it('names every office as the configured LGU does, the BFP station under the `fire` key', () => {
    installSampleLgu();
    const offices = SAMPLE_TEST_SETTINGS.offices;
    expect(departmentById('obo')?.name).toBe(offices.obo.name);
    expect(departmentById('bfp')?.name).toBe(offices.fire.name);
    expect(departmentById('bfp')?.shortName).toBe(offices.fire.shortName);
    expect(departmentById('treasury')?.contactEmail).toBe(offices.treasury.email);
    expect(departmentById('mayor')?.officeHours).toBe(offices.mayor.hours);
    expect(issuingOffices().zoning.full).toBe(offices.zoning.name);
    expect(issuingOffices().treasurer.full).toBe(offices.treasury.name);
  });

  it('follows a change of LGU', () => {
    installLgu(NAGA_TEST_SETTINGS);
    expect(departmentById('bfp')?.name).toBe(NAGA_TEST_SETTINGS.offices.fire.name);
  });

  it('uses neutral names and no contacts before an LGU is set up', () => {
    resetLgu();
    expect(departmentById('obo')?.name).toBe('Office of the Building Official');
    expect(departmentById('bfp')?.name).toBe('Bureau of Fire Protection');
    for (const d of departments()) expect(d.contactEmail).toBe('');
    // The national part stays whatever the LGU.
    expect(departmentById('bfp')?.formsHandled).toContain('FSEC for Building Permit (BFP)');
  });
});
