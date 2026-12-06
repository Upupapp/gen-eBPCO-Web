import { Component, DestroyRef, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { Icon } from '../icon/icon';
import { ImportedBadge } from './imported-badge';
import { formatYmd } from './records-format';
import { formatCount } from '../../core/format/money';
import { ApplicationRecord } from '../../core/domain/application.model';
import { StaffApplicationsApi } from '../../core/api/staff-applications.api';

type LinkFilter = 'all' | 'linked' | 'unlinked';

/**
 * The Applications page's "Records before eBPCO" view: the permits imported
 * from the Municipality's register (`GET /staff/applications?source=imported`,
 * migration 069), apart from the working queue. Search matches the register's
 * own permit number too.
 */
@Component({
  selector: 'app-imported-records-list',
  imports: [FormsModule, Icon, ImportedBadge],
  templateUrl: './imported-records-list.html',
  styleUrl: './imported-records-list.scss',
})
export class ImportedRecordsList {
  private readonly api = inject(StaffApplicationsApi);

  /** Two-way with the page's own search, so the topbar box and this one agree. */
  readonly search = model('');
  readonly canImport = input(false);
  /** Bumped by the page after an import or an undo, to read the list again. */
  readonly reloadKey = input(0);
  readonly openRecord = output<string>();
  readonly importClicked = output<void>();

  protected readonly formatYmd = formatYmd;
  protected readonly formatCount = formatCount;
  protected readonly rows = signal<readonly ApplicationRecord[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly linkFilter = signal<LinkFilter>('all');
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private token = 0;

  protected readonly shown = computed(() => {
    const filter = this.linkFilter();
    return this.rows().filter((r) => filter === 'all' || (filter === 'linked') === (r.imported?.linked ?? false));
  });

  constructor() {
    effect(() => {
      const term = this.search();
      this.reloadKey();
      untracked(() => {
        if (this.debounce !== null) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => void this.load(term, null), 300);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.debounce !== null) clearTimeout(this.debounce);
    });
  }

  protected async load(term: string, cursor: string | null): Promise<void> {
    const token = ++this.token;
    this.loading.set(true);
    this.error.set(null);
    try {
      const page = await this.api.page({ source: 'imported', q: term, limit: 50, ...(cursor ? { cursor } : {}) });
      if (token !== this.token) return;
      this.rows.set(cursor ? [...this.rows(), ...page.rows] : page.rows);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      if (token !== this.token) return;
      if (!cursor) this.rows.set([]);
      this.error.set(error instanceof Error ? error.message : 'The records could not be loaded.');
    } finally {
      if (token === this.token) this.loading.set(false);
    }
  }

  protected loadMore(): void {
    const cursor = this.nextCursor();
    if (cursor && !this.loading()) void this.load(this.search(), cursor);
  }

  protected open(row: ApplicationRecord): void {
    this.openRecord.emit(row.id);
  }
}
