import { Component, computed, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { LguSettings } from '../../core/lgu/lgu-settings';
import { DeliveryAddressDraft, addressFromDraft, addressProblem } from '../../core/domain/delivery.model';
import { CapitalizeNameDirective } from '../utils/capitalize-name.directive';

/**
 * Where the courier takes the permit, and who receives it at the door
 * (migration 070) — the walk-in intake and "Change how it is received" ask
 * the same eight things.
 *
 * Edits the draft it is given in place; the caller sends it. The one error
 * line is the server's own sentence for the first thing wrong
 * (`addressProblem`), so the officer reads before saving what the server would
 * have said after.
 */
@Component({
  selector: 'app-delivery-address-form',
  imports: [FormsModule, CapitalizeNameDirective],
  templateUrl: './delivery-address-form.html',
  styleUrl: './delivery-address-form.scss',
})
export class DeliveryAddressForm {
  readonly address = input.required<DeliveryAddressDraft>();
  /** Keeps the ids apart when two forms could share a page. */
  readonly idPrefix = input('delivery');
  readonly showErrors = input(false);

  private readonly lgu = inject(LguSettings);
  /** The configured LGU's barangays, suggested for a delivery within it. */
  protected readonly barangays = this.lgu.barangays;
  /** Placeholders from the LGU settings; generic before an LGU is set up. */
  protected readonly cityPlaceholder = computed(() => this.lgu.lguName() || 'City or municipality');
  protected readonly provincePlaceholder = computed(() => this.lgu.provinceName() || 'Province');
  protected readonly postalPlaceholder = computed(() => this.lgu.contact().zipCode || '0000');

  /** The draft, for two-way bindings (a template cannot assign through a signal call). */
  protected get a(): DeliveryAddressDraft {
    return this.address();
  }

  protected problem(): string | null {
    return addressProblem(addressFromDraft(this.address()));
  }

  /** Digits only, at most eleven — the 09XXXXXXXXX the courier dials (the intake's own rule). */
  protected onMobileInput(value: string, field: HTMLInputElement): void {
    this.a.recipientMobile = value.replace(/\D/g, '').slice(0, 11);
    field.value = this.a.recipientMobile;
  }

  protected onPostalInput(value: string, field: HTMLInputElement): void {
    this.a.postalCode = value.replace(/\D/g, '').slice(0, 4);
    field.value = this.a.postalCode;
  }
}
