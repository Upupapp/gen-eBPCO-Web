import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';

import { LguSettings } from '../../core/lgu/lgu-settings';
import { DilgSeal } from '../dilg-seal/dilg-seal';

/** sessionStorage key: the loading screen has shown in this browser session. */
export const SPLASH_SEEN_KEY = 'ebpco-admin-splash-seen';
/** How long the loading screen stays up; matches the bar's fill in splash-screen.scss. */
export const SPLASH_MS = 2800;
/** With reduced motion there is nothing to watch, so it only stays long enough to read. */
export const SPLASH_REDUCED_MS = 900;
/** The fade-out after it ends. */
export const SPLASH_FADE_MS = 300;

/**
 * The loading screen: the very first thing the portal shows (owner, Dec 2026).
 *
 * The LGU's seal, the system's name and tagline, and a filling bar, over the
 * LGU's own colours — then it fades and whatever route was asked for is
 * already underneath, so nothing waits on it. It shows once per browser
 * session, like the sign-in intro after it, and "Skip intro" ends it at once.
 *
 * It never holds anything back: the router starts the first page while this
 * is up, so on a slow connection it covers loading the app has to do anyway.
 */
@Component({
  selector: 'app-splash-screen',
  imports: [DilgSeal],
  templateUrl: './splash-screen.html',
  styleUrl: './splash-screen.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SplashScreen {
  private readonly lgu = inject(LguSettings);

  protected readonly systemName = this.lgu.systemName;
  protected readonly tagline = this.lgu.tagline;

  /** Up, fading out, or gone. */
  protected readonly state = signal<'up' | 'leaving' | 'gone'>(seen() ? 'gone' : 'up');

  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    if (this.state() === 'gone') return;
    markSeen();
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.timers.push(setTimeout(() => this.end(), reduced ? SPLASH_REDUCED_MS : SPLASH_MS));
    inject(DestroyRef).onDestroy(() => this.timers.forEach(clearTimeout));
  }

  /** Ends it now (the timer, or "Skip intro"). */
  end(): void {
    if (this.state() !== 'up') return;
    this.state.set('leaving');
    this.timers.push(setTimeout(() => this.state.set('gone'), SPLASH_FADE_MS));
  }
}

function seen(): boolean {
  try {
    return sessionStorage.getItem(SPLASH_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
  } catch {
    // Storage refused (private mode, blocked site data): it may show again next load.
  }
}
