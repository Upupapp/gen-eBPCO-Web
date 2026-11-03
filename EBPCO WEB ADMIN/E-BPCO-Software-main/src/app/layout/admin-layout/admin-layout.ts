import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { QueueLoader } from '../../core/domain/queue-loader';
import { LiveRefresh } from '../../core/session/live-refresh';
import { Sidebar } from '../../shared/sidebar/sidebar';

/**
 * The shell every authenticated route renders inside.
 *
 * It loads the application queue, and that is the whole reason it now has a
 * constructor. Until 2 Sep exactly one page called the API — Applications —
 * and every other surface read whatever happened to be in the store. Login
 * lands on `/dashboard`, so on every sign-in an officer met figures built from
 * 50 generated applications (S-1).
 *
 * Loading here rather than in each page means no page has to remember, and a
 * page added later inherits it. `ensureLoaded` is idempotent, so this costs one
 * request per session rather than one per navigation.
 *
 * Not awaited, but the first answer is waited for on screen: until it lands
 * the content area shows "Loading the office's applications…" (with the
 * sidebar) instead of pages built from the seed. Owner, 3 Nov 2026: every
 * officer met "These are sample applications" and made-up figures for about a
 * second on each sign-in. If the server takes longer than `PATIENCE_MS` the
 * pages show anyway, each stating its state (seed, failed or loaded) as before,
 * so a slow server never leaves a blank screen.
 */
@Component({
  selector: 'app-admin-layout',
  imports: [RouterOutlet, Sidebar],
  templateUrl: './admin-layout.html',
  styleUrl: './admin-layout.scss',
})
export class AdminLayout {
  static readonly PATIENCE_MS = 12_000;

  private readonly loader = inject(QueueLoader);
  private readonly patienceOut = signal(false);
  /** The first answer for this officer is on its way, and not for too long. */
  protected readonly waiting = computed(() => this.loader.awaitingFirst() && !this.patienceOut());

  constructor() {
    const live = inject(LiveRefresh);
    void this.loader.ensureLoaded();
    const patience = setTimeout(() => this.patienceOut.set(true), AdminLayout.PATIENCE_MS);

    // Every screen refreshes on one pulse (see LiveRefresh): on a timer while
    // the tab is visible, and at once when the officer comes back to it.
    const visible = (): boolean => document.visibilityState === 'visible';
    const timer = setInterval(() => {
      if (visible()) void live.pulse();
    }, LiveRefresh.INTERVAL_MS);
    const onVisible = (): void => {
      if (visible()) void live.pulse();
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(patience);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });
  }
}
