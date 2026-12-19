import { BadRequestException } from '@nestjs/common';
import { ACTIVE_ORDER_STATUSES, assertOrderTransition, assertTicketTransition, canTransitionOrder, canTransitionTicket } from './order-state';

describe('order state machine', () => {
  it('allows the forward kitchen flow and nothing else', () => {
    expect(canTransitionOrder('PENDING', 'CONFIRMED')).toBe(true);
    expect(canTransitionOrder('CONFIRMED', 'PREPARING')).toBe(true);
    expect(canTransitionOrder('PREPARING', 'READY')).toBe(true);
    expect(canTransitionOrder('READY', 'SERVED')).toBe(true);
    expect(canTransitionOrder('SERVED', 'COMPLETED')).toBe(true);
  });

  it('rejects skipping steps and moving backwards', () => {
    expect(canTransitionOrder('PENDING', 'READY')).toBe(false);
    expect(canTransitionOrder('CONFIRMED', 'SERVED')).toBe(false);
    expect(canTransitionOrder('PREPARING', 'CONFIRMED')).toBe(false);
    expect(canTransitionOrder('READY', 'PREPARING')).toBe(false);
    expect(canTransitionOrder('COMPLETED', 'CANCELLED')).toBe(false);
    expect(canTransitionOrder('COMPLETED', 'SERVED')).toBe(false);
    expect(canTransitionOrder('CANCELLED', 'PENDING')).toBe(false);
    expect(() => assertOrderTransition('PENDING', 'READY')).toThrow(BadRequestException);
  });

  it('allows cancellation before serving only', () => {
    expect(canTransitionOrder('PENDING', 'CANCELLED')).toBe(true);
    expect(canTransitionOrder('CONFIRMED', 'CANCELLED')).toBe(true);
    expect(canTransitionOrder('PREPARING', 'CANCELLED')).toBe(true);
    expect(canTransitionOrder('READY', 'CANCELLED')).toBe(true);
    expect(canTransitionOrder('SERVED', 'CANCELLED')).toBe(false);
    expect(canTransitionOrder('COMPLETED', 'CANCELLED')).toBe(false);
  });

  it('never allows a self-transition', () => {
    for (const status of [...ACTIVE_ORDER_STATUSES, 'COMPLETED', 'CANCELLED'] as const) {
      expect(canTransitionOrder(status, status)).toBe(false);
    }
  });

  it('treats PENDING, CONFIRMED, PREPARING, READY and SERVED as active', () => {
    expect(ACTIVE_ORDER_STATUSES).toEqual(['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'SERVED']);
  });

  it('enforces the kitchen ticket flow', () => {
    expect(canTransitionTicket('QUEUED', 'PREPARING')).toBe(true);
    expect(canTransitionTicket('QUEUED', 'READY')).toBe(true);
    expect(canTransitionTicket('PREPARING', 'READY')).toBe(true);
    expect(canTransitionTicket('READY', 'COMPLETED')).toBe(true);
    expect(canTransitionTicket('READY', 'PREPARING')).toBe(false);
    expect(canTransitionTicket('COMPLETED', 'READY')).toBe(false);
    expect(canTransitionTicket('QUEUED', 'COMPLETED')).toBe(false);
    expect(canTransitionTicket('CANCELLED', 'PREPARING')).toBe(false);
    expect(() => assertTicketTransition('QUEUED', 'COMPLETED')).toThrow(BadRequestException);
  });
});
