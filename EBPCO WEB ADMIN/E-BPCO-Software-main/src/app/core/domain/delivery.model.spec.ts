import {
  COURIERS, DELIVERY_AUDIT_LABELS, DeliveryView, OTHER_COURIER, addressFromDraft, addressProblem, canChangeReceiveBy,
  canDispatch, closeState, courierName, deliveryStatusLabel, deliveryStatusTone, deliveryTimeline, emptyAddressDraft,
  formatDay, localMobile, manilaToday, receiveByLabel,
} from './delivery.model';
import { LIFECYCLE_SEQUENCE, LIFECYCLE_TO_MOBILE_LABEL, VALID_TRANSITIONS, coarseStatus, isValidLifecycleStatus } from './status.model';
import { describeAuditAction } from '../api/audit.api';

/**
 * Permit delivery (ebpco-api migration 070): the words, the courier list and
 * the rules a screen applies before it asks the server.
 */

const address = {
  recipientName: 'Juan Dela Cruz',
  recipientMobile: '09171234567',
  addressLine: 'Purok 2, Rizal St.',
  barangay: 'Poblacion',
  city: 'City of Naga',
  province: 'Camarines Sur',
};

const view = (over: Partial<DeliveryView> = {}): DeliveryView => ({
  ...address,
  postalCode: null,
  landmark: null,
  status: 'requested',
  requestedAt: '2026-11-03T01:00:00.000Z',
  courier: null,
  trackingNumber: null,
  sentOn: null,
  deliveredOn: null,
  proofReference: null,
  receivedAt: null,
  closedAt: null,
  closeNote: null,
  returnedAt: null,
  returnReason: null,
  closableFrom: null,
  ...over,
});

describe('Out for Delivery, as a lifecycle status', () => {
  it('is a status the queue accepts — an older portal refused the whole load over it', () => {
    expect(isValidLifecycleStatus('Out for Delivery')).toBe(true);
  });

  it('is off the numbered happy path, and counts with the approved side', () => {
    expect(LIFECYCLE_SEQUENCE).not.toContain('Out for Delivery');
    expect(coarseStatus('Out for Delivery')).toBe('Approved');
    expect(LIFECYCLE_TO_MOBILE_LABEL['Out for Delivery']).toBe('Ready for Release');
  });

  it('is reached from either side of the release preparation, and leaves three ways', () => {
    expect(VALID_TRANSITIONS['Permit Generated']).toContain('Out for Delivery');
    expect(VALID_TRANSITIONS['Ready for Release']).toContain('Out for Delivery');
    expect(VALID_TRANSITIONS['Out for Delivery']).toEqual(['Completed', 'Released', 'Ready for Release']);
  });
});

describe('the courier list', () => {
  it('is the contract\'s, in its order, ending with Other', () => {
    expect(COURIERS).toEqual([
      'LBC Express', 'J&T Express', 'PHLPost', '2GO Express', 'JRS Express', 'Ninja Van', 'Flash Express',
      'Lalamove / Grab (same-day)', 'Other',
    ]);
    expect(COURIERS[COURIERS.length - 1]).toBe(OTHER_COURIER);
  });

  it('records the name typed after Other, never the word Other', () => {
    expect(courierName('J&T Express', 'ignored')).toBe('J&T Express');
    expect(courierName(OTHER_COURIER, '  Entrego ')).toBe('Entrego');
    expect(courierName(OTHER_COURIER, '   ')).toBe('');
  });
});

describe('the words', () => {
  it('reads the Receive by column as Pick up, or Delivery and the city', () => {
    expect(receiveByLabel('pickup', null)).toBe('Pick up');
    expect(receiveByLabel(undefined, undefined)).toBe('Pick up');
    expect(receiveByLabel('delivery', { city: 'City of Naga' })).toBe('Delivery · City of Naga');
    expect(receiveByLabel('delivery', null)).toBe('Delivery');
  });

  it('names every delivery status, and shows an unknown one as sent rather than failing', () => {
    expect(deliveryStatusLabel('requested')).toBe('Delivery requested');
    expect(deliveryStatusLabel('out-for-delivery')).toBe('Out for delivery');
    expect(deliveryStatusLabel('delivered')).toBe('Delivered, awaiting confirmation');
    expect(deliveryStatusLabel('received')).toBe('Received by the applicant');
    expect(deliveryStatusLabel('closed')).toBe('Closed by the office');
    expect(deliveryStatusLabel('returned')).toBe('Returned by the courier');
    expect(deliveryStatusLabel('lost-in-transit')).toBe('lost-in-transit');
    expect(deliveryStatusTone('out-for-delivery')).toBe('out-for-delivery');
    expect(deliveryStatusTone('lost-in-transit')).toBe('neutral');
  });

  it('gives System Logs the office\'s words for each delivery act', () => {
    expect(describeAuditAction('delivery.requested')).toBe('Delivery requested');
    expect(describeAuditAction('delivery.pickup-chosen')).toBe('Pick-up chosen');
    expect(describeAuditAction('delivery.dispatched')).toBe('Sent by courier');
    expect(describeAuditAction('delivery.delivered')).toBe('Delivered by courier');
    expect(describeAuditAction('delivery.received')).toBe('Receipt confirmed by applicant');
    expect(describeAuditAction('delivery.closed')).toBe('Delivery closed by office');
    expect(describeAuditAction('delivery.returned')).toBe('Returned by courier');
    expect(Object.keys(DELIVERY_AUDIT_LABELS)).toHaveLength(7);
  });
});

