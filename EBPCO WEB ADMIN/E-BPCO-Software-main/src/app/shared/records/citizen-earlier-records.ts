import { ListDatePipe } from '../utils/list-date.pipe';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Icon } from '../icon/icon';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { ToastService } from '../toast/toast.service';
import { ImportedBadge } from './imported-badge';
import { formatWhen, formatYmd, reasonsLine, strengthLabel } from './records-format';
import { barangayLabel } from '../../core/format/address';
import { formatMobile } from '../../core/format/phone';
import { plural } from '../../core/format/plural';
import { statusLabel, statusTone } from '../../core/status/status-map';
import {
  CitizenRecords, EarlierBusiness, EarlierPermit, StaffRecordsApi, Suggestion,
} from '../../core/api/staff-records.api';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';
import { StaffBusinessesApi } from '../../core/api/staff-businesses.api';

/**
 * The linked records that came with one person of the register (one record
 * holder) -- unlinked together, in one request. `holderId` is null only from
 * a server older than backend 174cf81, where each record stands alone.
 */
export interface LinkedGroup {
  readonly key: string;
  readonly holderId: string | null;
  readonly permits: readonly EarlierPermit[];
  readonly businesses: readonly EarlierBusiness[];
}

/** Groups the linked records by the register person they came with, in the order they are listed. */
export function groupByHolder(
  permits: readonly EarlierPermit[], businesses: readonly EarlierBusiness[],
): LinkedGroup[] {
  const groups = new Map<string, { holderId: string | null; permits: EarlierPermit[]; businesses: EarlierBusiness[] }>();
  const groupFor = (key: string, holderId: string | null) => {
    let group = groups.get(key);
    if (group === undefined) {
      group = { holderId, permits: [], businesses: [] };
      groups.set(key, group);
    }
    return group;
  };
  for (const p of permits) groupFor(p.holderId ? `holder:${p.holderId}` : `permit:${p.id}`, p.holderId ?? null).permits.push(p);
  for (const b of businesses) groupFor(b.holderId ? `holder:${b.holderId}` : `business:${b.id}`, b.holderId ?? null).businesses.push(b);
  return [...groups.entries()].map(([key, g]) => ({ key, ...g }));
}

interface UnlinkTarget {
  readonly holderId: string;
  readonly applicationIds: readonly string[];
  readonly businessIds: readonly string[];
}

/**
 * A citizen's "Records before eBPCO" (ebpco-api migration 069), on their
 * Citizens page: the permits and businesses from the Municipality's registers
 * already linked to them, the register entries that may be theirs (strongest
 * first, with why), and the earlier permits they have claimed.
 */
@Component({
  selector: 'app-citizen-earlier-records',
  imports: [ListDatePipe, RouterLink, Icon, ConfirmDialog, ImportedBadge],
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
  protected readonly unlinkTarget = signal<UnlinkTarget | null>(null);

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

  /** The linked records, by the register person they came with: each group is unlinked as one. */
  protected readonly linkedGroups = computed(() =>
    groupByHolder(this.records().linked.permits, this.records().linked.businesses));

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
    return `${plural(n, 'record')} of ${s.holder.name} (as the register writes them) will move to `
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
      this.toast.success(`Linked: ${plural(result.value.permits, 'permit')}`
        + `${result.value.businesses ? `, ${plural(result.value.businesses, 'business', 'businesses')}` : ''}.`);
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
   * Unlinks one register person's records from this citizen, all in one
   * request -- named by id, so a record of theirs linked to anyone else stays
   * as it is. The person comes with each record (backend 174cf81); from an
   * older server the lone record is read first to learn it.
   */
  protected async askUnlink(group: LinkedGroup): Promise<void> {
    if (this.working()) return;
    let holderId = group.holderId;
    if (holderId === null) {
      this.working.set(true);
      const permit = group.permits[0];
      const business = group.businesses[0];
      if (permit !== undefined) {
        const result = await this.applications.detail(permit.id);
        holderId = result.kind === 'ok' ? result.detail.summary?.imported?.holderId ?? null : null;
      } else if (business !== undefined) {
        const result = await this.businesses.detail(business.id);
        holderId = result.kind === 'ok' ? result.detail.imported?.holderId ?? null : null;
      }
      this.working.set(false);
      if (holderId === null) {
        this.toast.error('This record could not be read just now. Try again.');
        return;
      }
    }
    this.unlinkTarget.set({
      holderId,
      applicationIds: group.permits.map((p) => p.id),
      businessIds: group.businesses.map((b) => b.id),
    });
  }

  protected async unlink(reason: string): Promise<void> {
    const target = this.unlinkTarget();
    this.unlinkTarget.set(null);
    if (target === null || this.working()) return;
    this.working.set(true);
    const result = await this.api.unlink(target.holderId, {
      reason, applicationIds: target.applicationIds, businessIds: target.businessIds,
    });
    this.working.set(false);
    if (result.kind === 'done') {
      const n = result.value.permits + result.value.businesses;
      this.toast.success(`Unlinked ${plural(n, 'record')}. They are back with the register, linked to no account.`);
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
  }

  protected unlinkTitle(target: UnlinkTarget): string {
    const n = target.applicationIds.length + target.businessIds.length;
    return n === 1 ? 'Unlink This Record?' : `Unlink These ${n} Records?`;
  }

  protected groupSize(group: LinkedGroup): number {
    return group.permits.length + group.businesses.length;
  }

  // A claim's status chip reads from the one status map (recordClaim family),
  // the same words and colour as the claims list and the citizen's side.
  protected readonly statusLabel = statusLabel;
  protected readonly statusTone = statusTone;
  protected readonly barangayLabel = barangayLabel;
  protected readonly formatMobile = formatMobile;
}
