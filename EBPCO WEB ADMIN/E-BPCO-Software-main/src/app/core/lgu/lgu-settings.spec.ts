import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';

import { LguSettings } from './lgu-settings';
import { DEFAULT_LGU_SETTINGS, contrastRatio, normalizeLguSettings } from './lgu-settings.model';
import { CASTILLA_TEST_BARANGAYS, CASTILLA_TEST_SETTINGS, MANILA_TEST_SETTINGS, NAGA_TEST_SETTINGS, resetLgu } from './lgu-settings.testing';
import { expandFormat, formatProblem } from './number-format';
import { LiveRefresh, onTick } from '../session/live-refresh';
import { changedTopics } from '../session/change-watcher';
import lguPublic from '../api/contract/lgu-public.json';

/** Lets queued promise chains (HTTP answer → install → image fetch) run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('LguSettings store', () => {
  let store: LguSettings;
  let http: HttpTestingController;
  const root = document.documentElement;

  beforeEach(() => {
    resetLgu();
    root.removeAttribute('style');
    document.title = 'eBPCO Admin Portal';
    document.head.querySelectorAll('link[rel~="icon"]').forEach((link) => link.remove());
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/svg+xml';
    icon.href = '/favicon.svg';
    document.head.appendChild(icon);
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:test-${++n}`);
    URL.revokeObjectURL = vi.fn();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    store = TestBed.inject(LguSettings);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      resetLgu();
      TestBed.resetTestingModule();
    }
  });

  it('starts from neutral defaults: the product name, no LGU, the default red', () => {
    expect(store.configured()).toBe(false);
    expect(store.systemName()).toBe('eBPCO');
    expect(store.officialName()).toBe('');
    expect(store.lguName()).toBe('');
    expect(store.kindWord()).toBe('');
    expect(store.colours().primary).toBe('#c81e2c');
    expect(store.sealUrl()).toBeNull();
    expect(store.office('obo').name).toBe(DEFAULT_LGU_SETTINGS.offices.obo.name);
  });

  it('loads GET /lgu, applies the colours, title and seal, and fetches the seal as a blob URL', async () => {
    const loading = store.load(5_000);
    http.expectOne('/lgu').flush({ ...CASTILLA_TEST_SETTINGS, colours: { primary: '#1d4ed8', deep: '#0b1f4d', accent: '#fde68a' }, seal: { url: '/lgu/seal?v=1' } });
    await settle();
    http.expectOne('/lgu/seal?v=1').flush(new Blob(['png']));
    await loading;

    expect(store.status()).toBe('ready');
    expect(store.configured()).toBe(true);
    expect(store.officialName()).toBe(CASTILLA_TEST_SETTINGS.lgu!.officialName);
    expect(store.kindWord()).toBe('Municipality');
    expect(store.addressTail()).toBe(`${CASTILLA_TEST_SETTINGS.lgu!.name}, ${CASTILLA_TEST_SETTINGS.lgu!.province!.name}`);
    expect(root.style.getPropertyValue('--lgu-primary')).toBe('#1d4ed8');
    expect(root.style.getPropertyValue('--lgu-deep')).toBe('#0b1f4d');
    expect(root.style.getPropertyValue('--lgu-accent')).toBe('#fde68a');
    expect(store.sealUrl()).toBe('blob:test-1');
    expect(root.style.getPropertyValue('--lgu-seal')).toBe('url("blob:test-1")');
    expect(root.style.getPropertyValue('--lgu-photo')).toBe('none');
    expect(document.title).toBe(`eBPCO Admin Portal — ${CASTILLA_TEST_SETTINGS.lgu!.officialName}`);
    expect(document.head.querySelector('link[rel~="icon"]')?.getAttribute('href')).toBe('blob:test-1');
  });

  it('never holds start-up past its budget: an API that does not answer leaves the defaults', async () => {
    vi.useFakeTimers();
    try {
      const loading = store.load(2_500);
      await vi.advanceTimersByTimeAsync(2_500);
      await loading;
      expect(store.configured()).toBe(false);
      expect(store.systemName()).toBe('eBPCO');
      expect(root.style.getPropertyValue('--lgu-primary')).toBe('#c81e2c');
      expect(document.title).toBe('eBPCO Admin Portal');
    } finally {
      vi.useRealTimers();
    }
    // A late answer still applies.
    http.expectOne('/lgu').flush(NAGA_TEST_SETTINGS);
    await settle();
    expect(store.officialName()).toBe('City of Naga');
  });

  it('marks the store unavailable when the API cannot be read, keeping the defaults', async () => {
    const loading = store.refresh();
    http.expectOne('/lgu').flush('down', { status: 503, statusText: 'Unavailable' });
    await loading;
    expect(store.status()).toBe('unavailable');
    expect(store.configured()).toBe(false);
  });

  it('fetches the barangays lazily, on first read, once per LGU', async () => {
    await store.install(CASTILLA_TEST_SETTINGS);
    expect(store.barangays()).toEqual([]);
    await settle();
    http.expectOne('/lgu/barangays').flush(CASTILLA_TEST_BARANGAYS.map((name, i) => ({ code: String(i), name })));
    await settle();
    expect(store.barangays()).toHaveLength(CASTILLA_TEST_BARANGAYS.length);
    store.barangays();
    await settle();
    http.expectNone('/lgu/barangays');
  });

  it('prints no province for a Metro Manila city, and "City" for a city', async () => {
    await store.install(MANILA_TEST_SETTINGS, []);
    expect(store.kindWord()).toBe('City');
    expect(store.provinceName()).toBe('First District');
    expect(store.printedProvince()).toBeNull();
    expect(store.addressTail()).toBe('City of Manila');
  });

  it('gives absolute API URLs for forms, and null for a form not uploaded', async () => {
    await store.install(CASTILLA_TEST_SETTINGS, []);
    expect(store.formUrl('Building Permit')).toBe('/lgu/forms/Building%20Permit?v=1');
    expect(store.formUrl('Not a form')).toBeNull();
  });

  it('refreshes when the live-updates feed reports the staff topic "settings"', async () => {
    TestBed.runInInjectionContext(() => onTick(() => store.refresh(), ['settings']));
    TestBed.tick();
    expect(changedTopics({ settings: '1' }, { v: '2', t: { settings: '2' } })).toEqual(new Set(['settings']));

    await TestBed.inject(LiveRefresh).pulse(new Set(['settings']));
    TestBed.tick();
    http.expectOne('/lgu').flush(NAGA_TEST_SETTINGS);
    await settle();
    expect(store.lguName()).toBe('City of Naga');
  });
});

describe('LGU settings model', () => {
  it('reads the contract fixture, and fills half-sent groups from the defaults', () => {
    const settings = normalizeLguSettings(lguPublic.body);
    expect(settings.configured).toBe(true);
    expect(settings.lgu?.officialName).toBe('City of Naga');
    expect(settings.seal?.url).toBe('/lgu/seal?v=3f2a');
    expect(settings.photo).toBeNull();

    const sparse = normalizeLguSettings({ configured: true, lgu: { name: 'Castillejos', kind: 'municipality', region: {} }, offices: { zoning: {} } });
    expect(sparse.lgu?.officialName).toBe('Municipality of Castillejos');
    expect(sparse.offices.zoning.name).toBe(DEFAULT_LGU_SETTINGS.offices.zoning.name);
    expect(sparse.colours).toEqual(DEFAULT_LGU_SETTINGS.colours);
  });

  it('treats an unconfigured answer as not configured', () => {
    expect(normalizeLguSettings({ configured: false, systemName: 'eBPCO', lgu: null }).configured).toBe(false);
  });

  it('measures contrast as WCAG does', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#c81e2c', '#ffffff')).toBeGreaterThan(4.5);
    expect(contrastRatio('#ff6b6b', '#ffffff')).toBeLessThan(4.5);
  });
});

describe('number formats', () => {
  it('expands every token', () => {
    expect(expandFormat('{PREFIX}-{YYYY}-{SEQ:6}', { prefix: 'BP', year: 2026, seq: 1 })).toBe('BP-2026-000001');
    expect(expandFormat('{LGU}/{YY}/{SEQ:4}', { shortCode: 'NAG', year: 2026, seq: 42 })).toBe('NAG/26/0042');
  });

  it('applies the API rules', () => {
    expect(formatProblem('{PREFIX}-{YYYY}-{SEQ:6}', 'permit', '')).toBeNull();
    expect(formatProblem('{YYYY}-{SEQ:6}', 'permit', '')).toMatch(/PREFIX/);
    expect(formatProblem('{PREFIX}-{YYYY}-{SEQ:6}', 'application', '')).toMatch(/only in the permit/);
    expect(formatProblem('OP-{SEQ:6}', 'orderOfPayment', '')).toMatch(/year/);
    expect(formatProblem('OP-{YYYY}-{SEQ:3}', 'orderOfPayment', '')).toMatch(/4 to 8/);
    expect(formatProblem('OP-{YYYY}-{SEQ:6}-{SEQ:6}', 'orderOfPayment', '')).toMatch(/once/);
    expect(formatProblem('op-{YYYY}-{SEQ:6}', 'orderOfPayment', '')).toMatch(/capital/);
    expect(formatProblem('{LGU}-{YYYY}-{SEQ:6}', 'application', '')).toMatch(/short code/);
    expect(formatProblem('{LGU}-{YYYY}-{SEQ:6}', 'application', 'NAG')).toBeNull();
    expect(formatProblem('ABCDEFGHIJKLMNOPQRSTUVWXYZ-{PREFIX}-{YYYY}-{SEQ:8}', 'permit', '')).toMatch(/limit is 40/);
  });
});
