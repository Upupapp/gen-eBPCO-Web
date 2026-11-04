import { NO_FIXED_EXPIRY, NOT_RECORDED, permitValidityText } from './permit-validity';
import { defaultPermitExpiry } from './requirements-catalog';

describe('A permit\'s validity (backend 655acc6)', () => {
  const format = (iso: string) => `formatted ${iso}`;

  it('prints the date when there is one', () => {
    expect(permitValidityText('Building Permit', '2027-11-04', format)).toBe('formatted 2027-11-04');
  });

  it('says a Certificate of Occupancy has no fixed expiry, and why', () => {
    expect(permitValidityText('Certificate of Occupancy', null, format)).toBe(NO_FIXED_EXPIRY);
    expect(NO_FIXED_EXPIRY).toBe("No fixed expiry (valid while the building's use and occupancy stay the same)");
  });

  it('says a neutral "Not recorded" for any other permit with no date', () => {
    expect(permitValidityText('Building Permit', null, format)).toBe(NOT_RECORDED);
    expect(NOT_RECORDED).toBe('Not recorded');
  });

  it('prefills the permit type\'s own validity, and nothing for a Certificate of Occupancy', () => {
    const from = new Date('2026-11-04T04:00:00.000Z');
    expect(defaultPermitExpiry('Building Permit', from)).toBe('2027-11-04');
    expect(defaultPermitExpiry('Demolition Permit', from)).toBe('2027-05-04');
    expect(defaultPermitExpiry('Fencing Permit', from)).toBe('2027-05-04');
    expect(defaultPermitExpiry('Excavation Permit', from)).toBe('2027-05-04');
    expect(defaultPermitExpiry('Certificate of Occupancy', from)).toBe('');
  });
});
