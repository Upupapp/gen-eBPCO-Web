import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SPLASH_FADE_MS, SPLASH_MS, SPLASH_SEEN_KEY, SplashScreen } from './splash-screen';

describe('SplashScreen', () => {
  beforeEach(async () => {
    sessionStorage.removeItem(SPLASH_SEEN_KEY);
    vi.useFakeTimers();
    await TestBed.configureTestingModule({ imports: [SplashScreen] }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.removeItem(SPLASH_SEEN_KEY);
  });

  function render() {
    const fixture = TestBed.createComponent(SplashScreen);
    fixture.detectChanges();
    return fixture;
  }

  it('shows on the first load of a session, as a status the screen reader announces', () => {
    const fixture = render();
    const splash = fixture.nativeElement.querySelector('.splash') as HTMLElement;
    expect(splash).toBeTruthy();
    expect(splash.getAttribute('role')).toBe('status');
    expect(sessionStorage.getItem(SPLASH_SEEN_KEY)).toBe('1');
  });

  it('fades out and goes away on its own', () => {
    const fixture = render();
    vi.advanceTimersByTime(SPLASH_MS);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.splash.leaving')).toBeTruthy();
    vi.advanceTimersByTime(SPLASH_FADE_MS);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.splash')).toBeNull();
  });

  it('ends at once on "Skip intro"', () => {
    const fixture = render();
    (fixture.nativeElement.querySelector('.skip') as HTMLButtonElement).click();
    vi.advanceTimersByTime(SPLASH_FADE_MS);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.splash')).toBeNull();
  });

  it('does not show again in the same session', () => {
    sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
    const fixture = render();
    expect(fixture.nativeElement.querySelector('.splash')).toBeNull();
  });
});
