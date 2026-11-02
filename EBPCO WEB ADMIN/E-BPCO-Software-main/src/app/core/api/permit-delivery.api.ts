import { Injectable, inject } from '@angular/core';

import { ApiClient } from './api.client';
import { ApiError } from './problem';
import { DeliveryAddress, DeliveryView, ReceiveBy } from '../domain/delivery.model';

/**
 * Permit delivery, staff side (ebpco-api migration 070,
 * `delivery.controller.ts`, all under `staff/applications/:id/delivery`).
 *
 * The four delivery acts need `staff:release` and the release step (the same
 * checks as Release Permit); setting how a permit is received on the
 * applicant's behalf needs `staff:release` or `applications:write`. Like the
 * release routes, a refusal carries only a sentence (`detail`), surfaced as it
 * is: "The applicant has until … to confirm", "The permit has already left
 * the office…".
 */

export type DeliveryChoice =
  | { readonly receiveBy: 'pickup' }
  | { readonly receiveBy: 'delivery'; readonly address: DeliveryAddress };

export type ChooseDeliveryResult =
  | { readonly kind: 'done'; readonly receiveBy: ReceiveBy; readonly delivery: DeliveryView | null }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

/** `lifecycleStatus`: where the application stands after the act; absent when the act moves nothing (Mark delivered). */
export type DeliveryActionResult =
  | { readonly kind: 'done'; readonly delivery: DeliveryView; readonly lifecycleStatus?: string | null }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly message: string };

export interface DispatchInput {
  readonly courier: string;
  readonly trackingNumber: string;
  /** YYYY-MM-DD; the server's today when omitted. */
  readonly sentOn?: string;
}

export interface DeliveredInput {
  readonly deliveredOn?: string;
  readonly proofReference?: string;
}

export interface ReturnedInput {
  readonly reason: string;
  readonly claimLocation: string;
  readonly officeHours: string;
  readonly bringWithYou?: readonly string[];
}

function refusal(error: unknown): { kind: 'refused' | 'failed'; message: string } | { kind: 'unavailable' } {
  if (!(error instanceof ApiError)) throw error;
  if (error.status === 501) return { kind: 'unavailable' };
  if (error.status === 403 || error.status === 404 || error.status === 409 || error.status === 422) {
    return { kind: 'refused', message: error.message };
  }
  return { kind: 'failed', message: error.message };
}

@Injectable({ providedIn: 'root' })
export class PermitDeliveryApi {
  private readonly api = inject(ApiClient);

  private path(applicationId: string, act = ''): string {
    return `/staff/applications/${encodeURIComponent(applicationId)}/delivery${act ? `/${act}` : ''}`;
  }

  /** `PUT …/delivery` — pick up, or delivery to this address, set on the applicant's behalf. */
  async choose(applicationId: string, choice: DeliveryChoice): Promise<ChooseDeliveryResult> {
    try {
      const result = await this.api.put<{ receiveBy: ReceiveBy; delivery: DeliveryView | null }>(
        this.path(applicationId), choice,
      );
      return { kind: 'done', receiveBy: result.receiveBy, delivery: result.delivery };
    } catch (error) {
      return refusal(error);
    }
  }

  /** `POST …/delivery/dispatch` — handed to the courier; the application moves to Out for Delivery. */
  async dispatch(applicationId: string, input: DispatchInput): Promise<DeliveryActionResult> {
    return this.act(applicationId, 'dispatch', input);
  }

  /** `POST …/delivery/delivered` — the courier delivered it; the applicant is asked to confirm. */
  async markDelivered(applicationId: string, input: DeliveredInput): Promise<DeliveryActionResult> {
    return this.act(applicationId, 'delivered', input);
  }

  /** `POST …/delivery/close` — never confirmed: closed from the courier's proof of delivery (the application is Completed). */
  async close(applicationId: string, note: string): Promise<DeliveryActionResult> {
    return this.act(applicationId, 'close', { note });
  }

  /** `POST …/delivery/returned` — the courier brought it back: claimable at the office (Ready for Release). */
  async returned(applicationId: string, input: ReturnedInput): Promise<DeliveryActionResult> {
    return this.act(applicationId, 'returned', input);
  }

  private async act(applicationId: string, act: string, body: object): Promise<DeliveryActionResult> {
    try {
      const result = await this.api.post<{ delivery: DeliveryView; lifecycleStatus?: string | null }>(
        this.path(applicationId, act), body,
      );
      return { kind: 'done', delivery: result.delivery, lifecycleStatus: result.lifecycleStatus };
    } catch (error) {
      return refusal(error);
    }
  }
}
