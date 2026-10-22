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
    .imported-badge {
      display: inline-flex; align-items: center; padding: 0.18rem 0.6rem; border-radius: 1rem;
      background: #f5f3ff; border: 1px solid #ede9fe; color: #7c3aed;
      font-size: 0.72rem; font-weight: 700; white-space: nowrap; line-height: 1.3;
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
