import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi, type Mock } from 'vitest';

import { Payments } from './payments';
import { API_BASE_URL } from '../../core/api/api.config';
import { SessionService } from '../../core/session/session.service';
import { LiveRefresh } from '../../core/session/live-refresh';
import { ApplicationStore } from '../../core/domain/application-store';
import { Responsibility } from '../../core/domain/responsibility';
import { ToastService } from '../../shared/toast/toast.service';
import {
  Assessment, AssessmentResult, AssessmentStatus, StaffPaymentsApi,
} from '../../core/api/staff-payments.api';
import { StaffFeeConfigApi } from '../../core/api/staff-fee-config.api';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { statusTone } from '../../core/status/status-map';

/**
 * Withdrawing an open assessment (ebpco-api 3f21cd3, 18 Nov 2026).
 *
 * Before this, a Submitted or Approved assessment with a wrong figure could
 * only go forward: approved by an officer who knew it was wrong, issued as the
 * applicant's Order, and corrected by a revision afterwards. The route keeps
 * the assessment on record as Withdrawn and frees the application for a
 * corrected draft; an Issued one is refused ("draft a revision").
 */

const ASSESSMENT_ID = 'a5000000-0000-4000-8000-000000000001';
const PREPARER = 'a0000000-0000-4000-8000-0000000000a1';
const LEAD = 'a0000000-0000-4000-8000-0000000000b1';
const MEMBER = 'a0000000-0000-4000-8000-0000000000c1';

function assessment(status: AssessmentStatus): Assessment {
  return {
    id: ASSESSMENT_ID, applicationId: 'APP-1', status, feeScheduleVersion: '2026-01',
    dueDate: null, totalCentavos: 150_000, createdBy: PREPARER,
    submittedBy: status === 'Draft' ? null : PREPARER, approvedBy: status === 'Approved' ? LEAD : null,
    lines: [{ line: 'filing', computedCentavos: 150_000, amountCentavos: 150_000, basis: 'NBC Sec. 203', included: true }],
  };
}

// ---- The API call -------------------------------------------------------

describe('StaffPaymentsApi.withdrawAssessment', () => {
  let api: StaffPaymentsApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), StaffPaymentsApi],
    });
    api = TestBed.inject(StaffPaymentsApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const problem = (status: number, title: string, detail?: string, extra: Record<string, unknown> = {}) => ({
    type: '/problems/x', title, status, ...(detail === undefined ? {} : { detail }), ...extra,
  });

  async function answer(status: number, body: Record<string, unknown>): Promise<AssessmentResult> {
    const pending = api.withdrawAssessment(ASSESSMENT_ID, 'The structural fee used the wrong floor area.');
    const req = http.expectOne(`/staff/assessments/${ASSESSMENT_ID}/withdraw`);
    req.flush(body, { status, statusText: 'x' });
    return pending;
  }

  it('posts the reason to the withdraw route and answers the Withdrawn assessment', async () => {
    const pending = api.withdrawAssessment(ASSESSMENT_ID, 'The structural fee used the wrong floor area.');
    const req = http.expectOne(`/staff/assessments/${ASSESSMENT_ID}/withdraw`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ reason: 'The structural fee used the wrong floor area.' });
    req.flush(assessment('Withdrawn'));
    const result = await pending;
    expect(result.kind).toBe('done');
    expect(result.kind === 'done' && result.assessment.status).toBe('Withdrawn');
  });

  it('an Issued assessment is refused in the server’s own words (422)', async () => {
    const detail = 'This assessment has already been issued as an Order of Payment. Draft a revision to correct it.';
    const result = await answer(422, problem(422, 'The assessment could not be changed', detail));
    expect(result).toEqual({ kind: 'refused', message: detail });
  });

  it('a team/step refusal (403) is shown as the server says it', async () => {
    const detail = 'E-BPCO-2026-000041 is assigned to Ana Preparer. Only they or your team lead can work on it; '
      + 'ask your team lead to reassign it if it should be yours.';
    const result = await answer(403, problem(403, 'Assigned to someone else', detail, { reason: 'assigned-to-other' }));
    expect(result).toEqual({ kind: 'refused', message: detail });
  });

  it('a missing assessment is a refusal, but a server without the route is "unavailable"', async () => {
    expect(await answer(404, problem(404, 'No such resource', 'No such assessment.')))
      .toEqual({ kind: 'refused', message: 'No such assessment.' });
    // The live API before 3f21cd3 is deployed: the framework's own 404.
    expect(await answer(404, problem(404, 'No such resource', `Cannot POST /staff/assessments/${ASSESSMENT_ID}/withdraw`)))
      .toEqual({ kind: 'unavailable' });
  });

  it('a reason the server rejects (400) says the rule rather than "The request did not validate"', async () => {
    const result = await answer(400, problem(400, 'The request did not validate', undefined, {
      errors: [{ pointer: '/reason', message: 'state why the assessment is being withdrawn' }],
    }));
    expect(result.kind).toBe('refused');
    expect(result.kind === 'refused' && result.message).toContain('at least 10 characters');
  });
});

