import { DOCUMENT, Injectable, inject } from '@angular/core';

import { ChangeStamp, StaffChangesApi } from '../api/staff-changes.api';
import { TokenStore } from '../api/token-store';
import { LiveRefresh, STAFF_TOPICS, StaffTopic } from './live-refresh';
import { SessionService } from './session.service';

/** Changes seen and not yet pulsed: some topics, or everything. */
export type Pending = ReadonlySet<StaffTopic> | 'all';

/**
 * Live updates: asks the API every second whether anything this officer can
 * see has changed, and runs the portal's pulse (`LiveRefresh`) the moment it
 * has (owner, 15 Nov 2026: the portal should update live, about every
 * second, not every 15 s).
 *
 * The check, `GET /staff/changes`, is one small request answering a version
 * and a stamp per topic. An equal version costs nothing more. A new one runs
 * the pulse for the topics that moved; the pulse keeps its rule of waiting
 * while the officer types or has a dialog open, and what changed meanwhile is
 * held and runs the moment they stop.
 *
 * It never signs anyone out. The check is sent with `KEEP_SESSION_ON_401`,
 * and any failure (a 401, a network error, a 5xx, an API without the route)
 * is ignored and the check tried again, backing off from every second to
 * every 30 s while failures last. No check and no pulse is sent while the
 * access token is about to expire, so the session's own refresh
 * (`SessionService.scheduleRefresh`) goes first; nor for a moment after the
 * tab comes back or the computer wakes, when that refresh may be catching up.
 *
 * A full pulse still runs at least once a minute while the tab is visible --
 * every 15 s, the old cadence, while checks are failing -- and a moment after
 * the officer comes back to the tab, so a change the check missed costs a
 * minute at most, never a reload.
 *
 * Driven by `AdminLayout`, which starts it with the signed-in shell and stops
 * it with it. Hidden tabs send nothing.
 */
@Injectable({ providedIn: 'root' })
export class ChangeWatcher {
  static readonly CHECK_MS = 1_000;
  /** A full pulse at least this often while the tab is visible... */
  static readonly SAFETY_MS = 60_000;
  /** ...and this often while the checks are failing (the cadence before checks existed). */
  static readonly FALLBACK_MS = 15_000;
  /** After the tab comes back or the computer wakes: time for the token refresh to land first. */
  static readonly WAKE_GRACE_MS = 2_000;
  static readonly MAX_BACKOFF_MS = 30_000;
  /** No check or pulse with less token life than this: its refresh is due. */
  static readonly EXPIRY_MARGIN_S = 30;

  private readonly api = inject(StaffChangesApi);
  private readonly live = inject(LiveRefresh);
  private readonly session = inject(SessionService);
  private readonly tokens = inject(TokenStore);
  private readonly document = inject(DOCUMENT);

  /** The last version seen, and its topics' stamps; null until the first answer, which only sets them. */
  private version: string | null = null;
  private stamps: Readonly<Record<string, string>> = {};
  /** Whose version that is: another officer signing in on this tab starts again. */
  private account: string | null | undefined = undefined;
  private pending: Pending | null = null;
  private beating = false;
  private failures = 0;
  private nextCheckAt = 0;
  private quietUntil = 0;
  private lastBeatAt: number | null = null;
  private lastPulseAt: number | null = null;
  private stopTimers: (() => void) | null = null;

  /** Starts the one-second beat; the shell has just loaded everything, so that counts as the last pulse. */
  start(): void {
    this.stop();
    this.resetVersion();
    this.pending = null;
    this.failures = 0;
    this.nextCheckAt = 0;
    this.quietUntil = 0;
    this.lastBeatAt = null;
    this.lastPulseAt = Date.now();
    const timer = setInterval(() => void this.beat(), ChangeWatcher.CHECK_MS);
    const onVisibility = (): void => {
      if (this.visible()) this.woke();
    };
    this.document.addEventListener('visibilitychange', onVisibility);
    this.stopTimers = () => {
      clearInterval(timer);
      this.document.removeEventListener('visibilitychange', onVisibility);
    };
  }

