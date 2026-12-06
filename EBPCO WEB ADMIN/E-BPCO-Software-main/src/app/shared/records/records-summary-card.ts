import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Icon } from '../icon/icon';
import { RecordsSummaryStore } from '../../core/domain/records-summary-store';
import { formatCount } from '../../core/format/money';

/**
 * The Dashboard's "Records before eBPCO" card (ebpco-api migration 069): what
 * has been imported from the Municipality's registers and how much of it is
 * matched to citizens' accounts. Since 4 Nov 2026 the Dashboard's other
 * figures add imported permits in too (RecordsSummaryStore); this card is
 * where they are counted on their own, with how many are matched.
 */
@Component({
  selector: 'app-records-summary-card',
  imports: [RouterLink, Icon],
  templateUrl: './records-summary-card.html',
  styleUrl: './records-summary-card.scss',
})
export class RecordsSummaryCard {
  private readonly records = inject(RecordsSummaryStore);

  /** Hidden (null) for an officer the server does not answer, or a server without the feature. */
  protected readonly summary = this.records.summary;
  protected readonly formatCount = formatCount;

  constructor() {
    void this.records.refresh();
  }

  protected readonly empty = computed(() => {
    const s = this.summary();
    return s !== null && s.permits.total === 0 && s.businesses.total === 0 && s.claimsPending === 0;
  });

  /** Share of imported permits and businesses linked to a citizen's account. */
  protected readonly linkedPct = computed(() => {
    const s = this.summary();
    if (s === null) return 0;
    const total = s.permits.total + s.businesses.total;
    return total === 0 ? 0 : Math.round(((s.permits.linked + s.businesses.linked) / total) * 100);
  });

  protected readonly years = computed(() => {
    const rows = this.summary()?.permits.byYear ?? [];
    const max = Math.max(1, ...rows.map((r) => r.count));
    return rows.map((r) => ({ ...r, pct: Math.max(3, Math.round((r.count / max) * 100)) }));
  });
}
