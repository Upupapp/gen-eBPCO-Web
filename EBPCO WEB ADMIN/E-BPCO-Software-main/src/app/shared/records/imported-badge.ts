import { Component, computed, input } from '@angular/core';

/**
 * "Imported · before eBPCO" -- on every record imported from a register the
 * Municipality kept before eBPCO (ebpco-api migration 069), with the
 * register's own reference beside it where there is room.
 */
@Component({
  selector: 'app-imported-badge',
  template: `<span class="imported-badge" [attr.title]="title()">Imported · before eBPCO@if (reference()) {<span class="ref"> · {{ reference() }}</span>}</span>`,
  styles: `
    :host { display: inline-flex; vertical-align: middle; }
    /* The house chip (DESIGN-SPEC): 24px, 0 10px, 12px/600, the violet tone. */
    .imported-badge {
      /* gap: a flex item drops its leading space, which ran "before eBPCO· FP-…" together. */
      display: inline-flex; align-items: center; gap: 0.3em; min-height: 24px; padding: 0 10px; border-radius: 999px;
      background: #ede9fe; color: #6d28d9;
      font-size: 0.75rem; font-weight: 600; white-space: nowrap; line-height: 1.2;
    }
    .ref { font-weight: 600; }
  `,
})
export class ImportedBadge {
  /** The register's permit number or page reference, shown after the label. */
  readonly reference = input<string | null | undefined>(null);
  /** The import it came from (IMP-…), for the tooltip. */
  readonly importRef = input<string | null | undefined>(null);

  protected readonly title = computed(() => {
    const from = this.importRef();
    return `Issued before eBPCO and imported from the Municipality's register${from ? ` (${from})` : ''}. `
      + 'It is a record, not an application to work on.';
  });
}
