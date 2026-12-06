import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { Icon } from '../icon/icon';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { ToastService } from '../toast/toast.service';
import { HolderCandidate, HolderDetail, LinkTarget, StaffRecordsApi } from '../../core/api/staff-records.api';
import { CitizenRow, StaffCitizensApi } from '../../core/api/staff-citizens.api';
import { visibleEmail } from '../../core/domain/record-import';
import { formatYmd, reasonsLine, strengthLabel, verificationLabel } from './records-format';
import { barangayLabel } from '../../core/format/address';
import { personName } from '../../core/format/person-name';
import { formatMobile } from '../../core/format/phone';
import { plural } from '../../core/format/plural';
import { statusLabel } from '../../core/status/status-map';

/** The citizen the records are to go to: a suggested match, or one the officer found in the Citizens list. */
export type LinkChoice =
  | { readonly kind: 'candidate'; readonly applicantId: string; readonly name: string; readonly barangay: string | null }
  | { readonly kind: 'found'; readonly accountId: string; readonly name: string; readonly barangay: string | null };

/** How many citizens one search lists. */
const SEARCH_PAGE = 8;

/**
 * "Link to an account": the person a register names (a record holder, with no
 * sign-in), the citizens who may be them -- strongest match first, with why --
 * and the records to move. When the right citizen is not suggested, the
 * officer searches the Citizens list for them (backend 174cf81 links by
 * account id). An officer decides every link; the server never makes one on
 * its own (ebpco-api migration 069).
 */
@Component({
  selector: 'app-holder-link-panel',
  imports: [FormsModule, Icon, ConfirmDialog],
  templateUrl: './holder-link-panel.html',
  styleUrl: './holder-link-panel.scss',
})
export class HolderLinkPanel {
  private readonly api = inject(StaffRecordsApi);
  private readonly citizens = inject(StaffCitizensApi);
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
  protected readonly visibleEmail = visibleEmail;
  protected readonly barangayLabel = barangayLabel;
  protected readonly personName = personName;
  protected readonly formatMobile = formatMobile;
  protected readonly plural = plural;
  protected readonly statusLabel = statusLabel;

  protected readonly detail = signal<HolderDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly choice = signal<LinkChoice | null>(null);
  protected readonly permitIds = signal<ReadonlySet<string>>(new Set());
  protected readonly businessIds = signal<ReadonlySet<string>>(new Set());
  protected readonly working = signal(false);
  protected readonly confirmingLink = signal(false);
  protected readonly confirmingUnlink = signal(false);

  // ── Search for another citizen ─────────────────────────────────────────────
  protected readonly searchText = signal('');
  protected readonly searching = signal(false);
  /** Null until a search has been made. */
  protected readonly results = signal<readonly CitizenRow[] | null>(null);
  protected readonly resultsTotal = signal(0);
  protected readonly searchError = signal<string | null>(null);
  /** The account being read for its barangay after "Choose". */
  protected readonly resolving = signal<string | null>(null);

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
    this.choice.set(result.value.candidates.length === 1 && first?.strength === 'strong' ? this.candidateChoice(first) : null);
  }

  private candidateChoice(c: HolderCandidate): LinkChoice {
    return { kind: 'candidate', applicantId: c.applicantId, name: c.name, barangay: c.barangay };
  }

  protected pickCandidate(c: HolderCandidate): void {
    this.choice.set(this.candidateChoice(c));
  }

  protected isPickedCandidate(c: HolderCandidate): boolean {
    const choice = this.choice();
    return choice?.kind === 'candidate' && choice.applicantId === c.applicantId;
  }

  protected isPickedAccount(row: CitizenRow): boolean {
    const choice = this.choice();
    return choice?.kind === 'found' && choice.accountId === row.id;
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

  /** "Maria Santos (Brgy. Poblacion)" -- who the confirm names (running text: "Brgy."). */
  protected readonly choiceLabel = computed(() => {
    const c = this.choice();
    return c === null ? '' : `${c.name} (${c.barangay ? barangayLabel(c.barangay) : 'no barangay on the account'})`;
  });

  protected readonly linkMessage = computed(() => {
    const n = this.selectedCount();
    return this.choice() === null ? '' : `${plural(n, 'record')} will move to the account of ${this.choiceLabel()}. `
      + 'They will see them under "Issued before eBPCO" and are told by a notification.';
  });

  // ── Searching the Citizens list ────────────────────────────────────────────

  protected async search(): Promise<void> {
    const text = this.searchText().trim();
    if (text.length < 2 || this.searching()) return;
    this.searching.set(true);
    this.searchError.set(null);
    const result = await this.citizens.list({ search: text, page: 1, pageSize: SEARCH_PAGE });
    this.searching.set(false);
    if (result.kind === 'ok') {
      // An erased account cannot hold records; the server would refuse it.
      this.results.set(result.rows.filter((r) => !r.erasedAt));
      this.resultsTotal.set(result.total);
    } else {
      this.results.set([]);
      this.searchError.set(result.kind === 'forbidden'
        ? 'Your account cannot search the citizen register.'
        : result.kind === 'failed' ? `The search could not be made: ${result.message}` : 'The citizen register is not reachable.');
    }
  }

  /** Chooses a citizen from the search, reading their record for the barangay the confirm shows. */
  protected async pickFound(row: CitizenRow): Promise<void> {
    if (this.resolving() !== null) return;
    this.resolving.set(row.id);
    const result = await this.citizens.detail(row.id);
    this.resolving.set(null);
    if (result.kind !== 'ok') {
      this.toast.error('That citizen\'s record could not be read just now. Try again.');
      return;
    }
    const d = result.detail;
    this.choice.set({
      kind: 'found', accountId: d.id,
      // The display name ("Juan S. Dela Cruz Jr."): the server's `name`, else built from the parts.
      name: personName(d),
      barangay: d.barangay,
    });
  }

  // ── Link, unlink ───────────────────────────────────────────────────────────

  protected async link(): Promise<void> {
    this.confirmingLink.set(false);
    const d = this.detail();
    const choice = this.choice();
    if (d === null || choice === null || this.working()) return;
    const all = this.permitIds().size === d.records.permits.length && this.businessIds().size === d.records.businesses.length;
    const who: LinkTarget = choice.kind === 'candidate' ? { applicantId: choice.applicantId } : { accountId: choice.accountId };
    this.working.set(true);
    const result = await this.api.link(this.holderId(), all
      ? who
      : { ...who, applicationIds: [...this.permitIds()], businessIds: [...this.businessIds()] });
    this.working.set(false);
    if (result.kind === 'done') {
      this.toast.success(`Linked to ${choice.name}: ${plural(result.value.permits, 'permit')}`
        + `${result.value.businesses ? `, ${plural(result.value.businesses, 'business', 'businesses')}` : ''}.`);
      this.changed.emit();
      this.results.set(null);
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