describe('an address the courier can use', () => {
  it('takes a complete one', () => {
    expect(addressProblem(address)).toBeNull();
    expect(addressProblem({ ...address, recipientMobile: '0917 123 4567' })).toBeNull();
    expect(addressProblem({ ...address, recipientMobile: '+639171234567', postalCode: '4400' })).toBeNull();
  });

  it('refuses what the server refuses, in its words', () => {
    expect(addressProblem({ ...address, recipientName: 'J' })).toBe('Give the name of whoever will receive the permit.');
    expect(addressProblem({ ...address, recipientMobile: '0917123' }))
      .toBe('Give a mobile number the courier can call (09XXXXXXXXX).');
    expect(addressProblem({ ...address, addressLine: 'P2' })).toBe('Give the house number and street, or the purok.');
    expect(addressProblem({ ...address, province: ' ' })).toBe('Give the barangay, city or municipality, and province.');
    expect(addressProblem({ ...address, postalCode: '471' })).toBe('A Philippine ZIP code is four digits.');
  });

  it('starts from the account\'s mobile in the form the courier form takes', () => {
    expect(localMobile('+63 917 123 4567')).toBe('09171234567');
    expect(localMobile('09171234567')).toBe('09171234567');
    expect(localMobile('9171234567')).toBe('09171234567');
    expect(localMobile(null)).toBe('');
  });

  it('sends the optional two only when given, and the mobile without spaces', () => {
    const draft = { ...emptyAddressDraft(), ...address, recipientMobile: '0917-123-4567', landmark: '  ' };
    expect(addressFromDraft(draft)).toEqual({ ...address, recipientMobile: '09171234567' });
  });
});

describe('when a delivery may be closed unconfirmed', () => {
  const delivered = { status: 'delivered' as const, closableFrom: '2026-11-10' };

  it('waits until closableFrom, and says until when', () => {
    const before = closeState(delivered, '2026-11-09');
    expect(before).toEqual({ applies: true, canClose: false, message: `The applicant has until ${formatDay('2026-11-10')} to confirm.` });
    expect(before.message).toContain('Nov 10, 2026');
  });

  it('is allowed on closableFrom and after', () => {
    expect(closeState(delivered, '2026-11-10').canClose).toBe(true);
    expect(closeState(delivered, '2026-12-01').canClose).toBe(true);
  });

  it('does not apply before the courier delivered it, or to a pick-up', () => {
    expect(closeState({ status: 'out-for-delivery', closableFrom: null }, '2026-12-01').applies).toBe(false);
    expect(closeState(null, '2026-12-01').applies).toBe(false);
  });

  it('judges the day by the Philippine calendar, not the browser\'s', () => {
    // 16:30 UTC on the 9th is already the 10th in the Philippines (UTC+8).
    expect(manilaToday(new Date('2026-11-09T16:30:00Z'))).toBe('2026-11-10');
    expect(manilaToday(new Date('2026-11-09T15:59:00Z'))).toBe('2026-11-09');
  });
});

describe('which acts a delivery allows', () => {
  it('sends a generated permit the applicant asked to have delivered, prepared or not', () => {
    expect(canDispatch('Permit Generated', { status: 'requested' })).toBe(true);
    expect(canDispatch('Ready for Release', { status: 'requested' })).toBe(true);
    expect(canDispatch('Ready for Release', { status: 'returned' })).toBe(true);
    expect(canDispatch('Ready for Release', null)).toBe(false);
    expect(canDispatch('Approved', { status: 'requested' })).toBe(false);
    expect(canDispatch('Out for Delivery', { status: 'out-for-delivery' })).toBe(false);
  });

  it('lets how it is received change until the permit is with the courier', () => {
    expect(canChangeReceiveBy('Under Evaluation', null)).toBe(true);
    expect(canChangeReceiveBy('Ready for Release', { status: 'requested' })).toBe(true);
    expect(canChangeReceiveBy('Ready for Release', { status: 'returned' })).toBe(true);
    expect(canChangeReceiveBy('Out for Delivery', { status: 'out-for-delivery' })).toBe(false);
    expect(canChangeReceiveBy('Completed', null)).toBe(false);
  });
});

describe('the delivery timeline', () => {
  it('lists what has happened, oldest first, with the courier and the tracking number', () => {
    const entries = deliveryTimeline(view({
      status: 'delivered', courier: 'LBC Express', trackingNumber: '1234 5678 90', sentOn: '2026-11-03',
      deliveredOn: '2026-11-05', proofReference: 'POD 55012', closableFrom: '2026-11-12',
    }));
    expect(entries.map((e) => e.label)).toEqual(['Delivery requested', 'Sent by courier', 'Delivered by courier']);
    expect(entries[1].detail).toBe('LBC Express · Tracking no. 1234 5678 90');
    expect(entries[2].detail).toBe('Proof of delivery: POD 55012');
  });

  it('ends with the applicant\'s confirmation, the office\'s close, or the return', () => {
    expect(deliveryTimeline(view({ sentOn: '2026-11-03', receivedAt: '2026-11-06T02:00:00Z' })).at(-1)?.label)
      .toBe('Receipt confirmed by applicant');
    expect(deliveryTimeline(view({ closedAt: '2026-11-13T02:00:00Z', closeNote: 'POD signed' })).at(-1)?.detail)
      .toBe('POD signed');
    expect(deliveryTimeline(view({ returnedAt: '2026-11-06T02:00:00Z', returnReason: 'Nobody home' })).at(-1)?.label)
      .toBe('Returned by courier');
  });
});
