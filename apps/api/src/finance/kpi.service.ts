import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { ReportQueryDto } from './dto/finance.dto';
import { resolveDateRange } from './finance.util';

const OWNER_ROLE = 'BUSINESS_OWNER';

function minutesBetween(a: Date | null | undefined, b: Date | null | undefined): number | null {
  if (!a || !b) return null;
  return Math.max(0, (b.getTime() - a.getTime()) / 60_000);
}

function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10;
}

function sum(values: number[]): number {
  return values.reduce((s, v) => s + v, 0);
}

function bps(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 10_000);
}

function personName(p: { firstName: string; lastName: string } | null | undefined): string {
  return p ? `${p.firstName} ${p.lastName}`.trim() : 'Unknown';
}

type OrderRow = {
  id: string;
  branchId: string;
  status: string;
  source: string;
  totalMinor: number;
  placedAt: Date;
  confirmedAt: Date | null;
  readyAt: Date | null;
  servedAt: Date | null;
  completedAt: Date | null;
  waiterId: string | null;
  waiter: { id: string; firstName: string; lastName: string } | null;
};

type TicketRow = {
  id: string;
  branchId: string;
  status: string;
  stationId: string;
  createdAt: Date;
  startedAt: Date | null;
  readyAt: Date | null;
  completedAt: Date | null;
  dueAt: Date | null;
  station: { id: string; name: string };
};

type RequestRow = {
  id: string;
  branchId: string;
  status: string;
  amountMinor: number;
  sentAt: Date;
  receivedAt: Date | null;
  proofUploadedAt: Date | null;
  requestedById: string | null;
  receivedById: string | null;
  requestedBy: { id: string; firstName: string; lastName: string } | null;
  receivedBy: { id: string; firstName: string; lastName: string } | null;
};

type FeedbackRow = {
  id: string;
  branchId: string;
  type: string;
  status: string;
  rating: number | null;
  message: string | null;
  guestLabel: string | null;
  createdAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  table: { name: string } | null;
};

export const KPI_DEFINITIONS = {
  range: 'Dates are UTC calendar days on the order placed time (or service request / payment request creation time).',
  ackMinutes: 'Average minutes from order placed to confirmed (accepted by the waiter).',
  prepMinutes: 'Average minutes from order confirmed to ready (kitchen finished all tickets).',
  serveMinutes: 'Average minutes from order ready to served at the table.',
  dineMinutes: 'Average minutes from served to completed (guest finished eating and the bill was settled).',
  totalMinutes: 'Average minutes from order placed to completed.',
  onTimeBps: 'Share of kitchen tickets that became ready before their due time (based on item prep minutes), in basis points.',
  receiveMinutes: 'Average minutes from sending the payment request to the guest until the cashier marked the money received.',
  proofCoverageBps: 'Share of received payment requests that have a transaction proof photo from the waiter, in basis points.',
  collectedMinor: 'Sum of verified payments completed in the range (cash + manually confirmed Telebirr/BOA/CBE/bank + webhook). Taxes included — this is money collected, not profit.',
  netProfit: 'Not shown on this page — see Reports for net sales, expenses and net profit.',
} as const;

@Injectable()
export class KpiService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(tenantId: string, query: ReportQueryDto, user: AuthUser) {
    const isOwner = user.roles.includes(OWNER_ROLE);
    const range = resolveDateRange(query.from, query.to, { maxDays: 366 });
    const branches = await this.prisma.branch.findMany({
      where: { tenantId, deletedAt: null },
      select: { id: true, name: true, code: true },
      orderBy: { createdAt: 'asc' },
    });

