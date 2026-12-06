import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

import { Payments } from './payments';
import { API_BASE_URL } from '../../core/api/api.config';
import { SessionService } from '../../core/session/session.service';
import { StaffPaymentsApi, PaymentQueueRow } from '../../core/api/staff-payments.api';
import { StaffFeeConfigApi } from '../../core/api/staff-fee-config.api';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { gcashPaymentLine, paymentMethodText } from '../../core/domain/payment.model';

/**
 * GCash (server migration 071). A citizen pays on a GCash checkout — only the
 * TEST provider exists, so no money is charged — and the payment reaches the
 * Cashier Pending Verification, with the checkout's reference as its own. The
 * Cashier verifies it like any other, and has to be able to tell at a glance
 * that it came through GCash, in test mode, and which checkout it was.
 */
describe('GCash payments: the label', () => {
  it('says a GCash payment was paid through GCash, in test mode, with its reference', () => {
    expect(gcashPaymentLine('GCash', 'GC-TEST-ABCDE12345')).toBe('Paid through GCash (test mode) · ref GC-TEST-ABCDE12345');
    expect(paymentMethodText('GCash', 'GC-TEST-ABCDE12345')).toBe('GCash (test mode)');
  });

  it('says nothing more for any other method', () => {
    expect(gcashPaymentLine('Onsite', 'OR-2026-000123')).toBeNull();
    expect(gcashPaymentLine('Bank Transfer', 'BDO-778812')).toBeNull();
    expect(paymentMethodText('Bank Transfer', 'BDO-778812')).toBe('Bank Transfer');
  });

  it('does not call a live GCash reference a test', () => {
    expect(gcashPaymentLine('GCash', 'PM-9988')).toBe('Paid through GCash · ref PM-9988');
    expect(paymentMethodText('GCash', 'PM-9988')).toBe('GCash');
  });
});

describe('GCash payments: the Payments page', () => {
  const MOUNT_BUDGET = 20_000;

  const gcashRow: PaymentQueueRow = {
    id: 'PAY-71', applicationId: 'APP-71', applicationReference: 'E-BPCO-2026-000071',
    referenceNumber: 'GC-TEST-ABCDE12345', applicantName: 'Rosa Dela Cruz', amountCentavos: 682_050,
    method: 'GCash', status: 'Pending Verification', submittedAt: '2026-11-04T02:00:00.000Z',
    officialReceiptNumber: null, proofDocumentId: null,
  };

  function mount() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Payments],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '' },
        { provide: StaffPaymentsApi, useValue: { queue: async () => ({ kind: 'ok', rows: [gcashRow] }) } },
        {
          provide: StaffFeeConfigApi,
          useValue: {
            schedules: async () => ({ kind: 'unavailable' }),
            methods: async () => ({
              kind: 'ok',
              methods: [
                { method: 'GCash', label: 'GCash', active: true, instructions: 'Pay online with GCash. You are sent to the GCash checkout.' },
                { method: 'Onsite', label: 'Onsite', active: true, instructions: 'Pay at the cashier.' },
              ],
            }),
          },
        },
        { provide: StaffApplicationsApi, useValue: { page: async () => ({ rows: [], nextCursor: null }) } },
      ],
    });
    const session = TestBed.inject(SessionService);
    (session as unknown as { _session: { set(v: unknown): void } })._session.set({
      name: 'Cashier Tester', email: 'cashier@example.gov.ph', role: 'Super Admin', scopes: null,
      assignedForms: null, accountId: 'a0000000-0000-4000-8000-000000000071', wireRoles: [], stages: null,
      position: 'Super Admin',
    });
    const fixture = TestBed.createComponent(Payments);
    fixture.detectChanges();
    return fixture;
  }

  type Testable = {
    openPayment(row: unknown): void;
    openVerify(payment: PaymentQueueRow): void;
    selectTab(tab: string): void;
    queueTableRows(): { payment: PaymentQueueRow }[];
  };

  it('shows the method "GCash" in test mode on the list, the line on the payment, and in the verify dialog', async () => {
    const fixture = mount();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const c = fixture.componentInstance as unknown as Testable;

    expect(el.textContent).toContain('GC-TEST-ABCDE12345');
    // The method as a chip under the reference, with a "Test" chip (design review, 4 Nov 2026).
    const method = el.querySelector('.method-chips');
    expect([...(method?.querySelectorAll('.status-pill') ?? [])].map((chip) => chip.textContent?.trim())).toEqual(['GCash', 'Test']);
    expect(method?.getAttribute('title')).toBe('Paid through GCash (test mode) · ref GC-TEST-ABCDE12345');

    c.openPayment(c.queueTableRows()[0]);
    fixture.detectChanges();
    // The method once, with a Test mode chip; the reference has its own field.
    expect(el.querySelector('[data-testid="gcash-test-chip"]')?.textContent?.trim()).toBe('Test mode');
    expect(el.querySelector('[data-testid="gcash-test-chip"]')?.classList).toContain('warning');

    c.openVerify(gcashRow);
    fixture.detectChanges();
    expect(el.textContent).toContain(
      'paid through GCash (test mode) for E-BPCO-2026-000071, reference GC-TEST-ABCDE12345.',
    );
    expect(el.textContent).not.toContain('received via GCash');
  }, MOUNT_BUDGET);

  it('names GCash in the Configuration tab as in test mode, on for testing', async () => {
    const fixture = mount();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const c = fixture.componentInstance as unknown as Testable;
    c.selectTab('configuration');
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('GCash (test mode)');
    expect(text).toContain('Turned on for testing: citizens pay on a test checkout; no money is charged.');
  }, MOUNT_BUDGET);
});

