import { Component, input, output } from '@angular/core';

export interface ViewSwitchOption {
  readonly value: string;
  readonly label: string;
  /** Shown after the label, e.g. waiting claims; null shows nothing. */
  readonly count?: number | null;
}

/**
 * Two or three views of one page, side by side ("Applications" / "Records
 * before eBPCO") -- a switch on the page instead of a sidebar entry, which the
 * owner wants as few of as possible.
 */
@Component({
  selector: 'app-view-switch',
  template: `
    <div class="switch" role="tablist" [attr.aria-label]="label()">
      @for (o of options(); track o.value) {
        <button
          type="button"
          role="tab"
          [class.active]="o.value === value()"
          [attr.aria-selected]="o.value === value()"
          (click)="o.value !== value() && changed.emit(o.value)"
        >
          {{ o.label }}@if (o.count !== null && o.count !== undefined) {<span class="count" [class.has]="o.count > 0">{{ o.count }}</span>}
        </button>
      }
    </div>
  `,
  styles: `
    /* The one tab look (_tabs.scss .tab-nav): an underline bar, outside any card. */
    :host { display: block; margin: 0 0 1.25rem; }
    .switch {
      display: flex; flex-wrap: nowrap; gap: 1.25rem; overflow-x: auto;
      border-bottom: 1px solid #eeeef2;
    }
    button {
      flex-shrink: 0; display: inline-flex; align-items: center; gap: 0.4rem;
      border: none; border-bottom: 2px solid transparent; background: none; padding: 0.3rem 0.15rem 0.7rem;
      font: inherit; font-size: 0.86rem; font-weight: 600; color: #6b7080; cursor: pointer; white-space: nowrap;
      transition: color 0.2s ease, border-color 0.2s ease;
    }
    button:hover { color: var(--brand-600, #2a62b4); }
    button.active { color: var(--brand-600, #2a62b4); border-bottom-color: var(--brand-600, #2a62b4); font-weight: 700; }
    button:focus-visible { outline: 2px solid var(--brand-focus-ring, rgba(200, 30, 44, 0.25)); outline-offset: 2px; }
    .count {
      min-width: 1.3rem; padding: 0.05rem 0.4rem; border-radius: 1rem; font-size: 0.72rem;
      background: #f4f4f7; color: #565c6b; text-align: center;
    }
    .count.has { background: #fef3c7; color: #b45309; }
  `,
})
export class ViewSwitch {
  readonly options = input.required<readonly ViewSwitchOption[]>();
  readonly value = input.required<string>();
  readonly label = input('Views');
  readonly changed = output<string>();
}