    let branchId: string | null;
    if (isOwner) {
      branchId = query.branchId ?? null;
    } else {
      // Managers and staff are scoped to their own branch (from their employee record).
      const employee = await this.prisma.employee.findFirst({ where: { tenantId, userId: user.userId }, select: { branchId: true } });
      branchId = employee?.branchId ?? query.branchId ?? (branches.length === 1 ? branches[0].id : null);
      if (!branchId) throw new BadRequestException('Select a branch to view its KPIs');
    }
    if (branchId && !branches.some((b) => b.id === branchId)) throw new BadRequestException('branchId does not belong to this business');
    const branch = branchId ? branches.find((b) => b.id === branchId)! : null;

    const canOrders = user.permissions.includes('orders:read');
    const canPayments = user.permissions.includes('payments:read');
    const branchWhere = branchId ? { branchId } : {};
    const window = { gte: range.from, lte: range.to };
    const now = new Date();

    const [orders, tickets, requests, serviceRequests, payments] = await Promise.all([
      canOrders
        ? this.prisma.order.findMany({
            where: { tenantId, ...branchWhere, placedAt: window },
            select: {
              id: true,
              branchId: true,
              status: true,
              source: true,
              totalMinor: true,
              placedAt: true,
              confirmedAt: true,
              readyAt: true,
              servedAt: true,
              completedAt: true,
              waiterId: true,
              waiter: { select: { id: true, firstName: true, lastName: true } },
            },
          })
        : Promise.resolve([] as OrderRow[]),
      canOrders
        ? this.prisma.kitchenTicket.findMany({
            where: { tenantId, ...branchWhere, createdAt: window },
            select: {
              id: true,
              branchId: true,
              status: true,
              stationId: true,
              createdAt: true,
              startedAt: true,
              readyAt: true,
              completedAt: true,
              dueAt: true,
              station: { select: { id: true, name: true } },
            },
          })
        : Promise.resolve([] as TicketRow[]),
      canPayments
        ? this.prisma.paymentRequest.findMany({
            where: { tenantId, ...branchWhere, createdAt: window },
            select: {
              id: true,
              branchId: true,
              status: true,
              amountMinor: true,
              sentAt: true,
              receivedAt: true,
              proofUploadedAt: true,
              requestedById: true,
              receivedById: true,
              requestedBy: { select: { id: true, firstName: true, lastName: true } },
              receivedBy: { select: { id: true, firstName: true, lastName: true } },
            },
          })
        : Promise.resolve([] as RequestRow[]),
      canOrders
        ? this.prisma.serviceRequest.findMany({
            where: { tenantId, ...branchWhere, createdAt: window },
            select: {
              id: true,
              branchId: true,
              type: true,
              status: true,
              rating: true,
              message: true,
              guestLabel: true,
              createdAt: true,
              acknowledgedAt: true,
              resolvedAt: true,
              table: { select: { name: true } },
            },
          })
        : Promise.resolve([] as FeedbackRow[]),
      canPayments
        ? this.prisma.payment.findMany({
            where: { tenantId, ...branchWhere, status: { in: ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, verifiedAt: window },
            select: { id: true, branchId: true, methodKind: true, amountMinor: true },
          })
        : Promise.resolve([] as Array<{ id: string; branchId: string; methodKind: string; amountMinor: number }>),
    ]);

    // ── Orders ───────────────────────────────────────────────────────────────
    const byStatus: Record<string, number> = {};
    for (const o of orders) byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    const completed = orders.filter((o) => o.status === 'COMPLETED');
    const orderTimings = {
      ackMinutes: avg(orders.map((o) => minutesBetween(o.placedAt, o.confirmedAt)).filter((v): v is number => v !== null)),
      prepMinutes: avg(orders.map((o) => minutesBetween(o.confirmedAt, o.readyAt)).filter((v): v is number => v !== null)),
      serveMinutes: avg(orders.map((o) => minutesBetween(o.readyAt, o.servedAt)).filter((v): v is number => v !== null)),
      dineMinutes: avg(orders.map((o) => minutesBetween(o.servedAt, o.completedAt)).filter((v): v is number => v !== null)),
      totalMinutes: avg(orders.map((o) => minutesBetween(o.placedAt, o.completedAt)).filter((v): v is number => v !== null)),
    };

    // ── Waiters ──────────────────────────────────────────────────────────────
    const waiterMap = new Map<string, { waiterId: string; waiterName: string; servedOrders: number; completedOrders: number; serveMinutes: number[]; dineMinutes: number[] }>();
    for (const o of orders) {
      if (!o.waiterId) continue;
      const entry = waiterMap.get(o.waiterId) ?? { waiterId: o.waiterId, waiterName: personName(o.waiter), servedOrders: 0, completedOrders: 0, serveMinutes: [], dineMinutes: [] };
      if (o.servedAt) {
        entry.servedOrders += 1;
        const serve = minutesBetween(o.readyAt, o.servedAt);
        if (serve !== null) entry.serveMinutes.push(serve);
      }
      if (o.completedAt) {
        entry.completedOrders += 1;
        const dine = minutesBetween(o.servedAt, o.completedAt);
        if (dine !== null) entry.dineMinutes.push(dine);
      }
      waiterMap.set(o.waiterId, entry);
    }
    const waiters = [...waiterMap.values()]
      .map((w) => ({
        waiterId: w.waiterId,
        waiterName: w.waiterName,
        servedOrders: w.servedOrders,
        completedOrders: w.completedOrders,
        avgServeMinutes: avg(w.serveMinutes),
        avgDineMinutes: avg(w.dineMinutes),
      }))
      .sort((a, b) => b.servedOrders - a.servedOrders);

    // ── Kitchen ──────────────────────────────────────────────────────────────
    const ticketStatus: Record<string, number> = {};
    for (const t of tickets) ticketStatus[t.status] = (ticketStatus[t.status] ?? 0) + 1;
    const readyTickets = tickets.filter((t) => t.readyAt);
    const withDue = readyTickets.filter((t) => t.dueAt);
    const onTime = withDue.filter((t) => t.readyAt!.getTime() <= t.dueAt!.getTime()).length;
    const stationMap = new Map<string, { stationId: string; stationName: string; tickets: number; ready: number; prepMinutes: number[]; withDue: number; onTime: number }>();
    for (const t of tickets) {
      const entry = stationMap.get(t.stationId) ?? { stationId: t.stationId, stationName: t.station.name, tickets: 0, ready: 0, prepMinutes: [], withDue: 0, onTime: 0 };
      entry.tickets += 1;
      const prep = minutesBetween(t.createdAt, t.readyAt ?? t.completedAt);
      if (t.readyAt || t.completedAt) {
        entry.ready += 1;
        if (prep !== null) entry.prepMinutes.push(prep);
      }
      if (t.readyAt && t.dueAt) {
        entry.withDue += 1;
        if (t.readyAt.getTime() <= t.dueAt.getTime()) entry.onTime += 1;
      }
      stationMap.set(t.stationId, entry);
    }
    const kitchen = {
      tickets: tickets.length,
      byStatus: ticketStatus,
      active: tickets.filter((t) => t.status === 'QUEUED' || t.status === 'PREPARING').length,
      overdueNow: tickets.filter((t) => (t.status === 'QUEUED' || t.status === 'PREPARING') && t.dueAt && t.dueAt.getTime() < now.getTime()).length,
      avgStartMinutes: avg(tickets.map((t) => minutesBetween(t.createdAt, t.startedAt)).filter((v): v is number => v !== null)),
      avgPrepMinutes: avg(tickets.map((t) => minutesBetween(t.createdAt, t.readyAt ?? t.completedAt)).filter((v): v is number => v !== null)),
      onTimeBps: bps(onTime, withDue.length),
      onTimeTickets: onTime,
      ticketsWithDue: withDue.length,
      byStation: [...stationMap.values()]
        .map((s) => ({
          stationId: s.stationId,
          stationName: s.stationName,
          tickets: s.tickets,
          ready: s.ready,
          avgPrepMinutes: avg(s.prepMinutes),
          onTimeBps: bps(s.onTime, s.withDue),
        }))
        .sort((a, b) => b.tickets - a.tickets),
    };

    // ── Guest payment requests & collections ─────────────────────────────────
    const requestStatus: Record<string, number> = {};
    for (const r of requests) requestStatus[r.status] = (requestStatus[r.status] ?? 0) + 1;
    const receivedRequests = requests.filter((r) => r.status === 'RECEIVED' || r.status === 'COMPLETED');
    const proofRequests = receivedRequests.filter((r) => r.proofUploadedAt);
    const cashierMap = new Map<string, { userId: string; name: string; sentCount: number; receivedCount: number; receivedMinor: number; receiveMinutes: number[] }>();
    const cashier = (id: string | null, person: { id: string; firstName: string; lastName: string } | null) => {
      if (!id) return null;
      const entry = cashierMap.get(id) ?? { userId: id, name: personName(person), sentCount: 0, receivedCount: 0, receivedMinor: 0, receiveMinutes: [] };
      cashierMap.set(id, entry);
      return entry;
    };
    for (const r of requests) {
      const rq = cashier(r.requestedById, r.requestedBy);
      if (rq) rq.sentCount += 1;
      const rc = cashier(r.receivedById, r.receivedBy);
      if (rc && (r.status === 'RECEIVED' || r.status === 'COMPLETED')) {
        rc.receivedCount += 1;
        rc.receivedMinor += r.amountMinor;
        const m = minutesBetween(r.sentAt, r.receivedAt);
        if (m !== null) rc.receiveMinutes.push(m);
      }
    }
    const paymentRequests = {
      total: requests.length,
      byStatus: requestStatus,
      sent: requests.filter((r) => r.status === 'SENT' || r.status === 'PROOF_SUBMITTED').length,
      received: receivedRequests.length,
      awaitingProof: requests.filter((r) => r.status === 'RECEIVED').length,
      completed: requests.filter((r) => r.status === 'COMPLETED').length,
      cancelled: requests.filter((r) => r.status === 'CANCELLED').length,
      proofUploaded: proofRequests.length,
      proofCoverageBps: bps(proofRequests.length, receivedRequests.length),
      receivedMinor: sum(receivedRequests.map((r) => r.amountMinor)),
      avgReceiveMinutes: avg(receivedRequests.map((r) => minutesBetween(r.sentAt, r.receivedAt)).filter((v): v is number => v !== null)),
      avgProofMinutes: avg(proofRequests.map((r) => minutesBetween(r.receivedAt ?? r.sentAt, r.proofUploadedAt)).filter((v): v is number => v !== null)),
      cashiers: [...cashierMap.values()]
        .map((c) => ({ userId: c.userId, name: c.name, sentCount: c.sentCount, receivedCount: c.receivedCount, receivedMinor: c.receivedMinor, avgReceiveMinutes: avg(c.receiveMinutes) }))
        .sort((a, b) => b.receivedMinor - a.receivedMinor),
    };
    const methodMap = new Map<string, { methodKind: string; count: number; amountMinor: number }>();
    for (const p of payments) {
      const entry = methodMap.get(p.methodKind) ?? { methodKind: p.methodKind, count: 0, amountMinor: 0 };
      entry.count += 1;
      entry.amountMinor += p.amountMinor;
      methodMap.set(p.methodKind, entry);
    }
    const collections = {
      paymentsCount: payments.length,
      collectedMinor: sum(payments.map((p) => p.amountMinor)),
      byMethod: [...methodMap.values()].sort((a, b) => b.amountMinor - a.amountMinor),
    };

    // ── Service requests & guest feedback ────────────────────────────────────
    const requestTypes: Record<string, number> = {};
    for (const s of serviceRequests) requestTypes[s.type] = (requestTypes[s.type] ?? 0) + 1;
    const feedback = serviceRequests.filter((s) => s.type === 'FEEDBACK');
    const rated = feedback.filter((f) => typeof f.rating === 'number');
    const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    for (const f of rated) distribution[String(f.rating)] = (distribution[String(f.rating)] ?? 0) + 1;
    const service = {
      total: serviceRequests.length,
      open: serviceRequests.filter((s) => s.status === 'OPEN').length,
      byType: requestTypes,
      avgAcknowledgeMinutes: avg(serviceRequests.map((s) => minutesBetween(s.createdAt, s.acknowledgedAt)).filter((v): v is number => v !== null)),
      avgResolveMinutes: avg(serviceRequests.map((s) => minutesBetween(s.createdAt, s.resolvedAt)).filter((v): v is number => v !== null)),
      feedback: {
        count: feedback.length,
        avgRating: rated.length ? Math.round((sum(rated.map((f) => f.rating as number)) / rated.length) * 100) / 100 : null,
        distribution,
        comments: feedback
          .slice()
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, 12)
          .map((f) => ({
            id: f.id,
            rating: f.rating,
            message: f.message,
            guestLabel: f.table?.name ?? f.guestLabel ?? 'Guest',
            status: f.status,
            createdAt: f.createdAt.toISOString(),
          })),
      },
    };

