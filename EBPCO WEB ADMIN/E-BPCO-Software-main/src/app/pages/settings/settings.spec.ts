import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import axe from 'axe-core';

import { Settings, fieldFor } from './settings';
import { LguSettingsApi, PlaceOption } from '../../core/lgu/lgu-settings.api';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { DEFAULT_LGU_SETTINGS, LguSettingsInput, StaffLguSettings } from '../../core/lgu/lgu-settings.model';
import { SAMPLE_TEST_SETTINGS, resetLgu } from '../../core/lgu/lgu-settings.testing';
import { ToastService } from '../../shared/toast/toast.service';
import { ALL_STAFF_ROLES, canAccessPath } from '../../core/session/permissions';

/**
 * The Settings page (docs/LGU-SETTINGS.md): the LGU, identity, seal and
 * photo, colours, contact, offices, signatories, number formats and forms.
 * The API is stubbed; what is checked is what the page sends, refuses and
 * shows.
 */

const SAMPLE: StaffLguSettings = { ...SAMPLE_TEST_SETTINGS, updatedAt: '2026-11-27T02:00:00.000Z', updatedBy: 'Ana Reyes' };
const UNCONFIGURED: StaffLguSettings = { ...DEFAULT_LGU_SETTINGS, updatedAt: null, updatedBy: null };

const ok = <T>(value: T) => Promise.resolve({ kind: 'ok' as const, value });
const places = (...names: [string, string][]): PlaceOption[] => names.map(([code, name]) => ({ code, name }));

function stubApi(settings: StaffLguSettings) {
  return {
    staffSettings: vi.fn(() => ok(settings)),
    publicSettings: vi.fn(() => ok(settings)),
    barangays: vi.fn(() => ok([])),
    save: vi.fn((input: LguSettingsInput) => Promise.resolve({ kind: 'done' as const, settings: { ...settings, ...input, lgu: settings.lgu } as StaffLguSettings })),
    putFile: vi.fn(() => Promise.resolve({ kind: 'done' as const })),
    deleteFile: vi.fn(() => Promise.resolve({ kind: 'done' as const })),
    putForm: vi.fn(() => Promise.resolve({ kind: 'done' as const })),
    deleteForm: vi.fn(() => Promise.resolve({ kind: 'done' as const })),
    regions: vi.fn(() => ok([{ code: '040000000', name: 'CALABARZON', short: 'Region IV-A' }, { code: '050000000', name: 'Bicol Region', short: 'Region V' }, { code: '130000000', name: 'National Capital Region', short: 'NCR' }])),
    provinces: vi.fn((region: string) => ok(region === '040000000'
      ? places([SAMPLE.lgu!.province!.code, SAMPLE.lgu!.province!.name], ['043400000', 'Laguna'])
      : region === '050000000'
      ? places(['051700000', 'Camarines Sur'])
      : places(['133900000', 'First District']))),
    lgus: vi.fn((province: string) => ok(province === '041000000'
      ? places([SAMPLE.lgu!.psgcCode, SAMPLE.lgu!.name], ['041005000', 'Batangas City'])
      : places(['051724000', 'City of Naga']))),
    placeBarangays: vi.fn((lgu: string) => ok(places(...Array.from({ length: lgu === '041022000' ? 33 : 27 }, (_, i): [string, string] => [`${lgu}-${i}`, `Barangay ${i + 1}`])))),
  };
}

type Stub = ReturnType<typeof stubApi>;

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };

/** The page's own state, as the template binds it. */
interface Page {
  draft: Mutable<LguSettingsInput>;
  save(): Promise<void>;
}

async function settle(fixture: ComponentFixture<Settings>): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

async function mount(settings: StaffLguSettings = SAMPLE, query = '') {
  TestBed.resetTestingModule();
  const api = stubApi(settings);
  TestBed.configureTestingModule({
    imports: [Settings],
    providers: [
      provideRouter([{ path: 'settings', component: Settings }]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: LguSettingsApi, useValue: api },
    ],
  });
  if (query !== '') {
    TestBed.overrideProvider(ActivatedRoute, { useValue: { snapshot: { queryParamMap: convertToParamMap({ setup: '1' }) } } });
  }
  const toast = TestBed.inject(ToastService);
  const success = vi.spyOn(toast, 'success');
  const error = vi.spyOn(toast, 'error');
  const store = TestBed.inject(LguSettings);
  const install = vi.spyOn(store, 'install');
  const fixture = TestBed.createComponent(Settings);
  fixture.detectChanges();
  await settle(fixture);
  const el = fixture.nativeElement as HTMLElement;
  const page = fixture.componentInstance as unknown as Page;
  return { fixture, el, page, api, success, error, install };
}

/** Types into a field the way an officer does, so the page redraws as it would. */
async function type(fixture: ComponentFixture<Settings>, selector: string, value: string): Promise<void> {
  const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await settle(fixture);
}

function choose(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
}

const png = (bytes: number, name = 'seal.png', type = 'image/png') => new File([new Uint8Array(bytes)], name, { type });

