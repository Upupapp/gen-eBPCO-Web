import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { PlatformApi, Tenant } from '../../../core/api/platform.api';
import { PlatformTokenStore } from '../../../core/api/platform-token-store';

type Busy = 'idle' | 'loading' | 'working';

/**
 * The provider's own console: who is renting the system, and on what terms.
 *
 * ── Why sign-in lives in this component ─────────────────────────────────
 *
 * Not a separate route with a guard, as the admin portal does, because there is
 * nothing else here to navigate between. One screen that shows a sign-in panel
 * when there is no session and the tenant list when there is, is less machinery
 * for the same behaviour — and a guard redirecting between two routes of a
 * two-screen console is indirection that only costs.
 *
 * ── What this console deliberately cannot do ────────────────────────────
 *
 * It cannot open a municipality's records. There is no endpoint behind it that
 * would allow that: under RA 10173 each LGU is the personal information
 * controller for its citizens' data and the provider is only a processor.
 * Support access, when an LGU wants it, is granted by that LGU from its own
 * Settings page, time-boxed, and recorded in its own audit chain.
 *
 * Creating a tenant here only RESERVES it — the row lands as `provisioning`,
 * which the API refuses to serve. Building the schema runs 79 migrations and
 * takes longer than a sensible request timeout, so it is a script an operator
 * runs, not something a browser waits on.
 */
@Component({
  selector: 'app-platform-console',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-console.html',
  styleUrl: './platform-console.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformConsole {
  private readonly api = inject(PlatformApi);
  private readonly tokens = inject(PlatformTokenStore);

  readonly signedIn = this.tokens.hasSession;
  readonly role = this.tokens.role;
  /** Support can look; only an owner may change anything. */
  readonly mayWrite = computed(() => this.tokens.role() === 'platform-owner');

  readonly busy = signal<Busy>('idle');
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly tenants = signal<Tenant[]>([]);

  readonly email = signal('');
  readonly password = signal('');

  readonly showReserve = signal(false);
  readonly newSlug = signal('');
  readonly newPsgc = signal('');
  readonly newName = signal('');
  readonly newPlan = signal('standard');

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

  constructor() {
    if (this.signedIn()) void this.load();
  }

  async signIn(): Promise<void> {
    this.error.set(null);
    this.busy.set('working');
    const result = await this.api.signIn(this.email(), this.password());
    this.busy.set('idle');

    if (result.kind === 'ok') {
      this.password.set('');
      await this.load();
      return;
    }
    this.error.set(this.explain(result));
  }

  signOut(): void {
    this.api.signOut();
    this.tenants.set([]);
    this.notice.set(null);
    this.error.set(null);
  }

  async load(): Promise<void> {
    this.busy.set('loading');
    const result = await this.api.tenants();
    this.busy.set('idle');

    if (result.kind === 'ok') {
      this.tenants.set(result.value);
      this.error.set(null);
      return;
    }
    this.error.set(this.explain(result));
  }

  async reserve(): Promise<void> {
    this.error.set(null);
    this.busy.set('working');
    const slug = this.newSlug().trim().toLowerCase();
    const result = await this.api.reserve({
      slug,
      psgcCode: this.newPsgc().trim(),
      displayName: this.newName().trim(),
      plan: this.newPlan().trim() || 'standard',
    });
    this.busy.set('idle');

    if (result.kind !== 'ok') {
      this.error.set(this.explain(result));
      return;
    }

    // Said plainly, because the job is not finished and the operator is the one
    // who has to finish it. A console that said "created" here would be lying:
    // the tenant answers nothing until its schema exists.
    this.notice.set(
      `${result.value.displayName} is reserved. It will not serve traffic until its schema ` +
      `is built — run:  npm run provision:tenant -- ${slug} ${result.value.psgcCode} ` +
      `"${result.value.displayName}"`,
    );
    this.showReserve.set(false);
    this.newSlug.set('');
    this.newPsgc.set('');
    this.newName.set('');
    await this.load();
  }

  async setStatus(tenant: Tenant, status: 'active' | 'suspended'): Promise<void> {
    const verb = status === 'suspended' ? 'Suspend' : 'Reinstate';
    const reason = globalThis.prompt(`${verb} ${tenant.displayName}. Reason for the record:`);
    // A cancelled prompt is a decision not to act, not an empty reason.
    if (reason === null || reason.trim() === '') return;

    this.error.set(null);
    this.busy.set('working');
    const result = await this.api.setStatus(tenant.slug, status, reason.trim());
    this.busy.set('idle');

    if (result.kind !== 'ok') {
      this.error.set(this.explain(result));
      return;
    }
    this.notice.set(`${tenant.displayName} is now ${status}.`);
    await this.load();
  }

  async setTerm(tenant: Tenant): Promise<void> {
    const end = globalThis.prompt(
      `Term end for ${tenant.displayName} (YYYY-MM-DD, or blank to clear):`,
      tenant.termEnd ?? '',
    );
    if (end === null) return;
    const termEnd = end.trim() === '' ? null : end.trim();
    if (termEnd !== null && !/^\d{4}-\d{2}-\d{2}$/.test(termEnd)) {
      this.error.set('A term end must look like 2026-12-31, or be left blank.');
      return;
    }

    this.error.set(null);
    this.busy.set('working');
    const result = await this.api.setTerm(tenant.slug, tenant.plan, tenant.termStart, termEnd);
    this.busy.set('idle');

    if (result.kind !== 'ok') {
      this.error.set(this.explain(result));
      return;
    }
    this.notice.set(`${tenant.displayName}'s term was updated.`);
    await this.load();
  }

  /** Days until the term ends, or null when there is no term or it has passed. */
  daysLeft(tenant: Tenant): number | null {
    if (tenant.termEnd === null) return null;
    const end = Date.parse(`${tenant.termEnd}T00:00:00Z`);
    if (Number.isNaN(end)) return null;
    const days = Math.ceil((end - Date.now()) / 86_400_000);
    return days < 0 ? null : days;
  }

  statusTone(status: Tenant['status']): string {
    if (status === 'active') return 'ok';
    if (status === 'suspended' || status === 'failed') return 'bad';
    if (status === 'provisioning') return 'idle';
    return 'warn';
  }

  private explain(result: { kind: 'refused'; message: string } | { kind: 'unavailable' }): string {
    // "Unavailable" is not "refused". An operator told the server said no will
    // go looking for a rule; one told the request never arrived will check the
    // network. Saying the wrong one costs them the afternoon.
    return result.kind === 'refused'
      ? result.message
      : 'The platform API could not be reached. Nothing was changed.';
  }
}
