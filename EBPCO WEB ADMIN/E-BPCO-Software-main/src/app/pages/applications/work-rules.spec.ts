import { WorkState } from '../../core/domain/teams';
import { paymentDeskOpen, withRestore } from './work-rules';

const VIEW_ONLY_CLOSED: WorkState = {
  canWork: false, reason: 'It is not at any office’s step right now.', team: null, assignee: null,
  mine: false, mayAssign: false, mayTake: false,
};

describe('Restore to Active Queue: who may open a closed application (BLD-04, 30 Nov 2026)', () => {
  it('lets an officer who may approve (the Building Official) work on a Rejected, Cancelled or Expired application', () => {
    for (const status of ['Rejected', 'Cancelled', 'Expired'] as const) {
      expect(withRestore(VIEW_ONLY_CLOSED, status, true)).toEqual({ ...VIEW_ONLY_CLOSED, canWork: true, reason: null });
    }
  });

  it('leaves everyone else with View only (the Records Officer, a Cashier)', () => {
    expect(withRestore(VIEW_ONLY_CLOSED, 'Rejected', false)).toBe(VIEW_ONLY_CLOSED);
  });

  it('opens nothing else: not a Completed record, not another team\'s step', () => {
    expect(withRestore(VIEW_ONLY_CLOSED, 'Completed', true)).toBe(VIEW_ONLY_CLOSED);
    const zoning: WorkState = { ...VIEW_ONLY_CLOSED, team: 'zoning', reason: 'It is at the Zoning step.' };
    expect(withRestore(zoning, 'Rejected', true)).toBe(zoning);
  });
});

describe('Payment in View mode: a Cashier can receipt a walk-in payment (CSH-04, 30 Nov 2026)', () => {
  it('shows Payment to a Cashier while the fee is due or a payment waits to be checked', () => {
    expect(paymentDeskOpen('Assessed', true)).toBe(true);
    expect(paymentDeskOpen('Payment Submitted', true)).toBe(true);
    expect(paymentDeskOpen('Payment Under Verification', true)).toBe(true);
  });

  it('shows it to nobody who cannot verify payments, and at no other status', () => {
    expect(paymentDeskOpen('Assessed', false)).toBe(false);
    expect(paymentDeskOpen('Under Evaluation', true)).toBe(false);
    expect(paymentDeskOpen('Approved', true)).toBe(false);
    expect(paymentDeskOpen(null, true)).toBe(false);
  });
});
