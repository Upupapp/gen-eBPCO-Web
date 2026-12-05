import { TestBed } from '@angular/core/testing';

import { DilgSeal, SMALL_LOGO_MAX } from './dilg-seal';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { SAMPLE_TEST_SETTINGS, installSampleLgu, resetLgu } from '../../core/lgu/lgu-settings.testing';

describe('DilgSeal (the LGU seal)', () => {
  afterEach(() => resetLgu());

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(DilgSeal);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  function renderAt(size: number): HTMLElement {
    const fixture = TestBed.createComponent(DilgSeal);
    fixture.componentRef.setInput('size', size);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it('shows the eBPCO logo, named for the product, before an LGU is set up', () => {
    const logo = render().querySelector('img.seal-emblem') as HTMLImageElement | null;
    expect(logo?.getAttribute('src')).toBe('/brand/ebpco-seal.svg');
    expect(logo?.alt).toBe('eBPCO logo');
  });

  it('keeps the logo, not an LGU name, when the LGU has no seal uploaded', () => {
    installSampleLgu();
    const logo = render().querySelector('img.seal-emblem') as HTMLImageElement | null;
    expect(logo?.getAttribute('src')).toBe('/brand/ebpco-seal.svg');
    expect(logo?.alt).toBe('eBPCO logo');
  });

  it('uses the simplified logo at sidebar and form sizes', () => {
    expect(renderAt(SMALL_LOGO_MAX).querySelector('img.seal-emblem')?.getAttribute('src')).toBe('/brand/ebpco-seal-small.svg');
    expect(renderAt(SMALL_LOGO_MAX + 1).querySelector('img.seal-emblem')?.getAttribute('src')).toBe('/brand/ebpco-seal.svg');
  });

  it('shows the uploaded seal from its blob: URL', () => {
    installSampleLgu();
    const store = TestBed.inject(LguSettings);
    // The store fetches the seal itself; here its object URL is put in place directly.
    (store as unknown as { _sealUrl: { set(v: string): void } })._sealUrl.set('blob:seal');
    const img = render().querySelector('img.seal') as HTMLImageElement | null;
    expect(img?.getAttribute('src')).toBe('blob:seal');
    expect(img?.alt).toBe(`${SAMPLE_TEST_SETTINGS.lgu!.officialName} seal`);
    expect(render().querySelector('img.seal-emblem')).toBeNull();
  });
});
