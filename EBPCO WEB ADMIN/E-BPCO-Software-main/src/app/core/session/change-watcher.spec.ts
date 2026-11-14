import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { ChangeWatcher, changedTopics } from './change-watcher';
import { LiveRefresh } from './live-refresh';
import { SessionService } from './session.service';
import { QueueLoader } from '../domain/queue-loader';
import { ApiClient } from '../api/api.client';
import { authInterceptor } from '../api/auth.interceptor';
import { ChangeStamp, StaffChangesApi, toChangeStamp } from '../api/staff-changes.api';
import { TokenStore } from '../api/token-store';

/**
 * Live updates (owner, 15 Nov 2026: "update live, about every second"): the
 * portal asks `GET /staff/changes` every second and pulses only when the
 * version moved -- never signing anyone out over it, never from a hidden tab,
 * and never under an officer who is typing or has a dialog open.
 */
describe('ChangeWatcher', () => {
  const T0 = 1_000_000;
  let refreshes: number;
  let checks: number;
  let answers: (ChangeStamp | null)[];
  let otherwise: ChangeStamp | null;

  function stamp(v: string, t: Record<string, string> = {}): ChangeStamp {
    return { v, t };
  }

  function configure(changes: 'fake' | 'real'): void {
    refreshes = 0;
    checks = 0;
    answers = [];
    otherwise = null;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: QueueLoader, useValue: { refresh: () => { refreshes += 1; return Promise.resolve(); } } },
        ...(changes === 'fake'
          ? [{
            provide: StaffChangesApi,
            useValue: {
              current: () => {
                checks += 1;
                return Promise.resolve(answers.length > 0 ? answers.shift()! : otherwise);
              },
            },
          }]
          : []),
      ],
    });
    TestBed.inject(TokenStore).set({ accessToken: 'access', refreshToken: 'refresh', expiresIn: 900 });
    TestBed.inject(SessionService).devBypass();
    showTab('visible');
  }

  function setup(): { watcher: ChangeWatcher; live: LiveRefresh } {
    configure('fake');
    return { watcher: TestBed.inject(ChangeWatcher), live: TestBed.inject(LiveRefresh) };
  }

  function showTab(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  }

  afterEach(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    TestBed.inject(TokenStore).clear();
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.innerHTML = '';
  });

  it('takes the first answer as the starting point, and pulses only when the version moves', async () => {
    const { watcher, live } = setup();
    answers = [
      stamp('1', { applications: 'a1' }),
      stamp('1', { applications: 'a1' }),
      stamp('2', { applications: 'a2' }),
    ];

    await watcher.beat(T0);
    await watcher.beat(T0 + 1_000);
    expect(checks).toBe(2);
    expect(live.tick()).toBe(0);
    expect(refreshes).toBe(0);

    await watcher.beat(T0 + 2_000);
    expect(live.tick()).toBe(1);
    expect(refreshes).toBe(1);
  });

  it('fetches the shared list only when applications or payments moved, and tells screens which topics did', async () => {
    const { watcher, live } = setup();
    answers = [
      stamp('1', { applications: 'a1', citizens: 'c1' }),
      stamp('2', { applications: 'a1', citizens: 'c2' }),
    ];

    await watcher.beat(T0);
    await watcher.beat(T0 + 1_000);

    expect(live.tick()).toBe(1);
    expect(refreshes).toBe(0);
    expect(live.covered().citizens).toBe(1);
    expect(live.covered().applications).toBe(0);
  });

  it('sends nothing from a hidden tab', async () => {
    const { watcher, live } = setup();
    showTab('hidden');
    otherwise = stamp('1');

    await watcher.beat(T0);
    await watcher.beat(T0 + 1_000);

    expect(checks).toBe(0);
    expect(live.tick()).toBe(0);
  });

  it('sends nothing once the officer is signed out', async () => {
    const { watcher } = setup();
    TestBed.inject(TokenStore).clear();
    TestBed.inject(SessionService).forceSignOut();

    await watcher.beat(T0);

    expect(checks).toBe(0);
  });

  it('holds a change while the officer types, and runs it when they stop', async () => {
    const { watcher, live } = setup();
    answers = [stamp('1', { applications: 'a1' }), stamp('2', { applications: 'a2' })];
    otherwise = stamp('2', { applications: 'a2' });
    await watcher.beat(T0);

    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    await watcher.beat(T0 + 1_000);
    await watcher.beat(T0 + 2_000);
    expect(live.tick()).toBe(0);

    field.blur();
    await watcher.beat(T0 + 3_000);
    expect(live.tick()).toBe(1);
    expect(refreshes).toBe(1);
  });

  it('holds a change while a dialog is open, and runs it once it closes', async () => {
    const { watcher, live } = setup();
    answers = [stamp('1', { payments: 'p1' }), stamp('2', { payments: 'p2' })];
    otherwise = stamp('2', { payments: 'p2' });
    await watcher.beat(T0);

    document.body.innerHTML = '<div role="dialog" aria-modal="true">Verify payment?</div>';
    await watcher.beat(T0 + 1_000);
    expect(live.tick()).toBe(0);

    document.body.innerHTML = '';
    await watcher.beat(T0 + 2_000);
    expect(live.tick()).toBe(1);
  });

  it('waits while the access token is about to expire, so its refresh goes first', async () => {
    const { watcher } = setup();
    otherwise = stamp('1');
    TestBed.inject(TokenStore).set({ accessToken: 'access', expiresIn: ChangeWatcher.EXPIRY_MARGIN_S - 10 });

    await watcher.beat(T0);
    expect(checks).toBe(0);

    TestBed.inject(TokenStore).set({ accessToken: 'renewed', expiresIn: 900 });
    await watcher.beat(T0 + 1_000);
    expect(checks).toBe(1);
  });

  it('gives the token refresh a moment after the tab comes back, then refreshes everything', async () => {
    const { watcher, live } = setup();
    otherwise = stamp('1');
    await watcher.beat(T0);

    watcher.woke(T0 + 500);
    await watcher.beat(T0 + 1_000);
    expect(checks).toBe(1);
    expect(live.tick()).toBe(0);

    await watcher.beat(T0 + 500 + ChangeWatcher.WAKE_GRACE_MS);
    expect(checks).toBe(2);
    expect(live.tick()).toBe(1);
    expect(refreshes).toBe(1);
  });

  it('treats beats far apart (the computer slept) like coming back to the tab', async () => {
    const { watcher, live } = setup();
    otherwise = stamp('1');
    await watcher.beat(T0);

    await watcher.beat(T0 + 600_000);
    expect(checks).toBe(1);

    await watcher.beat(T0 + 600_000 + ChangeWatcher.WAKE_GRACE_MS);
    expect(checks).toBe(2);
    expect(live.tick()).toBe(1);
  });

  it('backs off while checks fail, and pulses everything every 15 s meanwhile', async () => {
    const { watcher, live } = setup();

    await watcher.beat(T0);
    await watcher.beat(T0 + 1_000);
    await watcher.beat(T0 + 2_000);
    expect(checks).toBe(2);
    await watcher.beat(T0 + 3_000);
    expect(checks).toBe(3);

    for (let s = 4; s < 15; s++) await watcher.beat(T0 + s * 1_000);
    expect(live.tick()).toBe(0);
    await watcher.beat(T0 + 15_000);
    expect(live.tick()).toBe(1);
    expect(refreshes).toBe(1);
  });

  it('still pulses everything once a minute when nothing seems to change', async () => {
    const { watcher, live } = setup();
    otherwise = stamp('1');

    for (let s = 0; s < 60; s++) await watcher.beat(T0 + s * 1_000);
    expect(live.tick()).toBe(0);

    await watcher.beat(T0 + 60_000);
    expect(live.tick()).toBe(1);
    expect(checks).toBe(61);
  });

  describe('a 401', () => {
    it("on the check is ignored: the officer stays signed in, on the same screen", async () => {
      configure('real');
      const watcher = TestBed.inject(ChangeWatcher);
      const http = TestBed.inject(HttpTestingController);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

      const beat = watcher.beat(T0);
      const request = http.expectOne((r) => r.url.endsWith('/staff/changes'));
      expect(request.request.headers.get('authorization')).toBe('Bearer access');
      request.flush({ title: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
      await beat;

      expect(TestBed.inject(SessionService).isAuthenticated()).toBe(true);
      expect(TestBed.inject(TokenStore).access()).toBe('access');
      expect(navigate).not.toHaveBeenCalled();
      http.verify();
    });

    it("on the officer's own request still ends the session, as before", async () => {
      configure('real');
      const http = TestBed.inject(HttpTestingController);
      vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      const call = TestBed.inject(ApiClient).get('/staff/applications');
      http.expectOne((r) => r.url.endsWith('/staff/applications'))
        .flush({ title: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
      await expect(call).rejects.toBeTruthy();

      expect(TestBed.inject(SessionService).isAuthenticated()).toBe(false);
      expect(TestBed.inject(TokenStore).access()).toBeNull();
    });
  });
});

describe('changedTopics', () => {
  it('names the topics whose stamps moved', () => {
    const moved = changedTopics({ applications: 'a1', payments: 'p1' }, { v: '2', t: { applications: 'a1', payments: 'p2' } });
    expect(moved).toEqual(new Set(['payments']));
  });

  it('is everything for a topic this portal does not know, or a version that moved with no topic', () => {
    expect(changedTopics({ applications: 'a1' }, { v: '2', t: { applications: 'a1', teams: 'x' } })).toBe('all');
    expect(changedTopics({ applications: 'a1' }, { v: '2', t: { applications: 'a1' } })).toBe('all');
  });
});

describe('toChangeStamp', () => {
  it('reads the version and the topics, as text', () => {
    expect(toChangeStamp({ v: 7, t: { applications: 3, payments: 'p', odd: null } }))
      .toEqual({ v: '7', t: { applications: '3', payments: 'p' } });
  });

  it('is null for a body that carries no version', () => {
    expect(toChangeStamp(null)).toBeNull();
    expect(toChangeStamp({ t: {} })).toBeNull();
    expect(toChangeStamp('<html>')).toBeNull();
  });
});
