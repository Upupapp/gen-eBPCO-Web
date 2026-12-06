import { Component, computed, inject, input, output, signal } from '@angular/core';

import { Icon } from '../icon/icon';
import { ConfirmDialog } from '../confirm-dialog/confirm-dialog';
import { ToastService } from '../toast/toast.service';
import { ImportedBadge } from './imported-badge';
import { HolderLinkPanel } from './holder-link-panel';
import { formatYmd } from './records-format';
import { ApplicationDetail } from '../../core/api/staff-applications.api';
import { StaffRecordsApi } from '../../core/api/staff-records.api';
import { visibleEmail } from '../../core/domain/record-import';
import { manilaDayOf } from '../../core/format/date';
import { formatPeso, formatPesoAmount } from '../../core/format/money';
import { formatMobile } from '../../core/format/phone';

interface Particular {
  readonly label: string;
  readonly value: string;
}

/**
 * A permit imported from the Municipality's register (ebpco-api migration 069),
 * opened from Applications. A register record, not an application: it has no
 * workflow, stages, fees or new permit to print -- only what the register says,
 * who it names, and (for a keeper) linking it to the citizen it belongs to.
 */
@Component({
  selector: 'app-imported-record-detail',
  imports: [Icon, ConfirmDialog, ImportedBadge, HolderLinkPanel],
  templateUrl: './imported-record-detail.html',
  styleUrl: './imported-record-detail.scss',
})
export class ImportedRecordDetail {
  private readonly api = inject(StaffRecordsApi);
  private readonly toast = inject(ToastService);

  readonly detail = input.required<ApplicationDetail>();
  readonly canKeep = input(false);
  readonly backLabel = input('Back');
  readonly back = output<void>();
  readonly changed = output<void>();

  protected readonly formatYmd = formatYmd;
  protected readonly formatMobile = formatMobile;
  protected readonly linking = signal(false);
  protected readonly unlinking = signal(false);
  protected readonly working = signal(false);

  protected readonly mark = computed(() => this.detail().summary?.imported ?? null);

  /** What the import kept from the register's row (`applications.form.imported`). */
  private readonly sheetRow = computed(() => {
    const value = this.detail().form?.['imported'];
    return (value !== null && typeof value === 'object' ? value : {}) as Readonly<Record<string, unknown>>;
  });

  private text(key: string): string | null {
    const v = this.sheetRow()[key];
    return v === null || v === undefined || String(v).trim() === '' ? null : String(v);
  }

  protected readonly permitType = computed(() => this.detail().summary?.permitTypeName ?? this.detail().summary?.permitType ?? '—');

  protected readonly particulars = computed<Particular[]>(() => {
    const d = this.detail();
    const permit = d.permit;
    // The day it was issued: the register's own date, else the permit's Manila
    // day (`issuedOn` from a newer server; the timestamp read in Manila, never
    // sliced, which showed an imported permit as issued the day before: ED-24).
    const sent = permit as { readonly issuedDate: string; readonly issuedOn?: string | null } | null | undefined;
    const issuedOn = sent?.issuedOn ?? manilaDayOf(sent?.issuedDate);
    const rows: [string, string | null | undefined][] = [
      ['Permit type', this.permitType()],
      ['Permit no. (register)', this.mark()?.permitNumber ?? permit?.permitNumber],
      ['Date issued', formatYmd(this.mark()?.dateIssued ?? issuedOn)],
      ['Valid until', permit?.expiresOn ? formatYmd(permit.expiresOn) : null],
      ['Issued by', permit?.approvingOfficial],
      ['Scope of work', permit?.scope],
      ['Location', d.summary?.location],
      ['Business', d.business?.name ?? this.text('businessName')],
      ['Business reg. no.', d.business?.registrationNumber ?? this.text('businessRegNo')],
      ['OR no.', this.text('orNumber')],
      ['Amount paid', this.amountPaid()],
      ['Lot / TCT', this.text('lotTct')],
      ['Related permit no.', this.text('relatedPermitNo')],
      ['Remarks', this.text('remarks')],
      ['Register ref.', this.mark()?.registerRef],
      ['Application no.', d.summary?.referenceNumber],
      ['Import', this.mark()?.importRef ? `${this.mark()!.importRef}${this.text('row') ? `, row ${this.text('row')}` : ''}` : null],
    ];
    return rows
      .filter((r): r is [string, string] => r[1] !== null && r[1] !== undefined && r[1] !== '' && r[1] !== '—')
      .map(([label, value]) => ({ label, value }));
  });

  /**
   * The register's amount paid: centavos from a newer server
   * (`amountPaidCentavos`, ED-27), else the old peso amount, shown "₱1,234.00".
   */
  private amountPaid(): string | null {
    const centavos = this.sheetRow()['amountPaidCentavos'];
    if (typeof centavos === 'number' && Number.isFinite(centavos)) return formatPeso(centavos);
    const pesos = this.text('amountPaid');
    return pesos === null ? null : formatPesoAmount(pesos, pesos);
  }

  /** The account's address once linked; never the placeholder an unlinked record carries. */
  protected readonly email = computed(() => (this.mark()?.linked ? visibleEmail(this.detail().applicantEmail) : null));

  protected async unlink(reason: string): Promise<void> {
    this.unlinking.set(false);
    const mark = this.mark();
    const id = this.detail().summary?.id;
    if (mark === null || !id || this.working()) return;
    this.working.set(true);
    const result = await this.api.unlink(mark.holderId, { reason, applicationIds: [id], businessIds: [] });
    this.working.set(false);
    if (result.kind === 'done') {
      this.toast.success('Unlinked. The record is back with the register, linked to no account.');
      this.changed.emit();
    } else {
      this.toast.error(result.message);
    }
  }

  protected onLinked(): void {
    this.changed.emit();
  }
}