/**
 * What a payment row reads (standards round, 6 Dec 2026): the status from
 * `displayStatus` (ED-34: a rejected proof reads "Rejected", stored "Not Yet
 * Available"), the day the citizen paid (ED-25) and the bank's reference
 * (ED-30), with an older server's row (none of the three) still shown.
 */
describe('Payments page: status, date paid and bank reference', () => {
  const MOUNT_BUDGET = 20_000;

  const rejected: PaymentQueueRow = {
    id: 'PAY-72', applicationId: 'APP-72', applicationReference: 'E-BPCO-2026-000072',
    referenceNumber: 'BT-PROOF-72', applicantName: 'Juan S. Dela Cruz Jr.', applicantNameSort: 'Dela Cruz, Juan S. Jr.',
    amountCentavos: 150_000, method: 'Bank Transfer', status: 'Not Yet Available', displayStatus: 'Rejected',
    paidOn: '2026-11-04', bankReference: 'FT2611040001',
    // 1:30 AM on Nov 5 in Manila, still Nov 4 in UTC.
    submittedAt: '2026-11-04T17:30:00.000Z', officialReceiptNumber: null, proofDocumentId: null,
  };
  /** A row from a server older than the three fields. */
  const older: PaymentQueueRow = {
    id: 'PAY-73', applicationId: 'APP-73', applicationReference: 'E-BPCO-2026-000073',
    referenceNumber: 'ONSITE-1793779254699', applicantName: 'Maria Santos', amountCentavos: 50_000,
    method: 'Onsite', status: 'Paid', submittedAt: '2026-11-03T02:00:00.000Z',
    officialReceiptNumber: 'OR-0012345', proofDocumentId: null,
  };

  function mount() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Payments],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '' },
        { provide: StaffPaymentsApi, useValue: { queue: async () => ({ kind: 'ok', rows: [rejected, older] }) } },
        {
          provide: StaffFeeConfigApi,
          useValue: { schedules: async () => ({ kind: 'unavailable' }), methods: async () => ({ kind: 'ok', methods: [] }) },
        },
        { provide: StaffApplicationsApi, useValue: { page: async () => ({ rows: [], nextCursor: null }) } },
      ],
    });
    const session = TestBed.inject(SessionService);
    (session as unknown as { _session: { set(v: unknown): void } })._session.set({
      name: 'Cashier Tester', email: 'cashier@example.gov.ph', role: 'Super Admin', scopes: null,
      assignedForms: null, accountId: 'a0000000-0000-4000-8000-000000000072', wireRoles: [], stages: null,
      position: 'Super Admin',
    });
    const fixture = TestBed.createComponent(Payments);
    fixture.detectChanges();
    return fixture;
  }

  type Testable = {
    openPayment(row: unknown): void;
    backToQueue(): void;
    queueTableRows(): { payment: PaymentQueueRow }[];
    filteredQueueRows(): { payment: PaymentQueueRow }[];
    searchTerm: { set(value: string): void };
    verifyMessage(payment: PaymentQueueRow): string;
  };

  it('reads the display status and the Manila day on the list, and the date paid and bank reference on the payment', async () => {
    const fixture = mount();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const c = fixture.componentInstance as unknown as Testable;

    const rows = [...el.querySelectorAll('tbody tr')];
    const chip = rows[0].querySelector('.status-pill.tone-red');
    expect(chip?.textContent?.trim()).toBe('Rejected');
    expect(rows[0].textContent).toContain('Nov 5, 2026');
    expect(rows[0].querySelector('[data-testid="bank-reference"]')?.textContent?.trim()).toBe('Bank reference FT2611040001');
    expect(rows[1].querySelector('.status-pill.tone-green')?.textContent?.trim()).toBe('Paid');

    c.openPayment(c.queueTableRows()[0]);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="date-paid"]')?.textContent?.trim()).toBe('Nov 4, 2026');
    expect(el.querySelector('[data-testid="bank-reference"]')?.textContent?.trim()).toBe('FT2611040001');
    expect(c.verifyMessage(rejected)).toBe(
      'Confirms ₱1,500.00 received via Bank Transfer for E-BPCO-2026-000072, bank reference FT2611040001, paid on Nov 4, 2026.',
    );

    c.backToQueue();
    c.openPayment(c.queueTableRows()[1]);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="date-paid"]')?.textContent?.trim()).toBe('—');
    expect(el.querySelector('[data-testid="bank-reference"]')).toBeNull();
  }, MOUNT_BUDGET);

  it('reads a workspace payment row (application detail, API 27) from its own fields, with no queue copy', async () => {
    const fixture = mount();
    await fixture.whenStable();
    const c = fixture.componentInstance as unknown as {
      paymentStatusLabel(p: unknown): string;
      paymentStatusTone(p: unknown): string;
      paidOnText(p: unknown): string;
      bankReferenceOf(p: unknown): string | null;
    };
    // Not in the queue at all: only the detail's own row says it.
    const detailRow = {
      id: 'PAY-99', referenceNumber: 'BT-PROOF-99', amountCentavos: 50_000, method: 'Bank Transfer',
      status: 'Not Yet Available', displayStatus: 'Rejected', paidOn: '2026-12-01', bankReference: ' FT2612010099 ',
    };
    expect(c.paymentStatusLabel(detailRow)).toBe('Rejected');
    expect(c.paymentStatusTone(detailRow)).toBe('tone-red');
    expect(c.paidOnText(detailRow)).toBe('Dec 1, 2026');
    expect(c.bankReferenceOf(detailRow)).toBe('FT2612010099');
    // An older server's detail row: the stored status, and nothing else.
    const olderRow = { id: 'PAY-98', referenceNumber: 'X', amountCentavos: 1, method: 'Onsite', status: 'Paid' };
    expect(c.paymentStatusLabel(olderRow)).toBe('Paid');
    expect(c.paidOnText(olderRow)).toBe('\u2014');
    expect(c.bankReferenceOf(olderRow)).toBeNull();
  }, MOUNT_BUDGET);

  it('finds a name word by word, in either order', async () => {
    const fixture = mount();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const c = fixture.componentInstance as unknown as Testable;

    c.searchTerm.set('dela cruz juan');
    expect(c.filteredQueueRows().map((r) => r.payment.id)).toEqual(['PAY-72']);
    c.searchTerm.set('E-BPCO-2026-000073');
    expect(c.filteredQueueRows().map((r) => r.payment.id)).toEqual(['PAY-73']);
  }, MOUNT_BUDGET);
});
