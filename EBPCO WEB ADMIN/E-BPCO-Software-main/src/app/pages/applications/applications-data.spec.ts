import { ApplicationRecord, withProjectedFields } from '../../core/domain/application.model';
import { Applicant, unverifiedContact } from '../../core/domain/applicant.model';
import { buildDetailFor, businessCellLabel, regionLabel } from './applications-data';
import { CASTILLA_TEST_SETTINGS, MANILA_TEST_SETTINGS, installCastilla, installLgu, resetLgu } from '../../core/lgu/lgu-settings.testing';

/**
 * Guards: an applicant's own address must never be guessed from the
 * construction site's barangay.
 *
 * `barangay` used to fall back to `row.location.replace(/^Barangay\s+/i, '')`
 * whenever the local mock `Applicant` record did not resolve — which is
 * every real, server-created application, since `applicant` only ever
 * matches the frontend's own seed data. The site an applicant is building
 * on is not where they live; the two only coincidentally shared a barangay
 * for anyone who lived where they were also building.
 */
const row = (over: Partial<ApplicationRecord> = {}): ApplicationRecord =>
  withProjectedFields({
    id: 'APP-1',
    businessId: 'BIZ-1',
    businessName: 'Villanueva Hardware',
    applicantId: 'APL-1',
    applicant: 'Raul Villanueva',
    location: 'Barangay Poblacion',
    permitType: 'Fencing Permit',
    applicationAction: 'New',
    officer: 'Engr. Tester',
    dateSubmitted: '2026-08-01',
    dateValue: new Date('2026-08-01T00:00:00.000Z'),
    lifecycleStatus: 'Submitted',
    evaluationStage: null,
    evaluationResult: null,
    ...over,
  } as ApplicationRecord);

describe('buildDetailFor: the applicant\'s real address, not a guess from the site', () => {
  it('uses the real applicantAddress.barangay when the backend has one on file', () => {
    const detail = buildDetailFor(
      row({ location: 'Barangay Poblacion' }),
      undefined,
      undefined,
      undefined,
      { barangay: 'Mayon' },
    );

    expect(detail.barangay).toBe('Mayon');
  });

  it('says "Not on file" rather than guessing from the construction site\'s barangay', () => {
    // A real, server-created application: no local mock Applicant record
    // resolves, and the backend has nothing on file for this citizen yet.
    const detail = buildDetailFor(
      row({ location: 'Barangay Poblacion' }),
      undefined,
      undefined,
      undefined,
      { barangay: null },
    );

    expect(detail.barangay).not.toBe('Poblacion');
    expect(detail.barangay).toBe('Not on file');
  });

  it('still falls back to the local mock record when no real address was fetched at all', () => {
    const mockApplicant: Applicant = {
      id: 'APL-1', firstName: 'Raul', lastName: 'Villanueva',
      email: 'raul@example.ph', mobileNumber: '09171234567', landlineNumber: null,
      applicantType: null, addressLine: '', barangay: 'Salvacion',
      emailVerification: unverifiedContact(), mobileVerification: unverifiedContact(),
    };
    const detail = buildDetailFor(
      row({ location: 'Barangay Poblacion' }),
      mockApplicant,
      undefined,
      undefined,
      undefined,
    );

    expect(detail.barangay).toBe('Salvacion');
  });

  describe('email verification comes from the account, not the local mock', () => {
    it('reads Verified from the server-supplied emailVerifiedAt', () => {
      const detail = buildDetailFor(
        row({}), undefined, undefined,
        { email: 'liwayway@example.ph', mobile: '09171234599', emailVerifiedAt: '2026-09-20T04:21:05.000Z' },
      );
      expect(detail.emailVerification).toMatchObject({
        status: 'Verified', method: 'Email Verification Link', verifiedAt: '2026-09-20T04:21:05.000Z', verifiedBy: null,
      });
    });

    it('reads Unverified when the account has never confirmed the address — even if a mock record says otherwise', () => {
      const mockApplicant: Applicant = {
        id: 'APL-1', firstName: 'Raul', lastName: 'Villanueva',
        email: 'raul@example.ph', mobileNumber: '09171234567', landlineNumber: null,
        applicantType: null, addressLine: '', barangay: 'Salvacion',
        emailVerification: {
          status: 'Verified', method: 'Email Verification Link', verifiedBy: 'Administrator',
          verifiedAtValue: new Date('2026-01-01T00:00:00.000Z'), verifiedAt: '2026-01-01T00:00:00.000Z',
        },
        mobileVerification: unverifiedContact(),
      };
      const detail = buildDetailFor(
        row({}), mockApplicant, undefined,
        { email: 'raul@example.ph', mobile: null, emailVerifiedAt: null },
      );
      expect(detail.emailVerification.status).toBe('Unverified');
    });

    it('carries no mobile verification at all — the LGU records mobile numbers and does not verify them', () => {
      const detail = buildDetailFor(row({}), undefined, undefined, { email: 'x@example.ph', mobile: null, emailVerifiedAt: null });
      expect('mobileVerification' in detail).toBe(false);
    });
  });
});

