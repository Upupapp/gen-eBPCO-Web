/**
 * Permit delivery (ebpco-api migration 070, owner request 2026-11-03).
 *
 * The applicant chooses how to receive the issued permit: picked up at the
 * office (the default, and how every permit went out before) or delivered by
 * courier, at their own expense, paid to the courier on arrival. The office's
 * part: the releasing officer hands it to a courier and records the courier
 * and the tracking number (the applicant sees both), records that the courier
 * delivered it or brought it back, and closes a delivery the applicant never
 * confirmed, from the courier's proof, seven days after it was delivered.
 *
 * Everything here is pure: the wire shapes, the courier list, the words the
 * screens use, and the rules the server applies that a screen needs to know
 * before it asks (an address the courier can use, when a delivery may be
 * closed). The server stays the judge of every one.
 */

export type ReceiveBy = 'pickup' | 'delivery';

export type DeliveryStatus = 'requested' | 'out-for-delivery' | 'delivered' | 'received' | 'closed' | 'returned';

/** Where the courier takes it, and who receives it at the door. */
export interface DeliveryAddress {
  readonly recipientName: string;
  /** 09XXXXXXXXX: the number the courier calls. */
  readonly recipientMobile: string;
  /** House number and street, or the purok. */
  readonly addressLine: string;
  readonly barangay: string;
  readonly city: string;
  readonly province: string;
  readonly postalCode?: string | null;
  readonly landmark?: string | null;
}

/** The full delivery record: `GET /staff/applications/:id` → `delivery`. */
export interface DeliveryView extends DeliveryAddress {
  readonly status: DeliveryStatus;
  readonly requestedAt: string;
  readonly courier: string | null;
  readonly trackingNumber: string | null;
  /** YYYY-MM-DD */
  readonly sentOn: string | null;
  /** YYYY-MM-DD */
  readonly deliveredOn: string | null;
  readonly proofReference: string | null;
  readonly receivedAt: string | null;
  readonly closedAt: string | null;
  readonly closeNote: string | null;
  readonly returnedAt: string | null;
  readonly returnReason: string | null;
  /** YYYY-MM-DD: the first day an officer may close it unconfirmed; null unless delivered. */
  readonly closableFrom: string | null;
}

/** What every queue row carries about a delivery (`GET /staff/applications`). */
export interface DeliverySummary {
  readonly status: string;
  readonly courier: string | null;
  readonly trackingNumber: string | null;
  readonly city: string;
  readonly province: string;
}

/** The courier dropdown, in the contract's order. "Other" asks for the name. */
export const OTHER_COURIER = 'Other';
export const COURIERS: readonly string[] = [
  'LBC Express',
  'J&T Express',
  'PHLPost',
  '2GO Express',
  'JRS Express',
  'Ninja Van',
  'Flash Express',
  'Lalamove / Grab (same-day)',
  OTHER_COURIER,
];

/** The courier name to record: the one chosen, or the one typed after "Other". */
export function courierName(choice: string, other: string): string {
  return choice === OTHER_COURIER ? other.trim() : choice.trim();
}

/** The server's own wording of the cost, everywhere the choice is offered. */
export const DELIVERY_FEE_NOTE =
  'Delivery is at your expense: you pay the courier when the permit arrives. The Municipality collects nothing for it.';

/**
 * The same cost as staff read it (design review, 4 Nov 2026): the walk-in
 * intake and the staff delivery dialog told the encoder "you pay the courier".
 */
export const STAFF_DELIVERY_FEE_NOTE =
  'The applicant pays the courier when the permit arrives. The Municipality collects nothing for it.';

/** The Receive by column: "Pick up", or "Delivery · <city>". */
export function receiveByLabel(receiveBy: ReceiveBy | null | undefined, delivery: { readonly city?: string | null } | null | undefined): string {
  if (receiveBy !== 'delivery') return 'Pick up';
  const city = delivery?.city?.trim();
  return city ? `Delivery · ${city}` : 'Delivery';
}

const STATUS_LABELS: Readonly<Record<DeliveryStatus, string>> = {
  requested: 'Delivery requested',
  'out-for-delivery': 'Out for delivery',
  delivered: 'Delivered, awaiting confirmation',
  received: 'Received by the applicant',
  closed: 'Closed by the office',
  returned: 'Returned by the courier',
};

/** Where a delivery stands, in words. An unknown status is shown as sent, never a crash. */
export function deliveryStatusLabel(status: string | null | undefined): string {
  if (!status) return 'Pick up';
  return (STATUS_LABELS as Readonly<Record<string, string>>)[status] ?? status;
}

