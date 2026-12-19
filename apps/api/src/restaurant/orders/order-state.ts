import { BadRequestException } from '@nestjs/common';
import { KitchenTicketStatus, OrderStatus } from '@prisma/client';

/** Forward-only lifecycle of an order. Cancellation is allowed before the food is served. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
  SERVED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const ACTIVE_ORDER_STATUSES: OrderStatus[] = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'SERVED'];

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransitionOrder(from, to)) {
    throw new BadRequestException(`An order in status ${from} cannot be moved to ${to}`);
  }
}

export const TICKET_TRANSITIONS: Record<KitchenTicketStatus, KitchenTicketStatus[]> = {
  QUEUED: ['PREPARING', 'READY', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransitionTicket(from: KitchenTicketStatus, to: KitchenTicketStatus): boolean {
  return TICKET_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTicketTransition(from: KitchenTicketStatus, to: KitchenTicketStatus): void {
  if (!canTransitionTicket(from, to)) {
    throw new BadRequestException(`A kitchen ticket in status ${from} cannot be moved to ${to}`);
  }
}
