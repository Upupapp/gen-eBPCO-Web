import { TestBed } from '@angular/core/testing';
import { ComponentFixture } from '@angular/core/testing';

import { AUTH_INTRO_MS, AUTH_INTRO_SEEN_KEY, AuthLayout } from './auth-layout';
import {
  MANILA_TEST_SETTINGS,
  NAGA_TEST_SETTINGS,
  installSampleLgu,
  installLgu,
  resetLgu,
} from '../../core/lgu/lgu-settings.testing';

function stubReducedMotion(reduced: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: reduced && query.includes('reduce'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

function render(intro: boolean): ComponentFixture<AuthLayout> {
  const fixture = TestBed.createComponent(AuthLayout);
  fixture.componentRef.setInput('intro', intro);
  fixture.detectChanges();
  return fixture;
}

const playing = (fixture: ComponentFixture<AuthLayout>) =>
  (fixture.nativeElement as HTMLElement).classList.contains('intro');

describe('AuthLayout', () => {
  beforeEach(async () => {
    installSampleLgu();
    sessionStorage.clear();
    stubReducedMotion(false);
    await TestBed.configureTestingModule({ imports: [AuthLayout] }).compileComponents();
  });

  afterEach(() => {
    resetLgu();
    sessionStorage.clear();
    vi.useRealTimers();
  });

  describe('the LGU panel, from Settings', () => {
    it('names only the system on the panel, and credits the LGU, with the province, in the footer', () => {
      const el = render(false).nativeElement as HTMLElement;
      expect(el.querySelector('.brand-big')?.textContent?.trim()).toBe('eBPCO');
      expect(el.querySelector('.tagline')?.textContent?.trim()).toBe(
        'Electronic Building Permit and Certificate of Occupancy',
      );
      expect(el.querySelector('.visual .content')?.textContent).not.toContain('San Jose');
      expect(el.querySelector('.foot')?.textContent).toContain('Municipality of San Jose, Batangas. All rights reserved.');
      expect(el.querySelector('.visual')?.getAttribute('aria-label')).toBe('eBPCO, Municipality of San Jose, Batangas');
    });

    it('shows another LGU when Settings name another one', () => {
      installLgu(NAGA_TEST_SETTINGS);
      const el = render(false).nativeElement as HTMLElement;
      expect(el.querySelector('.foot')?.textContent).toContain('City of Naga, Camarines Sur. All rights reserved.');
      expect(el.textContent).not.toContain('San Jose');
      expect(el.textContent).not.toContain('Batangas');
    });

    it('prints no province for a Metro Manila city', () => {
      installLgu(MANILA_TEST_SETTINGS);
      const el = render(false).nativeElement as HTMLElement;
      expect(el.querySelector('.foot')?.textContent).toContain('City of Manila. All rights reserved.');
      expect(el.textContent).not.toContain('First District');
    });

    it('before an LGU is set up, names only the system', () => {
      resetLgu();
      const el = render(false).nativeElement as HTMLElement;
      expect(el.querySelector('.foot')?.textContent).toContain('eBPCO. All rights reserved.');
      expect(el.querySelector('.visual')?.getAttribute('aria-label')).toBe('eBPCO');
    });
  });

  describe('the welcome intro', () => {
    it('plays on the first visit of the session, with a Skip button', () => {
      const fixture = render(true);
      expect(playing(fixture)).toBe(true);
      expect((fixture.nativeElement as HTMLElement).querySelector('.skip')?.textContent?.trim()).toBe('Skip intro');
    });

    it('does not play on pages that did not ask for it (register, reset password)', () => {
      expect(playing(render(false))).toBe(false);
    });

    it('does not play again once seen in this session', () => {
      sessionStorage.setItem(AUTH_INTRO_SEEN_KEY, '1');
      expect(playing(render(true))).toBe(false);
    });

    it('never plays under reduced motion', () => {
      stubReducedMotion(true);
      expect(playing(render(true))).toBe(false);
    });

    it('ends by itself when the intro is over, and is remembered', () => {
      vi.useFakeTimers();
      const fixture = render(true);
      vi.advanceTimersByTime(AUTH_INTRO_MS);
      fixture.detectChanges();
      expect(playing(fixture)).toBe(false);
      expect(sessionStorage.getItem(AUTH_INTRO_SEEN_KEY)).toBe('1');
    });

    it('ends at once on Skip', () => {
      const fixture = render(true);
      ((fixture.nativeElement as HTMLElement).querySelector('.skip') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(playing(fixture)).toBe(false);
      expect((fixture.nativeElement as HTMLElement).querySelector('.skip')).toBeNull();
    });

    it('ends at once on Escape', () => {
      const fixture = render(true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      fixture.detectChanges();
      expect(playing(fixture)).toBe(false);
    });

    it('ends when focus moves into the form, so a keyboard user is never typing into a hidden card', () => {
      const fixture = render(true);
      const panel = (fixture.nativeElement as HTMLElement).querySelector('.panel') as HTMLElement;
      panel.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      fixture.detectChanges();
      expect(playing(fixture)).toBe(false);
    });
  });
});
