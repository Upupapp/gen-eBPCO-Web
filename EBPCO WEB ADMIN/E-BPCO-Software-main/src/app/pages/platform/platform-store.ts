import { Injectable, computed, inject, signal } from '@angular/core';

import { PlatformApi, PlatformResult, Tenant, TenantStatus } from '../../core/api/platform.api';
import { PlatformTokenStore } from '../../core/api/platform-token-store';
import { manilaDay } from '../../core/format/date';
import { statusLabel as mapLabel, statusTone as mapTone } from '../../core/status/status-map';

export type PlatformBusy = 'idle' | 'loading' | 'working';

/** The platform roles. Both are the provider's own people; only the owner may change anything. */
export const PLATFORM_OWNER = 'platform-owner';

/**
 * The provider's tenant registry, shared by the console's screens (list,
 * detail, reserve) so each does not fetch and hold its own copy.
 *
 * It only ever holds what the platform API returns. There is no endpoint for
 * one tenant, so the detail screen reads the same list; there is nothing here
 * a municipality's staff token could reach (see platform-token-store.ts).
 */
@Injectable({ providedIn: 'root' })
export class PlatformStore {
  private readonly api = inject(PlatformApi);
  private readonly tokens = inject(PlatformTokenStore);

  readonly signedIn = this.tokens.hasSession;
  readonly role = this.tokens.role;
  /** Support can look; only an owner may change anything. */
  readonly mayWrite = computed(() => this.tokens.role() === PLATFORM_OWNER);

  readonly busy = signal<PlatformBusy>('idle');
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly tenants = signal<Tenant[]>([]);
  /** The list has been fetched at least once this session, so an empty list means none. */
  readonly loaded = signal(false);

  readonly counts = computed(() => {
    const all = this.tenants();
    return {
      total: all.length,
      active: all.filter((t) => t.status === 'active').length,
      suspended: all.filter((t) => t.status === 'suspended').length,
      // "Needs attention": a build that failed, or one still waiting for the
      // provisioning script to be run. Both are states an operator has to
      // resolve by hand, so they are worth surfacing as one number.
      pending: all.filter((t) => t.status === 'provisioning' || t.status === 'failed').length,
    };
  });

  async signIn(email: string, password: string): Promise<boolean> {
    this.error.set(null);
    this.busy.set('working');
    const result = await this.api.signIn(email, password);
    this.busy.set('idle');
    if (result.kind === 'ok') {
      await this.load();
      return true;
    }
    this.error.set(explain(result));
    return false;
  }

  signOut(): void {
    this.api.signOut();
    this.tenants.set([]);
    this.loaded.set(false);
    this.notice.set(null);
    this.error.set(null);
  }

  /** Fetches the list the first time a screen needs it; `load` refreshes it. */
  async ensureLoaded(): Promise<void> {
    if (!this.loaded()) await this.load();
  }

  async load(): Promise<void> {
    this.busy.set('loading');
    const result = await this.api.tenants();
    this.busy.set('idle');
    if (result.kind === 'ok') {
      this.tenants.set(result.value);
      this.loaded.set(true);
      this.error.set(null);
      return;
    }
    this.error.set(explain(result));
  }

  find(slug: string): Tenant | null {
    return this.tenants().find((t) => t.slug === slug) ?? null;
  }

  /**
   * Reserves a municipality. This only writes the registry row: the tenant
   * answers nothing until an operator builds its schema with the command
   * `provisionCommand` prints, so nothing here says "created".
   */
  async reserve(input: {
    slug: string;
    psgcCode: string;
    displayName: string;
    plan: string;
  }): Promise<Tenant | null> {
    this.error.set(null);
    this.busy.set('working');
    const result = await this.api.reserve(input);
    this.busy.set('idle');
    if (result.kind !== 'ok') {
      this.error.set(explain(result));
      return null;
    }
    await this.load();
    return result.value;
  }

  async setStatus(tenant: Tenant, status: 'active' | 'suspended', reason: string): Promise<boolean> {
    this.error.set(null);
    this.busy.set('working');
    const result = await this.api.setStatus(tenant.slug, status, reason);
    this.busy.set('idle');
    if (result.kind !== 'ok') {
      this.error.set(explain(result));
      return false;
    }
    this.notice.set(`${tenant.displayName} is now ${mapLabel('tenant', status).toLowerCase()}.`);
    await this.load();
    return true;
  }

  async setTerm(tenant: Tenant, termEnd: string | null): Promise<boolean> {
    this.error.set(null);
    this.busy.set('working');
    const result = await this.api.setTerm(tenant.slug, tenant.plan, tenant.termStart, termEnd);
    this.busy.set('idle');
    if (result.kind !== 'ok') {
      this.error.set(explain(result));
      return false;
    }
    this.notice.set(`${tenant.displayName}'s term was updated.`);
    await this.load();
    return true;
  }
}

/**
 * "Unavailable" is not "refused". An operator told the server said no will go
 * looking for a rule; one told the request never arrived will check the
 * network. Saying the wrong one costs them the afternoon.
 */
export function explain(result: Exclude<PlatformResult<unknown>, { kind: 'ok' }>): string {
  return result.kind === 'refused'
    ? result.message
    : 'The platform API could not be reached. Nothing was changed.';
}

/**
 * Calendar days from today in Manila to the term's last day (standards round:
 * the Manila day, never the browser's), or null when there is no term or it
 * has passed.
 */
export function daysLeft(tenant: Tenant, now = Date.now()): number | null {
  if (tenant.termEnd === null) return null;
  const end = Date.parse(`${tenant.termEnd}T00:00:00Z`);
  if (Number.isNaN(end)) return null;
  const today = Date.parse(`${manilaDay(new Date(now))}T00:00:00Z`);
  const days = Math.round((end - today) / 86_400_000);
  return days < 0 ? null : days;
}

/** The status pill's words, from the status map's tenant family ("Expired"). */
export function statusLabel(status: TenantStatus): string {
  return mapLabel('tenant', status);
}

/** The status pill's chip class (`tone-green` ... `tone-red`), from the same map. */
export function statusTone(status: TenantStatus): string {
  return mapTone('tenant', status);
}

/** The command an operator runs to build a reserved tenant's schema. */
export function provisionCommand(tenant: Pick<Tenant, 'slug' | 'psgcCode' | 'displayName'>): string {
  return `npm run provision:tenant -- ${tenant.slug} ${tenant.psgcCode} "${tenant.displayName}"`;
}

/** Up to two initials for a municipality's avatar ("City of Naga" → "CN"). */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(of|the|de|del)$/i.test(w));
  return (words[0]?.[0] ?? '?').toUpperCase() + (words[1]?.[0] ?? '').toUpperCase();
}
