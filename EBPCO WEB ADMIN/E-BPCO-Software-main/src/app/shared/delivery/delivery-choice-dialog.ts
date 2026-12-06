import { Component, OnInit, inject, input, output, signal } from '@angular/core';

import { PermitDeliveryApi } from '../../core/api/permit-delivery.api';
import {
  STAFF_DELIVERY_FEE_NOTE, DeliveryAddressDraft, DeliveryView, ReceiveBy, addressDraftFrom, addressFromDraft, addressProblem,
  emptyAddressDraft,
} from '../../core/domain/delivery.model';
import { DeliveryAddressForm } from './delivery-address-form';
import { choiceLabel } from '../../core/status/status-map';

/**
 * "Change how it is received" (migration 070): picked up at the office, or
 * delivered by courier to an address — set on the applicant's behalf, after a
 * call or a visit to the counter, with `PUT /staff/applications/:id/delivery`.
 * Open to the Records Officer and the Releasing Officer, and only until the
 * permit is handed to a courier (the host decides when to offer it; the server
 * refuses a late one in its own words, shown here).
 */
@Component({
  selector: 'app-delivery-choice-dialog',
  imports: [DeliveryAddressForm],
  templateUrl: './delivery-choice-dialog.html',
  styleUrl: './delivery-choice-dialog.scss',
})
export class DeliveryChoiceDialog implements OnInit {
  private readonly deliveryApi = inject(PermitDeliveryApi);

  readonly applicationId = input.required<string>();
  /** "E-BPCO-2026-000064 — Juan Dela Cruz", under the heading. */
  readonly subtitle = input('');
  readonly receiveBy = input<ReceiveBy>('pickup');
  readonly delivery = input<DeliveryView | null>(null);
  /** The applicant's own name, mobile and address: the address a new delivery starts from. */
  readonly prefill = input<DeliveryAddressDraft>(emptyAddressDraft());

  readonly saved = output<{ receiveBy: ReceiveBy; delivery: DeliveryView | null }>();
  readonly cancelled = output<void>();

  protected readonly feeNote = STAFF_DELIVERY_FEE_NOTE;
  // The two choices in the status map's receiveBy words (ED-17).
  protected readonly choiceLabel = choiceLabel;
  protected readonly choice = signal<ReceiveBy>('pickup');
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected address: DeliveryAddressDraft = emptyAddressDraft();

  ngOnInit(): void {
    this.choice.set(this.receiveBy());
    const current = this.delivery();
    this.address = current ? addressDraftFrom(current) : { ...this.prefill() };
  }

  protected choose(receiveBy: ReceiveBy): void {
    this.choice.set(receiveBy);
    this.error.set('');
  }

  protected async save(): Promise<void> {
    if (this.saving()) return;
    this.error.set('');
    const delivery = this.choice() === 'delivery';
    if (delivery) {
      const problem = addressProblem(addressFromDraft(this.address));
      if (problem !== null) {
        this.error.set(problem);
        return;
      }
    }
    this.saving.set(true);
    try {
      const result = await this.deliveryApi.choose(
        this.applicationId(),
        delivery ? { receiveBy: 'delivery', address: addressFromDraft(this.address) } : { receiveBy: 'pickup' },
      );
      if (result.kind !== 'done') {
        this.error.set(result.kind === 'unavailable'
          ? 'This deployment cannot record how a permit is received yet.' : result.message);
        return;
      }
      this.saved.emit({ receiveBy: result.receiveBy, delivery: result.delivery });
    } finally {
      this.saving.set(false);
    }
  }
}
