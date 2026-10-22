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
    :host { display: block; margin: 0 0 1.1rem; }
    .switch {
      display: inline-flex; gap: 0.25rem; padding: 0.25rem; border-radius: 0.6rem;
      background: #f4f4f7; border: 1px solid #eeeef2; flex-wrap: wrap;
    }
    button {
      display: inline-flex; align-items: center; gap: 0.4rem;
      border: none; background: transparent; border-radius: 0.45rem; padding: 0.5rem 0.95rem;
      font: inherit; font-size: 0.84rem; font-weight: 600; color: #6b7080; cursor: pointer;
      transition: background 0.2s ease, color 0.2s ease;
    }
    button:hover { color: #c81e2c; }
    button.active { background: #fff; color: #c81e2c; font-weight: 700; box-shadow: 0 1px 2px rgba(20, 20, 40, 0.08); }
    button:focus-visible { outline: 2px solid rgba(200, 30, 44, 0.25); }
    .count {
      min-width: 1.3rem; padding: 0.05rem 0.4rem; border-radius: 1rem; font-size: 0.72rem;
      background: #e6e6ec; color: #565c6b; text-align: center;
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
