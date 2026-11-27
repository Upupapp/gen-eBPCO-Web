import { TestBed } from '@angular/core/testing';

import { DilgSeal } from './dilg-seal';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { CASTILLA_TEST_SETTINGS, installCastilla, resetLgu } from '../../core/lgu/lgu-settings.testing';

describe('DilgSeal (the LGU seal)', () => {
  afterEach(() => resetLgu());

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(DilgSeal);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it('draws the generic emblem, named for the product, before an LGU is set up', () => {
    const element = render();
    expect(element.querySelector('img')).toBeNull();
    const emblem = element.querySelector('svg.seal-emblem');
    expect(emblem?.getAttribute('role')).toBe('img');
    expect(emblem?.getAttribute('aria-label')).toBe('eBPCO emblem');
  });

  it('names the LGU on the emblem when it has no seal uploaded', () => {
    installCastilla();
    expect(render().querySelector('svg.seal-emblem')?.getAttribute('aria-label'))
      .toBe(`${CASTILLA_TEST_SETTINGS.lgu!.officialName} seal`);
  });

  it('shows the uploaded seal from its blob: URL', () => {
    installCastilla();
    const store = TestBed.inject(LguSettings);
    // The store fetches the seal itself; here its object URL is put in place directly.
    (store as unknown as { _sealUrl: { set(v: string): void } })._sealUrl.set('blob:seal');
    const img = render().querySelector('img.seal') as HTMLImageElement | null;
    expect(img?.getAttribute('src')).toBe('blob:seal');
    expect(img?.alt).toBe(`${CASTILLA_TEST_SETTINGS.lgu!.officialName} seal`);
    expect(render().querySelector('svg')).toBeNull();
  });
});