/** The `.status-pill` tone for a delivery status. */
export function deliveryStatusTone(status: string | null | undefined): string {
  switch (status) {
    // Violet, as the list's "Delivery · <city>" chip (house tone map, round 2).
    case 'requested': return 'violet';
    case 'out-for-delivery': return 'out-for-delivery';
    case 'delivered': return 'pending';
    case 'received':
    case 'closed': return 'approved';
    case 'returned': return 'rejected';
    default: return 'neutral';
  }
}

/** The System Logs labels for the delivery audit actions. */
export const DELIVERY_AUDIT_LABELS: Readonly<Record<string, string>> = {
  'delivery.requested': 'Delivery requested',
  'delivery.pickup-chosen': 'Pick-up chosen',
  'delivery.dispatched': 'Sent by courier',
  'delivery.delivered': 'Delivered by courier',
  'delivery.received': 'Receipt confirmed by applicant',
  'delivery.closed': 'Delivery closed by office',
  'delivery.returned': 'Returned by courier',
};

const MOBILE = /^(09\d{9}|\+639\d{9})$/;

/**
 * Why an address cannot be used, in the server's own words, or null — the
 * same checks `addressProblem` makes in `delivery.service.ts`, so the officer
 * hears it before saving instead of after.
 */
export function addressProblem(address: DeliveryAddress): string | null {
  const blank = (value: string | null | undefined): boolean => (value ?? '').trim() === '';
  if ((address.recipientName ?? '').trim().length < 2) return 'Give the name of whoever will receive the permit.';
  if (!MOBILE.test((address.recipientMobile ?? '').replace(/[\s-]/g, ''))) {
    return 'Give a mobile number the courier can call (09XXXXXXXXX).';
  }
  if ((address.addressLine ?? '').trim().length < 3) return 'Give the house number and street, or the purok.';
  if (blank(address.barangay) || blank(address.city) || blank(address.province)) {
    return 'Give the barangay, city or municipality, and province.';
  }
  if (!blank(address.postalCode) && !/^[0-9]{4}$/.test(address.postalCode!.trim())) {
    return 'A Philippine ZIP code is four digits.';
  }
  return null;
}

/**
 * A mobile number as the courier form takes it, 09XXXXXXXXX: the account may
 * hold it as "+63 917 123 4567". Anything else is left as digits, for the
 * officer to correct.
 */
