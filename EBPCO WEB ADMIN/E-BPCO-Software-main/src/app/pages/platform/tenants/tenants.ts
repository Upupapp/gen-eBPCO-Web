import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { Tenant, TenantStatus } from '../../../core/api/platform.api';
import { ConfirmDialog } from '../../../shared/confirm-dialog/confirm-dialog';
import { Icon } from '../../../shared/icon/icon';
import { KpiCard } from '../../../shared/kpi-card/kpi-card';
import { PlatformStore, daysLeft, initials, statusTone } from '../platform-store';

type StatusFilter = 'all' | TenantStatus;

/**
 * Tenants: every municipality renting the system, with what can be done to one
 * from here — open it, suspend or reinstate it — and "New tenant" to reserve
 * another. Only the system owner reaches this screen (see PlatformConsole).
 */
@Component({
  selector: 'app-platform-tenants',
  imports: [FormsModule, RouterLink, Icon, KpiCard, ConfirmDialog],
  templateUrl: './tenants.html',
  styleUrl: './tenants.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformTenants {
  protected readonly store = inject(PlatformStore);
  private readonly router = inject(Router);

  protected readonly search = signal('');
  protected readonly status = signal<StatusFilter>('all');
  /** The tenant a suspend/reinstate dialog is open for. */
  protected readonly changing = signal<{ tenant: Tenant; to: 'active' | 'suspended' } | null>(null);

  protected readonly statuses: { value: StatusFilter; label: string }[] = [
    { value: 'all', label: 'All statuses' },
    { value: 'active', label: 'Active' },
    { value: 'provisioning', label: 'Provisioning' },
    { value: 'suspended', label: 'Suspended' },
    { value: 'expired', label: 'Expired' },
    { value: 'failed', label: 'Failed' },
    { value: 'closed', label: 'Closed' },
  ];

  protected readonly rows = computed(() => {
    const q = this.search().trim().toLowerCase();
    const status = this.status();
    return this.store
      .tenants()
      .filter((t) => status === 'all' || t.status === status)
      .filter(
        (t) =>
          q === '' ||
          t.displayName.toLowerCase().includes(q) ||
          t.slug.toLowerCase().includes(q) ||
          t.psgcCode.includes(q),
      );
  });

  protected readonly daysLeft = daysLeft;
  protected readonly statusTone = statusTone;
  protected readonly initials = initials;

  constructor() {
    void this.store.ensureLoaded();
  }

  protected open(tenant: Tenant): void {
    void this.router.navigate(['/platform/tenants', tenant.slug]);
  }

  protected async confirmChange(reason: string): Promise<void> {
    const change = this.changing();
    if (!change) return;
    this.changing.set(null);
    await this.store.setStatus(change.tenant, change.to, reason.trim());
  }
}
