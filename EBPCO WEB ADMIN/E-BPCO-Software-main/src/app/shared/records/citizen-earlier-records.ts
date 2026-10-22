import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Icon } from '../icon/icon';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { ToastService } from '../toast/toast.service';
import { ImportedBadge } from './imported-badge';
import { formatWhen, formatYmd, reasonsLine, strengthLabel } from './records-format';
import {
  CitizenRecords, EarlierBusiness, EarlierPermit, StaffRecordsApi, Suggestion,
} from '../../core/api/staff-records.api';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { StaffBusinessesApi } from '../../core/api/staff-businesses.api';

type UnlinkTarget =
  | { readonly kind: 'permit'; readonly record: EarlierPermit }
  | { readonly kind: 'business'; readonly record: EarlierBusiness };

/**
 * A citizen's "Records before eBPCO" (ebpco-api migration 069), on their
 * Citizens page: the permits and businesses from the Municipality's registers
 * already linked to them, the register entries that may be theirs (strongest
 * first, with why), and the earlier permits they have claimed.
 */
@Component({
  selector: 'app-citizen-earlier-records',
  imports: [RouterLink, Icon, ConfirmDialog, ImportedBadge],
  templateUrl: './citizen-earlier-records.html',
  styleUrl: './citizen-earlier-records.scss',
})
export class CitizenEarlierRecords {
  private readonly api = inject(StaffRecordsApi);
  private readonly applications = inject(StaffApplicationsApi);
  private readonly businesses = inject(StaffBusinessesApi);
  private readonly toast = inject(ToastService);

  readonly records = input.required<CitizenRecords>();
  readonly citizenName = input('this citizen');
  /** Linking, unlinking and "Not the same person": the keepers'. */
  readonly canKeep = input(false);
  readonly changed = output<void>();

  protected readonly formatYmd = formatYmd;
  protected readonly formatWhen = formatWhen;
  protected readonly strengthLabel = strengthLabel;
  protected readonly reasonsLine = reasonsLine;

  /** Per suggestion (by holder id), the records still ticked. All of them to begin with. */
  protected readonly picked = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  protected readonly working = signal(false);
  protected readonly linkTarget = signal<Suggestion | null>(null);
  protected readonly dismissTarget = signal<Suggestion | null>(null);
  protected readonly unlinkTarget = signal<(UnlinkTarget & { readonly holderId: string }) | null>(null);

  constructor() {
    effect(() => {
      const records = this.records();
      untracked(() => this.picked.set(new Map(records.suggestions.map((s) => [
        s.holder.id, new Set([...s.permits.map((p) => p.id), ...s.businesses.map((b) => b.id)]),
      ]))));
    });
  }

  protected readonly linkedCount = computed(() =>
    this.records().linked.permits.length + this.records().linked.businesses.length);

  protected isPicked(holderId: string, id: string): boolean {
    return this.picked().get(holderId)?.has(id) ?? false;
  }

  protected pickedCount(holderId: string): number {
    return this.picked().get(holderId)?.size ?? 0;
  }

  protected toggle(holderId: string, id: string): void {
    this.picked.update((current) => {
      const next = new Map(current);
      const set = new Set(next.get(holderId) ?? []);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      next.set(holderId, set);
      return next;
    });
  }

  protected linkMessage(s: Suggestion): string {
    const n = this.pickedCount(s.holder.id);
    return `${n} record${n === 1 ? '' : 's'} of ${s.holder.name} (as the register writes them) will move to `
      + `${this.citizenName()}'s account. They will see them under "Issued before eBPCO" and are told by a notification.`;
  }

  protected async link(): Promise<void> {
    const s = this.linkTarget();
    this.linkTarget.set(null);
    if (s === null || this.working()) return;
    const ticked = this.picked().get(s.holder.id) ?? new Set<string>();
    const all = ticked.size === s.permits.length + s.businesses.length;
    this.working.set(true);
    const result = await this.api.link(s.holder.id, all
      ? { applicantId: this.records().applicantId }
      : {
        applicantId: this.records().applicantId,
        applicationIds: s.permits.filter((p) => ticked.has(p.id)).map((p) => p.id),
        businessIds: s.businesses.filter((b) => ticked.has(b.id)).map((b) => b.id),
      });
    this.working.set(false);
    if (result.kind === 'done') {
      this.toast.success(`Linked: ${result.value.permits} permit${result.value.permits === 1 ? '' : 's'}`
        + `${result.value.businesses ? `, ${result.value.businesses} business${result.value.businesses === 1 ? '' : 'es'}` : ''}.`);
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
  }

  protected async dismiss(): Promise<void> {
    const s = this.dismissTarget();
    this.dismissTarget.set(null);
    if (s === null || this.working()) return;
    this.working.set(true);
    const result = await this.api.dismiss(s.holder.id, this.records().applicantId);
    this.working.set(false);
    if (result.kind === 'done') {
      this.toast.success(`${s.holder.name} will not be suggested for ${this.citizenName()} again.`);
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
  }

  /**
   * Unlinking needs the person the register names (the record holder); the
   * linked lists do not carry them, so the record is read first.
   */
  protected async askUnlink(target: UnlinkTarget): Promise<void> {
    if (this.working()) return;
    this.working.set(true);
    let holderId: string | null = null;
    if (target.kind === 'permit') {
      const result = await this.applications.detail(target.record.id);
      holderId = result.kind === 'ok' ? result.detail.summary?.imported?.holderId ?? null : null;
    } else {
      const result = await this.businesses.detail(target.record.id);
      holderId = result.kind === 'ok' ? result.detail.imported?.holderId ?? null : null;
    }
    this.working.set(false);
    if (holderId === null) {
      this.toast.error('This record could not be read just now. Try again.');
      return;
    }
    this.unlinkTarget.set({ ...target, holderId });
  }

  protected async unlink(reason: string): Promise<void> {
    const target = this.unlinkTarget();
    this.unlinkTarget.set(null);
    if (target === null || this.working()) return;
    this.working.set(true);
    const result = await this.api.unlink(target.holderId, target.kind === 'permit'
      ? { reason, applicationIds: [target.record.id], businessIds: [] }
      : { reason, applicationIds: [], businessIds: [target.record.id] });
    this.working.set(false);
    if (result.kind === 'done') {
      this.toast.success('Unlinked. The record is back with the register, linked to no account.');
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
  }

  protected unlinkTitle(target: UnlinkTarget): string {
    return target.kind === 'permit'
      ? `Unlink ${target.record.permitType} ${target.record.permitNumber}?`
      : `Unlink ${target.record.name}?`;
  }

  protected claimStatus(status: string): string {
    return status === 'pending' ? 'Waiting' : status === 'confirmed' ? 'Confirmed' : 'Declined';
  }
}
