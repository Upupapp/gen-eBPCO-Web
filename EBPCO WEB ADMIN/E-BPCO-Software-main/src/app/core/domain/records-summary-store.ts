import { Injectable, computed, inject, signal } from '@angular/core';

import { RecordsSummary, StaffRecordsApi } from '../api/staff-records.api';

/**
 * What has been imported from the Municipality's registers (migration 069), as
 * `GET /staff/records/summary` counts it, held once for the Dashboard: its
 * "Records before eBPCO" card and, since 4 Nov 2026 (owner: imported records
 * reflect in the KPI cards and charts), the figures that add them in.
 *
 * Imports are added only where a count of permits belongs: totals, approved,
 * status, permit type, business and the monthly overview. Never to work
 * queues (an imported permit is finished) or processing times (it has no
 * processing history in eBPCO).
 */
@Injectable({ providedIn: 'root' })
export class RecordsSummaryStore {
  private readonly api = inject(StaffRecordsApi);

  private readonly _summary = signal<RecordsSummary | null>(null);
  /** Null until read, for an officer the server does not answer, or a server without the feature. */
  readonly summary = this._summary.asReadonly();

  private inFlight: Promise<void> | null = null;

  /** Reads it again; two callers at once share one request. */
  refresh(): Promise<void> {
    this.inFlight ??= this.api.summary()
      .then((result) => this._summary.set(result.kind === 'ok' ? result.value : null))
      .finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  /** Imported permits, all of them finished before eBPCO. */
  readonly permits = computed(() => this._summary()?.permits.total ?? 0);
  readonly byType = computed(() => this._summary()?.permits.byType ?? []);
  readonly byStatus = computed(() => this._summary()?.permits.byStatus ?? []);
  readonly byBusiness = computed(() => this._summary()?.permits.byBusiness ?? []);
  /** By issue month, "YYYY-MM". */
  readonly byMonth = computed(() => new Map((this._summary()?.permits.byMonth ?? []).map((r) => [r.month, r.count])));
}
