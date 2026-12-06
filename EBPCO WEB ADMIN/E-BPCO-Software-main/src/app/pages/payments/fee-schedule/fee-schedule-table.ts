import { Component, computed, input } from '@angular/core';
import { FeeLine, FEE_LINES } from '../../../core/api/staff-payments.api';
import { FeeScheduleEntry } from '../../../core/api/staff-fee-config.api';
import { formatPeso } from '../../../core/format/money';
import { LINE_LABELS, LINE_SHORT, rowsFor } from './fee-schedule-model';

/**
 * One fee schedule as a price table: permit types down, fee lines across, a
 * total per type. Replaces a flat list of 37 "permit type / line / amount"
 * rows, which hid that most types share the same two fees.
 */
@Component({
  selector: 'app-fee-schedule-table',
  template: `
    <div class="fst-wrap">
      <table class="fst">
        <thead>
          <tr>
            <th scope="col" class="fst-type">Permit type</th>
            @for (line of lines; track line) {
              <th scope="col" class="fst-num" [title]="lineLabels[line]">{{ lineShort[line] }}</th>
            }
            <th scope="col" class="fst-num fst-total">Total</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.permitType) {
            <tr [class.fst-other]="!row.required">
              <th scope="row" class="fst-type">
                {{ row.permitType }}
                @if (!row.required) {
                  <span class="fst-tag">not filed in eBPCO</span>
                } @else if (row.total === null) {
                  <span class="fst-tag fst-tag--warn">no fees: cannot be assessed</span>
                }
              </th>
              @for (line of lines; track line) {
                @if (row.cells[line]; as cell) {
                  <td class="fst-num" [title]="lineLabels[line] + ' — ' + cell.basis">{{ php(cell.amount) }}</td>
                } @else {
                  <td class="fst-num fst-blank" [title]="lineLabels[line] + ' — not charged'">—</td>
                }
              }
              <td class="fst-num fst-total">{{ php(row.total) }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <p class="fst-note">
      — means the fee is not charged for that permit type.
      @if (bases().length === 1) {
        Legal basis: {{ bases()[0] }}.
      } @else if (bases().length > 1) {
        Hover over an amount to see the ordinance it rests on.
      }
    </p>
  `,
  styleUrl: './fee-schedule-table.scss',
})
export class FeeScheduleTable {
  readonly entries = input.required<readonly FeeScheduleEntry[]>();

  protected readonly lines = FEE_LINES;
  protected readonly lineLabels = LINE_LABELS;
  protected readonly lineShort = LINE_SHORT;
  /** "₱1,234.00", and "—" for a type with no fees (core/format/money.ts). */
  protected readonly php = formatPeso;

  protected readonly rows = computed(() =>
    rowsFor(this.entries()).map((row) => {
      const cells: Partial<Record<FeeLine, { amount: number; basis: string }>> = {};
      let total: number | null = null;
      for (const e of this.entries()) {
        if (e.permitType !== row.permitType) continue;
        cells[e.line] = { amount: e.amountCentavos, basis: e.basis };
        total = (total ?? 0) + e.amountCentavos;
      }
      return { ...row, cells, total };
    }),
  );

  protected readonly bases = computed(() => [...new Set(this.entries().map((e) => e.basis))]);
}
