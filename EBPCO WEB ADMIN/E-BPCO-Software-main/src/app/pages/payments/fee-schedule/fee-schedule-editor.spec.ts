import { TestBed } from '@angular/core/testing';
import { FeeSchedule, FeeScheduleEntry, StaffFeeConfigApi } from '../../../core/api/staff-fee-config.api';
import { FILEABLE_PERMIT_TYPES } from '../../../core/domain/permit.model';
import { ToastService } from '../../../shared/toast/toast.service';
import { FeeScheduleEditor } from './fee-schedule-editor';
import { manilaToday } from '../../../core/format/date';

/**
 * The "Change Fees" dialog (2026-10-06). It replaced one that started empty
 * and added fees one at a time: publishing it as most people would have
 * filled it left every other permit type with no fees, so no application of
 * those types could be assessed.
 */
const ORD = 'Municipal Ordinance 2026-004 s.3';
const ENTRIES: FeeScheduleEntry[] = [
  ...FILEABLE_PERMIT_TYPES.flatMap((permitType) => [
    { permitType, line: 'filing' as const, amountCentavos: 50000, basis: ORD },
    { permitType, line: 'processing' as const, amountCentavos: 120000, basis: ORD },
  ]),
  { permitType: 'Fencing Permit', line: 'structural', amountCentavos: 512000, basis: ORD },
];
const IN_FORCE: FeeSchedule = {
  version: '2026.1', status: 'In force', effectiveFrom: '2026-01-01', effectiveTo: null,
  publishedBy: 'Municipal Ordinance 2026-004', entries: ENTRIES,
};

function render() {
  const published: unknown[] = [];
  const api = {
    publish: (input: unknown) => {
      published.push(input);
      return Promise.resolve({ kind: 'done' as const, schedule: { ...IN_FORCE, version: '2026.2', status: 'Scheduled' as const } });
    },
  };
  const toasts: string[] = [];
  const toast = { success: (m: string) => toasts.push(m), error: (m: string) => toasts.push('ERROR ' + m) };
  TestBed.configureTestingModule({
    imports: [FeeScheduleEditor],
    providers: [
      { provide: StaffFeeConfigApi, useValue: api },
      { provide: ToastService, useValue: toast },
    ],
  });
  const fixture = TestBed.createComponent(FeeScheduleEditor);
  fixture.componentRef.setInput('schedules', [IN_FORCE]);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const input = (label: string) => el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const type = (target: HTMLInputElement, value: string) => {
    target.value = value;
    target.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const click = (text: string) => {
    const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
    if (!button) throw new Error(`no button "${text}"`);
    button.click();
    fixture.detectChanges();
  };
  return { fixture, el, input, type, click, published, toasts };
}

describe('FeeScheduleEditor', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens with the fees in force already filled in', () => {
    const { el, input } = render();
    expect(el.textContent).toContain('Starting from version 2026.1');
    expect(input('Fencing Permit, Structural Fee').value).toBe('5120');
    expect(input('Building Permit, Filing Fee').value).toBe('500');
    expect(input('Building Permit, Electrical Fee').value).toBe('');
  });

  it('will not move on while a permit type people can file has no fee', () => {
    const { el, input, type, click } = render();
    type(input('Sign Permit, Filing Fee'), '');
    type(input('Sign Permit, Processing Fee'), '');
    click('Next: Review');
    expect(el.textContent).toContain('Sign Permit');
    expect(el.textContent).toContain('has no fees');
    expect(el.textContent).not.toContain('What happens when you publish');
  });

  it('publishes the whole schedule, citing the new ordinance only for the changed fee', async () => {
    const { el, fixture, input, type, click, published } = render();
    type(input('Fencing Permit, Structural Fee'), '6000');
    expect(el.textContent).toContain('1 fee different');
    click('Next: Review');

    expect(el.textContent).toContain('Fencing Permit');
    expect(el.textContent).toContain('₱5,120.00');
    expect(el.textContent).toContain('₱6,000.00');

    const ordinance = el.querySelector<HTMLInputElement>('input[placeholder^="e.g. Municipal Ordinance"]')!;
    type(ordinance, 'Municipal Ordinance No. 2026-011');

    // Not without the confirmation.
    click('Publish Fee Schedule');
    expect(published).toEqual([]);
    expect(el.textContent).toContain('Tick the box');

    const confirm = el.querySelector<HTMLInputElement>('.fse-confirm input')!;
    confirm.checked = true;
    confirm.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    click('Publish Fee Schedule');
    await fixture.whenStable();

    expect(published).toHaveLength(1);
    const body = published[0] as { version: string; effectiveFrom: string; publishedBy: string; entries: FeeScheduleEntry[] };
    expect(body.version).toBe('2026.2');
    // Today in Manila, whatever the browser's time zone (standards round, 6 Dec 2026).
    expect(body.effectiveFrom).toBe(manilaToday());
    expect(body.publishedBy).toBe('Municipal Ordinance No. 2026-011');
    expect(body.entries).toHaveLength(ENTRIES.length);
    const structural = body.entries.find((e) => e.permitType === 'Fencing Permit' && e.line === 'structural');
    expect(structural).toEqual({
      permitType: 'Fencing Permit', line: 'structural', amountCentavos: 600000, basis: 'Municipal Ordinance No. 2026-011',
    });
    expect(body.entries.filter((e) => e !== structural).every((e) => e.basis === ORD)).toBe(true);
  });

  it('refuses a version name that already exists', () => {
    const { el, type, click } = render();
    click('Next: Review');
    const version = [...el.querySelectorAll<HTMLInputElement>('.fse-field input')].find((i) => i.value === '2026.2')!;
    type(version, '2026.1');
    click('Publish Fee Schedule');
    expect(el.textContent).toContain('Version "2026.1" already exists');
  });
});