  stop(): void {
    this.stopTimers?.();
    this.stopTimers = null;
  }

  /** The tab came back, or the computer woke: a full pulse once the grace has passed. */
  woke(now: number = Date.now()): void {
    this.quietUntil = now + ChangeWatcher.WAKE_GRACE_MS;
    this.hold('all');
  }

  /** One beat: check for changes, then pulse what changed, when nothing stands in the way. */
  async beat(now: number = Date.now()): Promise<void> {
    // Beats far apart: the computer slept, or the browser held the timer of a
    // hidden tab. Either way the token may be stale for a moment.
    if (this.lastBeatAt !== null && now - this.lastBeatAt > ChangeWatcher.CHECK_MS * 5) this.woke(now);
    this.lastBeatAt = now;
    // The last check or pulse is still on its way (a slow network): no second one beside it.
    if (this.beating) return;
    const lastPulseAt = this.lastPulseAt ?? now;
    this.lastPulseAt = lastPulseAt;

    if (!this.visible() || !this.signedIn()) return;
    const account = this.session.accountId();
    if (account !== this.account) {
      this.resetVersion();
      this.account = account;
    }
    if (now < this.quietUntil || !this.tokenFresh()) return;

    this.beating = true;
    try {
      if (now >= this.nextCheckAt) await this.check(now);
      const safety = this.failures > 0 ? ChangeWatcher.FALLBACK_MS : ChangeWatcher.SAFETY_MS;
      if (now - lastPulseAt >= safety) this.hold('all');
      const pending = this.pending;
      if (pending !== null && await this.live.pulse(pending === 'all' ? undefined : pending)) {
        this.pending = null;
        this.lastPulseAt = now;
      }
    } finally {
      this.beating = false;
    }
  }

  private async check(now: number): Promise<void> {
    const stamp = await this.api.current();
    if (stamp === null) {
      this.failures += 1;
      // Every beat at first, then 2 s, 4 s ... (half a beat early, so timer jitter never skips one).
      const wait = Math.min(ChangeWatcher.MAX_BACKOFF_MS, ChangeWatcher.CHECK_MS * 2 ** Math.min(this.failures - 1, 10));
      this.nextCheckAt = now + wait - ChangeWatcher.CHECK_MS / 2;
      return;
    }
    this.failures = 0;
    this.nextCheckAt = 0;
    if (this.version !== null && stamp.v !== this.version) this.hold(changedTopics(this.stamps, stamp));
    this.version = stamp.v;
    this.stamps = stamp.t;
  }

  private hold(topics: Pending): void {
    if (topics === 'all' || this.pending === 'all') {
      this.pending = 'all';
      return;
    }
    this.pending = new Set([...(this.pending ?? []), ...topics]);
  }

  private resetVersion(): void {
    this.version = null;
    this.stamps = {};
  }

  private visible(): boolean {
    return this.document.visibilityState === 'visible';
  }

  private signedIn(): boolean {
    return this.session.isAuthenticated() && this.tokens.access() !== null;
  }

  private tokenFresh(): boolean {
    const left = this.tokens.expiresInSeconds();
    return left === null || left > ChangeWatcher.EXPIRY_MARGIN_S;
  }
}

/**
 * The topics whose stamps differ between two answers. Everything when one of
 * them is a topic this portal does not know yet, or when the version moved
 * without any topic saying why: a full pulse is the safe reading of both.
 */
export function changedTopics(before: Readonly<Record<string, string>>, after: ChangeStamp): Pending {
  const known = new Set<string>(STAFF_TOPICS);
  const changed = new Set<StaffTopic>();
  for (const topic of new Set([...Object.keys(before), ...Object.keys(after.t)])) {
    if (before[topic] === after.t[topic]) continue;
    if (!known.has(topic)) return 'all';
    changed.add(topic as StaffTopic);
  }
  return changed.size === 0 ? 'all' : changed;
}
