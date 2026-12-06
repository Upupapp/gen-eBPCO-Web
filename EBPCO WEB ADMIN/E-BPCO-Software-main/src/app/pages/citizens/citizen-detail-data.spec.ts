import {
  ACCOUNT_VERIFICATION_FILTERS, accountStatusTone, accountVerificationLabel, accountVerificationTone, activityLabel,
  isAccountVerificationStatus, profileAddressLine, registeredAsLabel, returnReasonProblem, statusLabel,
  verificationNoteProblem, verifiedLabel,
} from './citizen-detail-data';
import { SAMPLE_TEST_SETTINGS, installSampleLgu, resetLgu } from '../../core/lgu/lgu-settings.testing';

const TEST_CITY = SAMPLE_TEST_SETTINGS.lgu!.name;
const TEST_PROVINCE = SAMPLE_TEST_SETTINGS.lgu!.province!.name;
const TEST_TAIL = `${TEST_CITY}, ${TEST_PROVINCE}`;

beforeEach(() => installSampleLgu());
afterEach(() => resetLgu());


describe('account status chip', () => {
  it('takes its words and colour from the status map\'s citizenAccount family; an erased account is grey', () => {
    expect(accountStatusTone('active')).toBe('tone-green');
    expect(accountStatusTone('disabled')).toBe('tone-grey');
    expect(accountStatusTone('disabled', true)).toBe('tone-grey');
    expect(statusLabel({ status: 'active', erasedAt: null })).toBe('Active');
    expect(statusLabel({ status: 'disabled', erasedAt: null })).toBe('Disabled');
    expect(statusLabel({ status: 'disabled', erasedAt: '2026-10-01T00:00:00.000Z' })).toBe('Erased');
  });
});

describe('activityLabel', () => {
  it('reads a known action as a sentence an officer can scan', () => {
    expect(activityLabel({ action: 'citizen.disabled' })).toBe('Account disabled');
    expect(activityLabel({ action: 'account.erased' })).toBe('Account erased');
    expect(activityLabel({ action: 'citizen.verified' })).toBe('Account verified');
    expect(activityLabel({ action: 'citizen.verification-rejected' })).toBe('ID not accepted');
  });

  it('falls back to the raw action name for one this map has not caught up with', () => {
    expect(activityLabel({ action: 'some.future.action' })).toBe('some.future.action');
  });
});

describe('verifiedLabel', () => {
  it('states verification as an explicit fact either way', () => {
    expect(verifiedLabel(true)).toBe('Verified');
    expect(verifiedLabel(false)).toBe('Not verified');
  });
});

describe('account verification (migration 067)', () => {
  it('names each status from the status map (EV-09: "ID not accepted"), and a dash for a server that sends none', () => {
    expect(accountVerificationLabel('verified')).toBe('Verified');
    expect(accountVerificationLabel('pending')).toBe('Pending');
    expect(accountVerificationLabel('rejected')).toBe('ID not accepted');
    expect(accountVerificationLabel('unsubmitted')).toBe('Not Submitted');
    expect(accountVerificationLabel(undefined)).toBe('—');
  });

  it('the filter offers the four statuses in the same words as the chips', () => {
    expect(ACCOUNT_VERIFICATION_FILTERS.map((status) => accountVerificationLabel(status)))
      .toEqual(['Pending', 'Verified', 'ID not accepted', 'Not Submitted']);
  });

  it('colours the chip from the status map — never green for an unknown status', () => {
    expect(accountVerificationTone('verified')).toBe('tone-green');
    expect(accountVerificationTone('pending')).toBe('tone-blue');
    expect(accountVerificationTone('rejected')).toBe('tone-red');
    expect(accountVerificationTone('unsubmitted')).toBe('tone-grey');
    expect(accountVerificationTone(null)).toBe('tone-grey');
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
    expect(profileAddressLine({ street: 'Purok 3', barangay: 'Sabang', city: TEST_CITY, province: TEST_PROVINCE }))
      .toBe(`Purok 3, Brgy. Sabang, ${TEST_TAIL}`);
    expect(profileAddressLine({ street: null, barangay: 'Sabang', city: null, province: null }))
      .toBe('Brgy. Sabang');
    expect(profileAddressLine({ street: null, barangay: null, city: null, province: null })).toBe('—');
  });
});