    // ── Per-branch breakdown (owner, when no branch filter is applied) ───────
    const byBranch = (branchId ? branches.filter((b) => b.id === branchId) : branches).map((b) => {
      const bo = orders.filter((o) => o.branchId === b.id);
      const bf = feedback.filter((f) => f.branchId === b.id && typeof f.rating === 'number');
      const br = receivedRequests.filter((r) => r.branchId === b.id);
      return {
        branchId: b.id,
        branchName: b.name,
        ordersPlaced: bo.length,
        ordersCompleted: bo.filter((o) => o.status === 'COMPLETED').length,
        avgTotalMinutes: avg(bo.map((o) => minutesBetween(o.placedAt, o.completedAt)).filter((v): v is number => v !== null)),
        feedbackCount: bf.length,
        avgRating: bf.length ? Math.round((sum(bf.map((f) => f.rating as number)) / bf.length) * 100) / 100 : null,
        paymentRequestsReceived: br.length,
        paymentRequestsReceivedMinor: sum(br.map((r) => r.amountMinor)),
      };
    });

    return {
      range: { from: range.fromDay, to: range.toDay, days: range.days.length },
      scope: {
        role: isOwner ? 'OWNER' : 'MANAGER',
        seesAllBranches: isOwner && !branchId,
        branchId,
        branchName: branch?.name ?? null,
        branchLimit: isOwner ? null : branchId,
        branches: isOwner ? branches : branch ? [branch] : [],
        sections: {
          orders: canOrders,
          kitchen: canOrders,
          waiters: canOrders,
          service: canOrders,
          payments: canPayments,
        },
      },
      orders: canOrders
        ? {
            placed: orders.length,
            completed: completed.length,
            cancelled: byStatus.CANCELLED ?? 0,
            active: orders.filter((o) => ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'SERVED'].includes(o.status)).length,
            guestQrOrders: orders.filter((o) => o.source === 'GUEST_QR').length,
            byStatus,
            timings: orderTimings,
            avgTicketMinor: completed.length ? Math.round(sum(completed.map((o) => o.totalMinor)) / completed.length) : null,
            billedMinor: sum(completed.map((o) => o.totalMinor)),
          }
        : null,
      waiters: canOrders ? waiters : null,
      kitchen: canOrders ? kitchen : null,
      service: canOrders ? service : null,
      paymentRequests: canPayments ? paymentRequests : null,
      collections: canPayments ? collections : null,
      byBranch,
      definitions: KPI_DEFINITIONS,
    };
  }
}
