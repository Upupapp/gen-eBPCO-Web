import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { Icon } from '../icon/icon';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { ToastService } from '../toast/toast.service';
import { HolderCandidate, HolderDetail, StaffRecordsApi } from '../../core/api/staff-records.api';
import { formatYmd, reasonsLine, strengthLabel, verificationLabel } from './records-format';

/**
 * "Link to an account": the person a register names (a record holder, with no
 * sign-in), the citizens who may be them -- strongest match first, with why --
 * and the records to move. An officer decides every link; the server never
 * makes one on its own (ebpco-api migration 069).
 */
@Component({
  selector: 'app-holder-link-panel',
  imports: [FormsModule, Icon, ConfirmDialog],
  templateUrl: './holder-link-panel.html',
  styleUrl: './holder-link-panel.scss',
})
export class HolderLinkPanel {
  private readonly api = inject(StaffRecordsApi);
  private readonly toast = inject(ToastService);

  readonly holderId = input.required<string>();
  /** Linking and unlinking are the keepers'; anyone else reads. */
  readonly canKeep = input(false);
  readonly closed = output<void>();
  readonly changed = output<void>();

  protected readonly formatYmd = formatYmd;
  protected readonly strengthLabel = strengthLabel;
  protected readonly reasonsLine = reasonsLine;
  protected readonly verificationLabel = verificationLabel;

  protected readonly detail = signal<HolderDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly chosen = signal<string | null>(null);
  protected readonly permitIds = signal<ReadonlySet<string>>(new Set());
  protected readonly businessIds = signal<ReadonlySet<string>>(new Set());
  protected readonly working = signal(false);
  protected readonly confirmingLink = signal(false);
  protected readonly confirmingUnlink = signal(false);

  constructor() {
    effect(() => {
      const id = this.holderId();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    const result = await this.api.holder(id);
    this.loading.set(false);
    if (result.kind !== 'ok') {
      this.detail.set(null);
      this.error.set(result.kind === 'not-found'
        ? 'This person is no longer on file (the import may have been undone).'
        : result.kind === 'failed' ? result.message : 'This server cannot match records yet.');
      return;
    }
    this.detail.set(result.value);
    this.permitIds.set(new Set(result.value.records.permits.map((p) => p.id)));
    this.businessIds.set(new Set(result.value.records.businesses.map((b) => b.id)));
    const first = result.value.candidates[0];
    this.chosen.set(result.value.candidates.length === 1 && first?.strength === 'strong' ? first.applicantId : null);
  }

  protected toggle(set: 'permits' | 'businesses', id: string): void {
    const target = set === 'permits' ? this.permitIds : this.businessIds;
    target.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected readonly hasCandidates = computed(() => (this.detail()?.candidates.length ?? 0) > 0);
  protected readonly selectedCount = computed(() => this.permitIds().size + this.businessIds().size);
  protected readonly toLink = computed(() => {
    const d = this.detail();
    return d === null ? 0 : d.records.permits.length + d.records.businesses.length;
  });
  protected readonly candidate = computed<HolderCandidate | null>(() =>
    this.detail()?.candidates.find((c) => c.applicantId === this.chosen()) ?? null);

  protected readonly linkMessage = computed(() => {
    const c = this.candidate();
    const n = this.selectedCount();
    return c === null ? '' : `${n} record${n === 1 ? '' : 's'} will move to ${c.name}'s account. `
      + 'They will see them under "Issued before eBPCO" and are told by a notification.';
  });

  protected async link(): Promise<void> {
    this.confirmingLink.set(false);
    const d = this.detail();
    const c = this.candidate();
    if (d === null || c === null || this.working()) return;
    const all = this.permitIds().size === d.records.permits.length && this.businessIds().size === d.records.businesses.length;
    this.working.set(true);
    const result = await this.api.link(this.holderId(), all
      ? { applicantId: c.applicantId }
      : { applicantId: c.applicantId, applicationIds: [...this.permitIds()], businessIds: [...this.businessIds()] });
    this.working.set(false);
    if (result.kind === 'done') {
      this.toast.success(`Linked to ${c.name}: ${result.value.permits} permit${result.value.permits === 1 ? '' : 's'}`
        + `${result.value.businesses ? `, ${result.value.businesses} business${result.value.businesses === 1 ? '' : 'es'}` : ''}.`);
      this.changed.emit();
      await this.load(this.holderId());
    } else {
      this.toast.error(result.message);
    }
  }

  protected async unlink(reason: string): Promise<void> {
    this.confirmingUnlink.set(false);
    if (this.working()) return;
    this.working.set(true);
    const result = await this.api.unlink(this.holderId(), { reason });
    this.working.set(false);
    if (result.kind === 'done') {
      this.toast.success('The records are back with the register, linked to no account.');
      this.changed.emit();
      await this.load(this.holderId());
    } else {
      this.toast.error(result.message);
    }
  }

  protected close(): void {
    // Escape while a question is open answers the question, not the panel.
    if (this.working() || this.confirmingLink() || this.confirmingUnlink()) return;
    this.closed.emit();
  }
}