describe('Applying as (migration 067)', () => {
  const realBusiness = {
    name: 'Villanueva Hardware', category: 'Retail', street: 'Rizal St', barangay: 'Poblacion', city: CASTILLA_TEST_SETTINGS.lgu!.name,
    province: CASTILLA_TEST_SETTINGS.lgu!.province!.name, registrationNumber: 'DTI-1', dateRegistered: '2026-01-01', status: 'Active',
  };

  it('reads "Private individual" and names the property owner the applicant applies for', () => {
    const detail = buildDetailFor(
      row({ businessName: '—', applyingAs: 'residential', propertyOwner: 'Rosario Villanueva' }),
      undefined, undefined, undefined, undefined,
      { business: null, applyingAs: 'residential', propertyOwner: 'Rosario Villanueva' },
    );
    expect(detail.applyingAs).toBe('Private individual');
    expect(detail.propertyOwner).toBe('Rosario Villanueva');
    expect(detail.businessLabel).toBe('Private individual');
  });

  it('reads "Business — <name>" from the linked business, with no property owner', () => {
    const detail = buildDetailFor(
      row({ applyingAs: 'business' }), undefined, undefined, undefined, undefined,
      { business: realBusiness, applyingAs: 'business', propertyOwner: null },
    );
    expect(detail.applyingAs).toBe('Business — Villanueva Hardware');
    expect(detail.propertyOwner).toBeNull();
    expect(detail.businessLabel).toBe('Villanueva Hardware');
  });

  it('says nothing about it when the server did not (an older server, a local row)', () => {
    const detail = buildDetailFor(row({}), undefined, undefined, undefined, undefined, undefined);
    expect(detail.applyingAs).toBeNull();
    expect(detail.propertyOwner).toBeNull();
    expect(detail.businessLabel).toBe('Villanueva Hardware');
  });

  it('the list says "Private individual" where no business is filed, never a dash', () => {
    expect(businessCellLabel({ businessName: '—', applyingAs: 'residential' })).toBe('Private individual');
    expect(businessCellLabel({ businessName: 'Villanueva Hardware', applyingAs: 'business' })).toBe('Villanueva Hardware');
    // A business application always names its business; no name is a private individual.
    expect(businessCellLabel({ businessName: '—', applyingAs: undefined })).toBe('Private individual');
    expect(businessCellLabel({ businessName: '', applyingAs: 'business' })).toBe('Business');
  });
});

describe('Use or character of occupancy (migration 071)', () => {
  it('reads the group’s label from the filed form', () => {
    const detail = buildDetailFor(row({ permitType: 'Building Permit' }), undefined, undefined, undefined, undefined, {
      form: { occupancyGroup: 'D', occupancyOther: null },
    });
    expect(detail.occupancy).toBe('Group D — Institutional');
  });

  it('reads "Others — <use>" for Others (specify)', () => {
    const detail = buildDetailFor(row({ permitType: 'Certificate of Occupancy' }), undefined, undefined, undefined, undefined, {
      form: { occupancyGroup: 'other', occupancyOther: 'Chapel' },
    });
    expect(detail.occupancy).toBe('Others — Chapel');
  });

  it('shows no line for an older filing, another permit type, or a value it does not know', () => {
    expect(buildDetailFor(row(), undefined, undefined, undefined, undefined, { form: {} }).occupancy).toBeNull();
    expect(buildDetailFor(row()).occupancy).toBeNull();
    expect(buildDetailFor(row(), undefined, undefined, undefined, undefined, {
      form: { occupancyGroup: 'Z' },
    }).occupancy).toBeNull();
  });
});

describe('The region row', () => {
  afterEach(() => resetLgu());

  it('is the configured LGU\'s region, short name first', () => {
    installCastilla();
    expect(regionLabel()).toBe('Region V (Bicol Region)');
    installLgu(MANILA_TEST_SETTINGS);
    expect(regionLabel()).toBe('NCR (National Capital Region)');
  });

  it('says so before an LGU is set up', () => {
    resetLgu();
    expect(regionLabel()).toBe('Not set');
  });
});
