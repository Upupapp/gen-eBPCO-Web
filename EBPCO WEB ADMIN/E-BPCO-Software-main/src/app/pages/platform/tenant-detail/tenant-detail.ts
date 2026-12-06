import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { ConfirmDialog } from '../../../shared/confirm-dialog/confirm-dialog';
import { Icon } from '../../../shared/icon/icon';
import { formatDate } from '../../../core/format/date';
import { plural } from '../../../core/format/plural';
import { PlatformStore, daysLeft, initials, provisionCommand, statusLabel, statusTone } from '../platform-store';

/**
 * One tenant: who it is, its status and term, and the three things the API
 * lets the owner do to it — suspend, reinstate, set the term. Read from the
 * same list as the Tenants screen; the API has no single-tenant endpoint.
 */
@Component({
  selector: 'app-platform-tenant-detail',
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog],
  templateUrl: './tenant-detail.html',
  styleUrl: './tenant-detail.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformTenantDetail {
  protected readonly store = inject(PlatformStore);

  /** From the route, `/platform/tenants/:slug`. */
  readonly slug = input.required<string>();

  protected readonly tenant = computed(() =>
    this.store.tenants().find((t) => t.slug === this.slug()) ?? null,
  );
  protected readonly days = computed(() => {
    const t = this.tenant();
    return t ? daysLeft(t) : null;
  });
  protected readonly command = computed(() => {
    const t = this.tenant();
    return t ? provisionCommand(t) : '';
  });

  protected readonly statusTone = statusTone;
  protected readonly statusLabel = statusLabel;
  protected readonly initials = initials;
  /** "Jan 31, 2027" and "10 days": the house formats (core/format). */
  protected readonly formatDate = formatDate;
  protected readonly plural = plural;

  /** Which dialog is open. */
  protected readonly dialog = signal<'suspend' | 'reinstate' | 'term' | null>(null);
  protected readonly termEnd = signal('');
  protected readonly noEnd = signal(false);
  protected readonly termError = signal<string | null>(null);
  protected readonly copied = signal(false);

  constructor() {
    void this.store.ensureLoaded();
  }

  protected openTerm(): void {
    const t = this.tenant();
    this.termEnd.set(t?.termEnd ?? '');
    this.noEnd.set(t !== null && t.termEnd === null);
    this.termError.set(null);
    this.dialog.set('term');
  }

  protected async saveTerm(): Promise<void> {
    const t = this.tenant();
    if (!t) return;
    const end = this.noEnd() ? null : this.termEnd().trim();
    if (end !== null && !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      this.termError.set('Pick a date, or choose "No end date".');
      return;
    }
    if (end !== null && t.termStart !== null && end < t.termStart) {
      this.termError.set(`The term cannot end before it starts (${t.termStart}).`);
      return;
    }
    this.dialog.set(null);
    await this.store.setTerm(t, end);
  }

  protected async changeStatus(to: 'active' | 'suspended', reason: string): Promise<void> {
    const t = this.tenant();
    this.dialog.set(null);
    if (t) await this.store.setStatus(t, to, reason.trim());
  }

  protected async copyCommand(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.command());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Clipboard refused (insecure context, permissions): the command is on screen to select.
    }
  }
}
