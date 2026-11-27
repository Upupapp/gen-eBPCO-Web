import {
  accountVerificationLabel, accountVerificationPillClass, activityLabel, formatTimestamp, isAccountVerificationStatus,
  profileAddressLine, registeredAsLabel, returnReasonProblem, statusPillClass, verificationNoteProblem, verifiedLabel,
} from './citizen-detail-data';
import { CASTILLA_TEST_SETTINGS, installCastilla, resetLgu } from '../../core/lgu/lgu-settings.testing';

const TEST_CITY = CASTILLA_TEST_SETTINGS.lgu!.name;
const TEST_PROVINCE = CASTILLA_TEST_SETTINGS.lgu!.province!.name;
const TEST_TAIL = `${TEST_CITY}, ${TEST_PROVINCE}`;

beforeEach(() => installCastilla());
afterEach(() => resetLgu());


describe('statusPillClass', () => {
  it('maps the API\'s "active"/"disabled" onto the house tone map: Active green, Disabled red, Erased neutral', () => {
    expect(statusPillClass('active')).toBe('active');
    expect(statusPillClass('disabled')).toBe('disabled');
    expect(statusPillClass('disabled', true)).toBe('neutral');
  });
});

describe('activityLabel', () => {
  it('reads a known action as a sentence an officer can scan', () => {
    expect(activityLabel({ action: 'citizen.disabled' })).toBe('Account disabled');
    expect(activityLabel({ action: 'account.erased' })).toBe('Account erased');
    expect(activityLabel({ action: 'citizen.verified' })).toBe('Account verified');
    expect(activityLabel({ action: 'citizen.verification-rejected' })).toBe('ID returned to the citizen');
  });

  it('falls back to the raw action name for one this map has not caught up with', () => {
    expect(activityLabel({ action: 'some.future.action' })).toBe('some.future.action');
  });
});

describe('formatTimestamp', () => {
  it('formats a real ISO timestamp', () => {
    const formatted = formatTimestamp('2026-09-20T04:12:00.000Z');
    expect(formatted).toContain('2026');
    expect(formatted).toMatch(/Sep/);
  });

  it('returns the raw string rather than "Invalid Date" for something unparsable', () => {
    expect(formatTimestamp('not-a-date')).toBe('not-a-date');
  });
});

describe('verifiedLabel', () => {
  it('states verification as an explicit fact either way', () => {
    expect(verifiedLabel(true)).toBe('Verified');
    expect(verifiedLabel(false)).toBe('Not verified');
  });
});

describe('account verification (migration 067)', () => {
  it('names each status in the words the list chip uses, and a dash for a server that sends none', () => {
    expect(accountVerificationLabel('verified')).toBe('Verified');
    expect(accountVerificationLabel('pending')).toBe('Waiting');
    expect(accountVerificationLabel('rejected')).toBe('ID returned');
    expect(accountVerificationLabel('unsubmitted')).toBe('No ID yet');
    expect(accountVerificationLabel(undefined)).toBe('—');
  });

  it('colours the chip green, amber, red or grey — never green for an unknown status', () => {
    expect(accountVerificationPillClass('verified')).toBe('verified');
    expect(accountVerificationPillClass('pending')).toBe('pending');
    expect(accountVerificationPillClass('rejected')).toBe('rejected');
    expect(accountVerificationPillClass('unsubmitted')).toBe('neutral');
    expect(accountVerificationPillClass(null)).toBe('neutral');
  });

  it('accepts only the four statuses from a ?verification= link', () => {
    expect(isAccountVerificationStatus('pending')).toBe(true);
    expect(isAccountVerificationStatus('unsubmitted')).toBe(true);
    expect(isAccountVerificationStatus('PENDING')).toBe(false);
    expect(isAccountVerificationStatus('<script>')).toBe(false);
    expect(isAccountVerificationStatus(undefined)).toBe(false);
  });

  it('reads what the citizen registered as, or a dash', () => {
    expect(registeredAsLabel('residential')).toBe('Private individual');
    expect(registeredAsLabel('business')).toBe('Business');
    expect(registeredAsLabel('both')).toContain('Both');
    expect(registeredAsLabel(null)).toBe('—');
  });

  it('a returned ID needs a reason of at least 10 characters, which the citizen reads word for word', () => {
    expect(returnReasonProblem('blurred')).toMatch(/at least 10 characters/);
    expect(returnReasonProblem('          ')).not.toBeNull();
    expect(returnReasonProblem('The ID number cannot be read.')).toBeNull();
    expect(returnReasonProblem('x'.repeat(501))).toMatch(/under 500/);
  });

  it('the note on a verification is optional, but bounded', () => {
    expect(verificationNoteProblem('')).toBeNull();
    expect(verificationNoteProblem('Verified in person at the counter')).toBeNull();
    expect(verificationNoteProblem('x'.repeat(501))).toMatch(/under 500/);
  });

  it('puts the profile address on one line to compare with the ID, skipping what is missing', () => {
    expect(profileAddressLine({ street: 'Purok 3', barangay: 'Poblacion', city: TEST_CITY, province: TEST_PROVINCE }))
      .toBe(`Purok 3, Barangay Poblacion, ${TEST_TAIL}`);
    expect(profileAddressLine({ street: null, barangay: 'Poblacion', city: null, province: null }))
      .toBe('Barangay Poblacion');
    expect(profileAddressLine({ street: null, barangay: null, city: null, province: null })).toBe('—');
  });
});