export function localMobile(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('639')) return `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith('9')) return `0${digits}`;
  return digits;
}

/** An address as the form holds it: every field a string, nothing missing. */
export interface DeliveryAddressDraft {
  recipientName: string;
  recipientMobile: string;
  addressLine: string;
  barangay: string;
  city: string;
  province: string;
  postalCode: string;
  landmark: string;
}

export function emptyAddressDraft(): DeliveryAddressDraft {
  return {
    recipientName: '', recipientMobile: '', addressLine: '', barangay: '',
    city: '', province: '', postalCode: '', landmark: '',
  };
}

/** A draft from an address on record (the delivery's own, or the applicant's). */
export function addressDraftFrom(address: Partial<Record<keyof DeliveryAddress, string | null | undefined>>): DeliveryAddressDraft {
  const text = (value: string | null | undefined): string => (value ?? '').trim();
  return {
    recipientName: text(address.recipientName),
    recipientMobile: text(address.recipientMobile),
    addressLine: text(address.addressLine),
    barangay: text(address.barangay),
    city: text(address.city),
    province: text(address.province),
    postalCode: text(address.postalCode),
    landmark: text(address.landmark),
  };
}

/** What the server is sent: trimmed, the optional two omitted when blank. */
export function addressFromDraft(draft: DeliveryAddressDraft): DeliveryAddress {
  return {
    recipientName: draft.recipientName.trim(),
    recipientMobile: draft.recipientMobile.replace(/[\s-]/g, ''),
    addressLine: draft.addressLine.trim(),
    barangay: draft.barangay.trim(),
    city: draft.city.trim(),
    province: draft.province.trim(),
    ...(draft.postalCode.trim() ? { postalCode: draft.postalCode.trim() } : {}),
    ...(draft.landmark.trim() ? { landmark: draft.landmark.trim() } : {}),
  };
}

/** One line: "Purok 2, Barangay Poblacion, <city>, <province> <ZIP>". */
export function addressLine(address: DeliveryAddress): string {
  const place = [address.addressLine, address.barangay ? `Barangay ${address.barangay}` : '', address.city, address.province]
    .map((part) => (part ?? '').trim())
    .filter((part) => part !== '')
    .join(', ');
  return address.postalCode ? `${place} ${address.postalCode}` : place;
}

/** The Philippine date (UTC+8) as YYYY-MM-DD — the calendar the server judges dates by. */
export function manilaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** "Nov 10, 2026" for a YYYY-MM-DD, the portal's usual date; anything else as given. */
export function formatDay(ymd: string | null | undefined): string {
  if (!ymd) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "Nov 3, 2026" for a timestamp, in the Philippine calendar. */
export function formatMoment(iso: string | null | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return formatDay(manilaToday(at));
}

/**
 * Whether an officer may close the delivery now, and if not why. Only a
 * delivered permit is closed this way, and only from `closableFrom` — the
 * applicant has seven days after the courier delivered it to confirm.
 */
export function closeState(
  delivery: Pick<DeliveryView, 'status' | 'closableFrom'> | null | undefined,
  today: string,
): { readonly applies: boolean; readonly canClose: boolean; readonly message: string | null } {
  if (!delivery || delivery.status !== 'delivered') return { applies: false, canClose: false, message: null };
  if (delivery.closableFrom !== null && today < delivery.closableFrom) {
    return {
      applies: true,
      canClose: false,
      message: `The applicant has until ${formatDay(delivery.closableFrom)} to confirm.`,
    };
  }
  return { applies: true, canClose: true, message: null };
}

/** Whether the permit can be handed to a courier: the citizen chose delivery and it is not already out. */
export function canDispatch(lifecycleStatus: string, delivery: { readonly status: string } | null | undefined): boolean {
  if (lifecycleStatus !== 'Permit Generated' && lifecycleStatus !== 'Ready for Release') return false;
  return !!delivery && (delivery.status === 'requested' || delivery.status === 'returned');
}

/** Statuses past which how it is received can no longer change (the server's `PAST_CHOOSING`). */
const PAST_CHOOSING: ReadonlySet<string> = new Set([
  'Out for Delivery', 'Released', 'Completed', 'Rejected', 'Cancelled', 'Expired',
]);

/** The server's `canChange`: before the permit is sent, or after it came back. */
export function canChangeReceiveBy(lifecycleStatus: string, delivery: { readonly status: string } | null | undefined): boolean {
  if (PAST_CHOOSING.has(lifecycleStatus)) return false;
  return !delivery || delivery.status === 'requested' || delivery.status === 'returned';
}

export interface DeliveryTimelineEntry {
  readonly key: 'requested' | 'dispatched' | 'delivered' | 'received' | 'closed' | 'returned';
  readonly label: string;
  readonly when: string;
  readonly detail: string | null;
}

/** What has happened to the delivery so far, oldest first, in the System Logs' words. */
export function deliveryTimeline(view: DeliveryView): DeliveryTimelineEntry[] {
  const entries: DeliveryTimelineEntry[] = [
    { key: 'requested', label: DELIVERY_AUDIT_LABELS['delivery.requested'], when: formatMoment(view.requestedAt), detail: null },
  ];
  if (view.sentOn) {
    entries.push({
      key: 'dispatched',
      label: DELIVERY_AUDIT_LABELS['delivery.dispatched'],
      when: formatDay(view.sentOn),
      detail: [view.courier, view.trackingNumber ? `Tracking no. ${view.trackingNumber}` : null]
        .filter((part): part is string => !!part).join(' · ') || null,
    });
  }
  if (view.deliveredOn) {
    entries.push({
      key: 'delivered',
      label: DELIVERY_AUDIT_LABELS['delivery.delivered'],
      when: formatDay(view.deliveredOn),
      detail: view.proofReference ? `Proof of delivery: ${view.proofReference}` : null,
    });
  }
  if (view.receivedAt) {
    entries.push({ key: 'received', label: DELIVERY_AUDIT_LABELS['delivery.received'], when: formatMoment(view.receivedAt), detail: null });
  }
  if (view.closedAt) {
    entries.push({
      key: 'closed', label: DELIVERY_AUDIT_LABELS['delivery.closed'], when: formatMoment(view.closedAt), detail: view.closeNote,
    });
  }
  if (view.returnedAt) {
    entries.push({
      key: 'returned', label: DELIVERY_AUDIT_LABELS['delivery.returned'], when: formatMoment(view.returnedAt), detail: view.returnReason,
    });
  }
  return entries;
}