// ---- The Assessment Workspace -------------------------------------------

describe('Payments — Withdraw Assessment in the Assessment Workspace', () => {
  const MOUNT_BUDGET = 20_000;

  interface Officer {
    accountId: string;
    role: 'Super Admin' | 'Payment Officer' | 'Auditor';
    scopes: string[] | null;
    wireRoles: string[];
    teams: string[];
    teamRole: 'lead' | 'member' | null;
  }

  const superAdmin: Officer = {
    accountId: 'a0000000-0000-4000-8000-0000000000s1', role: 'Super Admin', scopes: null,
    wireRoles: ['super-admin'], teams: [], teamRole: null,
  };
  const assessor = (accountId: string, teamRole: 'lead' | 'member'): Officer => ({
    accountId, role: 'Payment Officer', scopes: ['staff:assess', 'payments:read'],
    wireRoles: ['assessor'], teams: ['assessment'], teamRole,
  });
  const auditor: Officer = {
    accountId: 'a0000000-0000-4000-8000-0000000000d1', role: 'Auditor', scopes: ['payments:read', 'audit:read'],
    wireRoles: ['auditor'], teams: ['audit'], teamRole: 'member',
  };

  /** At the Assessment team's step, taken by the officer who drafted it. */
  const takenByPreparer: Responsibility = {
    step: 'Issue the Order of Payment', holder: 'Assessor', stage: null, awaitingApplicant: false,
    officers: [{ id: PREPARER, name: 'Ana Preparer' }, { id: LEAD, name: 'Lito Lead', lead: true }, { id: MEMBER, name: 'Mia Member' }],
    team: 'assessment', assignee: { id: PREPARER, name: 'Ana Preparer' },
  };

  let open: Assessment | null;
  let withdraw: Mock<(assessmentId: string, reason: string) => Promise<AssessmentResult>>;

  function mount(options: { officer: Officer; status?: AssessmentStatus; responsibility?: Responsibility }) {
    open = assessment(options.status ?? 'Submitted');
    withdraw = vi.fn(async (_assessmentId: string, _reason: string): Promise<AssessmentResult> => {
      open = null;
      return { kind: 'done', assessment: assessment('Withdrawn') };
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Payments],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: '' },
        {
          provide: StaffPaymentsApi,
          useValue: {
            queue: async () => ({ kind: 'ok', rows: [] }),
            getOpenAssessment: async () => ({ kind: 'ok', assessment: open }),
            withdrawAssessment: (assessmentId: string, reason: string) => withdraw(assessmentId, reason),
          },
        },
        {
          provide: StaffFeeConfigApi,
          useValue: {
            schedules: async () => ({ kind: 'unavailable' }),
            methods: async () => ({ kind: 'ok', methods: [] }),
          },
        },
        {
          provide: StaffApplicationsApi,
          useValue: {
            page: async () => ({ rows: [], nextCursor: null }),
            detail: async () => ({ kind: 'ok', detail: { orderOfPayment: null, payments: [] } }),
          },
        },
      ],
    });
    const { officer } = options;
    const session = TestBed.inject(SessionService);
    (session as unknown as { _session: { set(v: unknown): void } })._session.set({
      name: 'Officer', email: 'officer@example.test', role: officer.role, scopes: officer.scopes,
      assignedForms: null, accountId: officer.accountId, wireRoles: officer.wireRoles, stages: null,
      position: officer.role, teams: officer.teams, teamRole: officer.teamRole,
    });
    if (options.responsibility) {
      const store = TestBed.inject(ApplicationStore);
      const seed = store.applications()[0];
      store.replaceApplications([{ ...seed, id: 'APP-1', responsibility: options.responsibility }]);
    }
    const fixture = TestBed.createComponent(Payments);
    fixture.componentRef.setInput('applicationId', 'APP-1');
    fixture.detectChanges();
    return fixture;
  }

  async function settle(fixture: ReturnType<typeof mount>): Promise<HTMLElement> {
    for (let i = 0; i < 3; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    }
    return fixture.nativeElement as HTMLElement;
  }

  const withdrawButton = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('[data-testid="withdraw-assessment"]');

  /** The open assessment's status chip (status map, family "assessment"); null when none is open. */
  const statusChip = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-testid="assessment-status"]');
  const assessmentStatus = (el: HTMLElement) => statusChip(el)?.textContent?.trim() ?? null;

  for (const status of ['Draft', 'Submitted', 'Approved'] as const) {
    it(`is offered on a ${status} assessment, as a plain (archive) button with a Title Case label`, async () => {
      const fixture = mount({ officer: superAdmin, status });
      const el = await settle(fixture);
      expect(assessmentStatus(el)).toBe(status);
      expect(statusChip(el)?.classList).toContain(statusTone('assessment', status));
      const button = withdrawButton(el);
      expect(button?.textContent?.trim()).toBe('Withdraw Assessment');
      expect(button?.classList).toContain('archive');
      expect(button?.classList).not.toContain('danger');
    }, MOUNT_BUDGET);
  }

  it('is not offered to an officer without staff:assess (an Auditor)', async () => {
    const el = await settle(mount({ officer: auditor }));
    expect(assessmentStatus(el)).toBe('Submitted');
    expect(withdrawButton(el)).toBeNull();
  }, MOUNT_BUDGET);

  it('follows the team rule: not a member it is not assigned to; yes to its preparer and the team lead', async () => {
    let el = await settle(mount({ officer: assessor(MEMBER, 'member'), responsibility: takenByPreparer }));
    expect(assessmentStatus(el)).toBe('Submitted');
    expect(withdrawButton(el)).toBeNull();

    el = await settle(mount({ officer: assessor(PREPARER, 'member'), responsibility: takenByPreparer }));
    expect(withdrawButton(el)).not.toBeNull();

    el = await settle(mount({ officer: assessor(LEAD, 'lead'), responsibility: takenByPreparer }));
    expect(withdrawButton(el)).not.toBeNull();
  }, MOUNT_BUDGET * 2);

  it('asks for a reason in the confirm dialog, sends it, and shows the application free for a new assessment', async () => {
    const fixture = mount({ officer: superAdmin, status: 'Approved' });
    const toast = TestBed.inject(ToastService);
    const success = vi.spyOn(toast, 'success');
    let el = await settle(fixture);

    withdrawButton(el)!.click();
    el = await settle(fixture);
    const dialog = el.querySelector('[role="alertdialog"]');
    expect(dialog?.querySelector('h2')?.textContent).toBe('Withdraw this assessment?');
    expect(dialog?.textContent).toContain('kept on record as Withdrawn');
    expect(dialog?.textContent).toContain('a new assessment can be drafted');
    expect(dialog?.querySelector('label')?.textContent).toContain('at least 10 characters');
    const confirm = dialog!.querySelector<HTMLButtonElement>('.modal-btn.archive')!;
    expect(confirm.textContent?.trim()).toBe('Withdraw Assessment');

    // Too short: the dialog says why and nothing is sent.
    const reason = dialog!.querySelector<HTMLTextAreaElement>('textarea')!;
    reason.value = 'wrong';
    reason.dispatchEvent(new Event('input'));
    confirm.click();
    el = await settle(fixture);
    expect(withdraw).not.toHaveBeenCalled();
    expect(el.querySelector('.modal-reason-error')).not.toBeNull();

    reason.value = '  The structural fee used the wrong floor area.  ';
    reason.dispatchEvent(new Event('input'));
    confirm.click();
    el = await settle(fixture);

    expect(withdraw).toHaveBeenCalledWith(ASSESSMENT_ID, 'The structural fee used the wrong floor area.');
    expect(success).toHaveBeenCalledWith('Assessment withdrawn. It is kept on record; a new one can be drafted.');
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    // The workspace was read again: no open assessment, and Start Assessment is back.
    expect(assessmentStatus(el)).toBeNull();
    expect(el.querySelector('[data-testid="assessment-withdrawn-note"]')?.textContent).toContain('kept on record as Withdrawn');
    expect(el.textContent).toContain('Start Assessment');
  }, MOUNT_BUDGET);

  it('shows a refusal in the error toast and the assessment as it now stands', async () => {
    const fixture = mount({ officer: superAdmin, status: 'Approved' });
    const detail = 'This assessment has already been issued as an Order of Payment. Draft a revision to correct it.';
    withdraw.mockImplementation(async () => ({ kind: 'refused', message: detail }));
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    await settle(fixture);

    const page = fixture.componentInstance as unknown as {
      openWithdraw(): void; confirmWithdraw(reason: string): Promise<void>;
    };
    page.openWithdraw();
    // Issued by another officer meanwhile: the open assessment is gone.
    open = null;
    await page.confirmWithdraw('The structural fee used the wrong floor area.');
    const el = await settle(fixture);

    expect(error).toHaveBeenCalledWith(detail);
    expect(assessmentStatus(el)).toBeNull();
  }, MOUNT_BUDGET);

  it('says so plainly when the API does not have the route yet', async () => {
    const fixture = mount({ officer: superAdmin });
    withdraw.mockImplementation(async () => ({ kind: 'unavailable' }));
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    await settle(fixture);
    const page = fixture.componentInstance as unknown as {
      openWithdraw(): void; confirmWithdraw(reason: string): Promise<void>;
    };
    page.openWithdraw();
    await page.confirmWithdraw('The structural fee used the wrong floor area.');
    expect(error).toHaveBeenCalledWith('This deployment cannot withdraw assessments yet.');
  }, MOUNT_BUDGET);

  it('shows another officer’s withdrawal live, on the next payments pulse, without a reload', async () => {
    const fixture = mount({ officer: superAdmin, status: 'Submitted' });
    let el = await settle(fixture);
    expect(assessmentStatus(el)).toBe('Submitted');

    // The lead withdrew it from their own screen.
    open = null;
    await TestBed.inject(LiveRefresh).pulse(new Set(['payments']));
    el = await settle(fixture);

    expect(assessmentStatus(el)).toBeNull();
    expect(el.querySelector('[data-testid="assessment-withdrawn-note"]')).not.toBeNull();
    expect(withdraw).not.toHaveBeenCalled();
  }, MOUNT_BUDGET);

  it('a pulse that changes nothing leaves unsaved line edits alone', async () => {
    const fixture = mount({ officer: superAdmin, status: 'Draft' });
    await settle(fixture);
    const page = fixture.componentInstance as unknown as {
      lineDrafts: Record<string, { amount: string; basis: string; included: boolean }>;
    };
    page.lineDrafts['filing'].amount = '2000.00';
    await TestBed.inject(LiveRefresh).pulse(new Set(['payments']));
    await settle(fixture);
    expect(page.lineDrafts['filing'].amount).toBe('2000.00');
  }, MOUNT_BUDGET);

  it('refuses a cleared amount box or 3 decimals rather than saving 0 or rounding (ED-28)', async () => {
    const fixture = mount({ officer: superAdmin, status: 'Draft' });
    await settle(fixture);
    const error = vi.spyOn(TestBed.inject(ToastService), 'error');
    const page = fixture.componentInstance as unknown as {
      lineDrafts: Record<string, { amount: unknown; basis: string; included: boolean }>;
      saveLine(line: string): Promise<void>;
    };
    // The mock has no setAssessmentLine: reaching the server would throw.
    page.lineDrafts['filing'].amount = null; // a cleared number box
    await page.saveLine('filing');
    page.lineDrafts['filing'].amount = 12.345;
    await page.saveLine('filing');
    expect(error).toHaveBeenCalledTimes(2);
    expect(error.mock.calls[0][0]).toContain('no more than 2 decimals');
  }, MOUNT_BUDGET);
});
