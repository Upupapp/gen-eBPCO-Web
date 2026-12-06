import { ApplicationLifecycleStatus } from '../../core/domain/status.model';
import { WorkState } from '../../core/domain/teams';

/** Closed records that "Restore to Active Queue" reopens (the server's only moves back to Submitted). */
export const REOPENABLE_STATUSES: ReadonlySet<ApplicationLifecycleStatus> = new Set<ApplicationLifecycleStatus>([
  'Rejected', 'Cancelled', 'Expired',
]);

/** Where a Cashier works an application: the fee is due, or a payment waits to be checked. */
export const PAYMENT_DESK_STATUSES: ReadonlySet<ApplicationLifecycleStatus> = new Set<ApplicationLifecycleStatus>([
  'Assessed', 'Payment Submitted', 'Payment Under Verification',
]);

/**
 * A closed application (Rejected, Cancelled, Expired) is at no office's step,
 * so the team rule left everyone but a super admin with View only — and the
 * Building Official could not "Restore to Active Queue" the application they
 * had rejected (guide build, 30 Nov 2026; testing case BLD-04). Whoever may
 * approve (`staff:approve`, the scope the server's Rejected -> Submitted move
 * needs, and which it lets through at nobody's step) may open it to restore it.
 */
export function withRestore(
  state: WorkState,
  status: ApplicationLifecycleStatus | null | undefined,
  mayApprove: boolean,
): WorkState {
  if (state.canWork || !status || state.team !== null || !mayApprove || !REOPENABLE_STATUSES.has(status)) return state;
  return { ...state, canWork: true, reason: null };
}

/**
 * Payment in View mode: a Cashier at an application whose fee is due or paid
 * and waiting to be checked. At Assessed it is the applicant's step, so the
 * Cashier never gets Edit, and Payment (inside Edit) was the only way to the
 * workspace's "Record onsite payment" — a walk-in could not be receipted
 * (guide build, 30 Nov 2026). The server's rule already lets any cashier act there.
 */
export function paymentDeskOpen(status: ApplicationLifecycleStatus | null | undefined, mayVerifyPayment: boolean): boolean {
  return mayVerifyPayment && !!status && PAYMENT_DESK_STATUSES.has(status);
}
