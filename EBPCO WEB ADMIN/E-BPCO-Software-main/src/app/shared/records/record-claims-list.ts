import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { Icon } from '../icon/icon';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { ToastService } from '../toast/toast.service';
import { formatWhen, formatYmd, reasonsLine, strengthLabel, verificationLabel } from './records-format';
import { StaffClaimView, StaffRecordsApi } from '../../core/api/staff-records.api';
import { onTick } from '../../core/session/live-refresh';
import { barangayLabel } from '../../core/format/address';
import { statusLabel, statusTone } from '../../core/status/status-map';

type Status = 'pending' | 'confirmed' | 'rejected' | 'all';

/**
 * Citizens' claims to a permit from before eBPCO (ebpco-api migration 069),
 * for an officer to decide: what the citizen typed, the imported permit with
 * that number (if any), whether the date issued and the OR number agree,
 * and how well the citizen matches the person the register names. Confirming
 * links that one permit to the citizen; declining tells them why.
 */
@Component({
  selector: 'app-record-claims-list',
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog],
  templateUrl: './record-claims-list.html',
  styleUrl: './record-claims-list.scss',
})
export class RecordClaimsList {
  private readonly api = inject(StaffRecordsApi);
  private readonly toast = inject(ToastService);

  /** Confirm and Decline: the keepers'. Anyone who reaches Citizens may read. */
  readonly canKeep = input(false);
  /** A claim was decided: the page's waiting count is read again. */
  readonly changed = output<void>();

  protected readonly formatYmd = formatYmd;
  protected readonly formatWhen = formatWhen;
  protected readonly strengthLabel = strengthLabel;
  protected readonly reasonsLine = reasonsLine;
  protected readonly verificationLabel = verificationLabel;
  protected readonly noMatchLine = 'The citizen’s name, birth date or barangay does not fit the person the register names.';

  protected readonly status = signal<Status>('pending');
  protected readonly claims = signal<readonly StaffClaimView[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly working = signal<string | null>(null);
  protected readonly confirmTarget = signal<StaffClaimView | null>(null);
  protected readonly declineTarget = signal<StaffClaimView | null>(null);

  constructor() {
    effect(() => {
      const status = this.status();
      untracked(() => void this.load(status));
    });
  }

  /**
   * Live updates (LiveRefresh): a claim a citizen sends, or another officer
   * decides, shows without a reload. Quiet: the list on screen stays until the
   * new one arrives (and stays if the fetch fails); not while a load or a
   * decision is under way.
   */
  private readonly followPulse = onTick(() => this.refreshQuietly(), ['records']);

  private async refreshQuietly(): Promise<void> {
    if (this.loading() || this.working() !== null) return;
    const status = this.status();
    const result = await this.api.claims(status);
    if (status !== this.status() || this.loading() || this.working() !== null) return;
    if (result.kind === 'ok') this.claims.set(result.value);
  }

  protected async load(status: Status = this.status()): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    const result = await this.api.claims(status);
    if (status !== this.status()) return;
    this.loading.set(false);
    if (result.kind === 'ok') {
      this.claims.set(result.value);
    } else {
      this.claims.set([]);
      this.error.set(result.kind === 'failed' ? `The claims could not be loaded: ${result.message}` : 'This server keeps no claims yet.');
    }
  }

  // A claim's status reads from the one status map (recordClaim family): the
  // same words and colour on the citizen's side and the citizen detail.
  protected statusLabel(status: string): string {
    return statusLabel('recordClaim', status);
  }

  protected statusTone(status: string): string {
    return statusTone('recordClaim', status);
  }

  protected readonly barangayLabel = barangayLabel;

  protected agreeLabel(value: boolean | null): string {
    return value === null ? 'not given' : value ? 'agrees' : 'differs';
  }

  /** Why Confirm is not offered, or null when it is. */
  protected confirmBlocked(c: StaffClaimView): string | null {
    if (c.record === null) return 'No imported permit has this number.';
    if (c.record.linkedToSomeoneElse) return 'That permit is linked to another citizen. Unlink it there first if that link was wrong.';
    return null;
  }

  protected confirmMessage(c: StaffClaimView): string {
    return `${c.record?.permitType ?? 'The permit'} ${c.record?.permitNumber ?? c.permitNumber} moves to ${c.citizen.name}'s account, `
      + 'and they are told. Add a note if it helps whoever reads this later.';
  }

  protected async confirm(note: string): Promise<void> {
    const c = this.confirmTarget();
    this.confirmTarget.set(null);
    if (c === null) return;
    this.working.set(c.id);
    const result = await this.api.confirmClaim(c.id, note.trim() || null);
    this.working.set(null);
    if (result.kind === 'done') {
      this.toast.success(`Confirmed: ${c.permitNumber} is on ${c.citizen.name}'s account.`);
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
    await this.load();
  }

  protected async decline(note: string): Promise<void> {
    const c = this.declineTarget();
    this.declineTarget.set(null);
    if (c === null) return;
    this.working.set(c.id);
    const result = await this.api.declineClaim(c.id, note.trim());
    this.working.set(null);
    if (result.kind === 'done') {
      this.toast.success(`Declined. ${c.citizen.name} is told why.`);
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
    await this.load();
  }
}
