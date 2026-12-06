import { TestBed } from '@angular/core/testing';

import { PlatformApi, PlatformResult, Tenant } from '../../core/api/platform.api';
import { PlatformTokenStore } from '../../core/api/platform-token-store';
import {
  PlatformStore,
  daysLeft,
  initials,
  provisionCommand,
  statusLabel,
  statusTone,
} from './platform-store';

const tenant = (over: Partial<Tenant> = {}): Tenant => ({
  id: 't1',
  slug: 'naga',
  displayName: 'City of Naga',
  psgcCode: '051724000',
  plan: 'standard',
  status: 'active',
  termStart: '2026-01-15',
  termEnd: '2027-01-14',
  ...over,
});

class FakePlatformApi {
  list: Tenant[] = [];
  next: PlatformResult<unknown> | null = null;
  calls: string[] = [];

  private answer<T>(value: T): PlatformResult<T> {
    const forced = this.next as PlatformResult<T> | null;
    this.next = null;
    return forced ?? { kind: 'ok', value };
  }

  signOut(): void {
    TestBed.inject(PlatformTokenStore).clear();
  }
  async tenants() {
    this.calls.push('tenants');
    return this.answer(this.list);
  }
  async reserve(input: { slug: string; psgcCode: string; displayName: string; plan: string }) {
    this.calls.push(`reserve:${input.slug}`);
    return this.answer(tenant({ ...input, status: 'provisioning', termStart: null, termEnd: null }));
  }
  async setStatus(slug: string, status: string, reason: string) {
    this.calls.push(`status:${slug}:${status}:${reason}`);
    return this.answer(tenant());
  }
  async setTerm(slug: string, _plan: string, _start: string | null, end: string | null) {
    this.calls.push(`term:${slug}:${end}`);
    return this.answer(tenant());
  }
}

describe('PlatformStore', () => {
  let api: FakePlatformApi;
  let store: PlatformStore;

  beforeEach(() => {
    sessionStorage.clear();
    api = new FakePlatformApi();
    TestBed.configureTestingModule({ providers: [{ provide: PlatformApi, useValue: api }] });
    store = TestBed.inject(PlatformStore);
  });

  it('lets only the platform owner change anything; support can look', () => {
    const tokens = TestBed.inject(PlatformTokenStore);
    tokens.set('t', 'platform-support');
    expect(store.mayWrite()).toBe(false);
    tokens.set('t', 'platform-owner');
    expect(store.mayWrite()).toBe(true);
  });

  it('counts provisioning and failed builds together as needing attention', async () => {
    api.list = [
      tenant({ id: 'a', status: 'active' }),
      tenant({ id: 'b', status: 'suspended' }),
      tenant({ id: 'c', status: 'provisioning' }),
      tenant({ id: 'd', status: 'failed' }),
    ];
    await store.load();
    expect(store.counts()).toEqual({ total: 4, active: 1, suspended: 1, pending: 2 });
    expect(store.loaded()).toBe(true);
  });

  it('fetches the list once for every screen that needs it', async () => {
    await store.ensureLoaded();
    await store.ensureLoaded();
    expect(api.calls.filter((c) => c === 'tenants').length).toBe(1);
  });

  it('says the API could not be reached, rather than that it refused, when nothing answered', async () => {
    api.next = { kind: 'unavailable' };
    await store.load();
    expect(store.error()).toBe('The platform API could not be reached. Nothing was changed.');
  });

  it('reserves and reloads, returning the new tenant', async () => {
    const t = await store.reserve({ slug: 'pilar', psgcCode: '056213000', displayName: 'Pilar', plan: 'standard' });
    expect(t?.status).toBe('provisioning');
    expect(api.calls).toEqual(['reserve:pilar', 'tenants']);
  });

  it('shows the server\'s own reason when it refuses a reservation', async () => {
    api.next = { kind: 'refused', message: 'That subdomain is taken.' };
    const t = await store.reserve({ slug: 'naga', psgcCode: '051724000', displayName: 'Naga', plan: 'standard' });
    expect(t).toBeNull();
    expect(store.error()).toBe('That subdomain is taken.');
  });

  it('sends the reason with a status change and confirms it', async () => {
    expect(await store.setStatus(tenant(), 'suspended', 'Term ended')).toBe(true);
    expect(api.calls[0]).toBe('status:naga:suspended:Term ended');
    expect(store.notice()).toBe('City of Naga is now suspended.');
  });

  it('can clear a term end', async () => {
    await store.setTerm(tenant(), null);
    expect(api.calls[0]).toBe('term:naga:null');
  });
});

describe('platform helpers', () => {
  it('counts days to the end of a term, and none once it has passed', () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    expect(daysLeft(tenant({ termEnd: '2026-12-14' }), now)).toBe(10);
    expect(daysLeft(tenant({ termEnd: '2026-11-01' }), now)).toBeNull();
    expect(daysLeft(tenant({ termEnd: null }), now)).toBeNull();
  });

  it('counts from today in Manila, not the browser\'s day', () => {
    // 17:00 UTC on Dec 3 is 1 AM on Dec 4 in Manila: ten days to the 14th, the last day counting as 0 on the day.
    expect(daysLeft(tenant({ termEnd: '2026-12-14' }), Date.parse('2026-12-03T17:00:00Z'))).toBe(10);
    expect(daysLeft(tenant({ termEnd: '2026-12-04' }), Date.parse('2026-12-03T17:00:00Z'))).toBe(0);
  });

  it('shows a status in the status map\'s words and colours, Expired red', () => {
    expect(statusLabel('active')).toBe('Active');
    expect(statusTone('active')).toBe('tone-green');
    expect(statusTone('failed')).toBe('tone-red');
    expect(statusTone('provisioning')).toBe('tone-blue');
    expect(statusLabel('expired')).toBe('Expired');
    expect(statusTone('expired')).toBe('tone-red');
    expect(statusTone('closed')).toBe('tone-grey');
  });

  it('prints the provisioning command with the name quoted', () => {
    expect(provisionCommand(tenant())).toBe('npm run provision:tenant -- naga 051724000 "City of Naga"');
  });

  it('makes initials without the "of"', () => {
    expect(initials('City of Naga')).toBe('CN');
    expect(initials('Municipality A')).toBe('MA');
    expect(initials('Pilar')).toBe('P');
  });
});