describe('Settings — access', () => {
  it('is an administration module for staff:administer only', () => {
    expect(canAccessPath('Super Admin', '/settings')).toBe(true);
    expect(canAccessPath('Administrator', '/settings')).toBe(true);
    for (const role of ALL_STAFF_ROLES.filter((r) => r !== 'Super Admin' && r !== 'Administrator')) {
      expect(canAccessPath(role, '/settings')).toBe(false);
    }
  });
});

describe('Settings page', () => {
  afterEach(() => resetLgu());

  it('loads the saved settings into the form, with the LGU chosen in its pickers and its barangays counted', async () => {
    const { el, api } = await mount();
    expect((el.querySelector('#identity-system-name') as HTMLInputElement).value).toBe('eBPCO');
    expect((el.querySelector('#office-obo-name') as HTMLInputElement).value).toContain('Office of the Building Official');
    expect(api.provinces).toHaveBeenCalledWith('040000000');
    expect(api.lgus).toHaveBeenCalledWith('041000000');
    expect(api.placeBarangays).toHaveBeenCalledWith('041022000');
    expect(el.textContent).toContain('33 barangays');
    expect(el.textContent).toContain('Last changed');
    expect(el.textContent).toContain('Ana Reyes');
    expect(el.textContent).not.toContain('has not been set up yet');
  });

  it('says the portal is not set up, and why it matters, until an LGU is chosen', async () => {
    const { el } = await mount(UNCONFIGURED, '?setup=1');
    expect(el.textContent).toContain('Finish setting up eBPCO.');
    expect(el.textContent).toContain('Choose the city or municipality it serves');
  });

  it('refuses to save without an LGU, naming the field', async () => {
    const { fixture, el, page, api, error } = await mount(UNCONFIGURED);
    page.draft.shortCode = 'NEW';
    await page.save();
    fixture.detectChanges();
    expect(api.save).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    expect(el.querySelector('#lgu-psgc')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('warns that records keep their addresses when the LGU is changed', async () => {
    const { fixture, el } = await mount();
    const page = fixture.componentInstance as unknown as { chooseRegion(c: string): Promise<void>; chooseProvince(c: string): Promise<void>; chooseLgu(c: string): Promise<void> };
    await page.chooseRegion('050000000');
    await page.chooseProvince('051700000');
    await page.chooseLgu('051724000');
    await settle(fixture);
    expect(el.textContent).toContain('Records already filed keep the addresses they were filed with');
    expect(el.textContent).toContain('City of Naga');
    expect(el.textContent).toContain('27 barangays');
  });

  it('shows the contrast of the primary colour against white, and refuses one under 4.5:1 before sending', async () => {
    const { fixture, el, page, api } = await mount();
    expect(el.querySelector('.contrast')?.textContent).toMatch(/passes/);
    await type(fixture, 'input[name="primary"]', '#ff9999');
    expect(el.querySelector('.contrast')?.textContent).toMatch(/too light/);
    await page.save();
    fixture.detectChanges();
    expect(api.save).not.toHaveBeenCalled();
    expect(el.textContent).toContain('buttons and links need at least 4.5:1');
  });

  it('shows an example for each number format, and refuses a format the server would', async () => {
    const { fixture, el, page, api } = await mount();
    const year = new Date().getFullYear();
    expect(el.textContent).toMatch(new RegExp(`BP-(${year}|${year + 1})-000001`));
    page.draft.numberFormats.permit = '{LGU}-{YYYY}-{SEQ:6}';
    page.draft.numberFormats.application = 'APP-{SEQ:6}';
    page.draft.numberFormats.orderOfPayment = 'OP-{YY}-{SEQ:3}';
    fixture.detectChanges();
    await page.save();
    fixture.detectChanges();
    expect(api.save).not.toHaveBeenCalled();
    expect(el.textContent).toContain('must contain {PREFIX}');
    expect(el.textContent).toContain('Use exactly one year');
    expect(el.textContent).toContain('n from 4 to 8');
    expect(el.querySelector('#format-permit')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('renders the {LGU} token from the short code in the example', async () => {
    const { fixture, el } = await mount();
    await type(fixture, '#format-application', '{LGU}-{YY}-{SEQ:5}');
    expect(el.textContent).toMatch(/SJB-\d\d-00001/);
  });

  it('saves the whole document, trimmed, and applies it to the portal', async () => {
    const { fixture, el, page, api, success, install } = await mount();
    await type(fixture, '#identity-system-name', '  eBPCO Town  ');
    await type(fixture, '#office-fire-name', 'BFP – Town Fire Station');
    expect(el.textContent).toContain('Unsaved changes');
    await page.save();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledTimes(1);
    const body = api.save.mock.calls[0][0] as LguSettingsInput;
    expect(body.psgcCode).toBe('041022000');
    expect(body.systemName).toBe('eBPCO Town');
    expect(body.offices.fire.name).toBe('BFP – Town Fire Station');
    expect(Object.keys(body).sort()).toEqual(['colours', 'contact', 'numberFormats', 'offices', 'psgcCode', 'shortCode', 'signatories', 'systemName', 'tagline']);
    expect(install).toHaveBeenCalled();
    expect(success).toHaveBeenCalled();
    expect(el.textContent).toContain('All changes saved');
  });

  it('puts each 422 pointer on its field, and lists what names no field', async () => {
    const { fixture, el, page, api } = await mount();
    api.save.mockResolvedValueOnce({
      kind: 'invalid',
      message: 'Some settings were refused.',
      fieldErrors: [
        { pointer: '/offices/obo/email', message: 'This address cannot receive mail.' },
        { pointer: '/numberFormats/permit', message: 'Numbers would collide.' },
        { pointer: '/somethingElse', message: 'The server dislikes something else.' },
      ],
    } as never);
    await page.save();
    await settle(fixture);
    const obo = el.querySelector('#office-obo-email')!;
    expect(obo.getAttribute('aria-invalid')).toBe('true');
    expect(obo.closest('.field')?.textContent).toContain('This address cannot receive mail.');
    expect(el.querySelector('#format-permit')?.closest('.field')?.textContent).toContain('Numbers would collide.');
    expect(el.querySelector('.save-bar [role="alert"]')?.textContent).toContain('The server dislikes something else.');
  });

  it('maps pointers to the nearest field it has', () => {
    expect(fieldFor('/offices/fire/name')).toBe('/offices/fire/name');
    expect(fieldFor('#/contact/zipCode')).toBe('/contact/zipCode');
    expect(fieldFor('/colours/primary/hex')).toBe('/colours/primary');
    expect(fieldFor('/body/systemName')).toBe('/systemName');
    expect(fieldFor('/offices')).toBeNull();
    expect(fieldFor('/nope')).toBeNull();
  });

  it('uploads a seal at once, as base64, and refreshes the portal', async () => {
    const { fixture, el, api, success } = await mount();
    const store = TestBed.inject(LguSettings);
    const refresh = vi.spyOn(store, 'refresh');
    const input = el.querySelectorAll<HTMLInputElement>('input[type="file"]')[0];
    choose(input, png(16));
    await settle(fixture);
    expect(api.putFile).toHaveBeenCalledWith('seal', { fileName: 'seal.png', contentBase64: 'AAAAAAAAAAAAAAAAAAAAAA==' });
    expect(refresh).toHaveBeenCalled();
    expect(success).toHaveBeenCalledWith('Seal saved.');
  });

  it('refuses a seal over 1 MB, and a photo that is not PNG or JPEG, without sending either', async () => {
    const { fixture, el, api, error } = await mount();
    const [seal, photo] = el.querySelectorAll<HTMLInputElement>('input[type="file"]');
    choose(seal, png(1024 * 1024 + 1));
    await settle(fixture);
    choose(photo, png(10, 'hall.gif', 'image/gif'));
    await settle(fixture);
    expect(api.putFile).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('seal.png is larger than 1 MB.');
    expect(error).toHaveBeenCalledWith('hall.gif is not a PNG or JPEG image.');
  });

  it('lists every permit type and the checklist, uploads a PDF for one, and refuses a non-PDF', async () => {
    const { fixture, el, api, error } = await mount({ ...SAMPLE, forms: {} });
    const rows = [...el.querySelectorAll('.forms-table tbody tr')];
    expect(rows.length).toBe(18);
    expect(rows.at(-1)?.textContent).toContain('Documentary requirements checklist');
    expect(rows[0].textContent).toContain('No form uploaded');
    const input = rows[0].querySelector<HTMLInputElement>('input[type="file"]')!;
    choose(input, new File(['%PDF-1.4'], 'bp.docx', { type: 'application/msword' }));
    await settle(fixture);
    expect(api.putForm).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('bp.docx is not a PDF.');
    choose(input, new File(['%PDF-1.4'], 'bp.pdf', { type: 'application/pdf' }));
    await settle(fixture);
    expect(api.putForm).toHaveBeenCalledWith('Building Permit', { fileName: 'bp.pdf', contentBase64: btoa('%PDF-1.4') });
  });

  it('removes an uploaded form only after confirming', async () => {
    const { fixture, el, api } = await mount();
    const remove = el.querySelector<HTMLButtonElement>('button[aria-label="Remove the Building Permit form"]')!;
    remove.click();
    await settle(fixture);
    expect(api.deleteForm).not.toHaveBeenCalled();
    const confirm = [...el.querySelectorAll<HTMLButtonElement>('app-confirm-dialog button')].find((b) => b.textContent?.trim() === 'Remove')!;
    confirm.click();
    await settle(fixture);
    expect(api.deleteForm).toHaveBeenCalledWith('Building Permit');
  });
});

describe('Settings — accessibility of the loaded form', () => {
  // a11y-guarded-screens.spec.ts mounts this page before it has loaded; this
  // runs the same axe rules on every section once the settings are in.
  it('has no violation a component mount can detect', async () => {
    const { el } = await mount();
    expect(el.querySelector('form')).not.toBeNull();
    const results = await axe.run(el, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    const detail = results.violations.map((v) => `${v.id} — ${v.help}: ${v.nodes[0]?.html?.slice(0, 120)}`).join('\n');
    expect(results.violations, detail).toEqual([]);
  }, 120_000);
});
