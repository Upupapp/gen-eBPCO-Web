import { Component, computed, input } from '@angular/core';

import { Icon } from '../icon/icon';
import {
  DeliveryView, ReceiveBy, addressLine, deliveryStatusLabel, deliveryStatusTone, deliveryTimeline,
} from '../../core/domain/delivery.model';

/**
 * How the applicant receives the permit (migration 070): picked up at the
 * office, or delivered by courier — and for a delivery, who receives it,
 * where, by which courier, and what has happened to it so far.
 *
 * Shown on Permit Release (deliveries only) and on the application's own
 * Permit Result tab (both ways). The acts on it — Send by courier, Mark
 * delivered, Change how it is received — are the host page's, projected in.
 */
@Component({
  selector: 'app-delivery-card',
  imports: [Icon],
  templateUrl: './delivery-card.html',
  styleUrl: './delivery-card.scss',
})
export class DeliveryCard {
  readonly receiveBy = input<ReceiveBy>('pickup');
  /** The full record, once read; null for a pick-up, and while a delivery's record is still loading. */
  readonly delivery = input<DeliveryView | null>(null);
  /** The city from the queue row, shown while the full record loads. */
  readonly city = input<string | null>(null);
  /** Its own border and spacing, for a host with no card around it (the Permit Result tab). */
  readonly framed = input(false);

  protected readonly isDelivery = computed(() => this.receiveBy() === 'delivery');
  protected readonly timeline = computed(() => {
    const d = this.delivery();
    return d ? deliveryTimeline(d) : [];
  });

  protected readonly label = deliveryStatusLabel;
  protected readonly tone = deliveryStatusTone;
  protected readonly addressLine = addressLine;
}
