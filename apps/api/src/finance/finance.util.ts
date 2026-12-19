import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

export interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

export function pad6(n: number): string {
  return String(n).padStart(6, '0');
}

/** Serialize tenant-scoped sequence/number allocation inside the current transaction. */
export async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/** Parse a YYYY-MM-DD string into the UTC start of that day. Rejects impossible dates (e.g. 2026-02-31). */
export function parseDay(value: string, field: string): { day: string; start: Date; end: Date } {
  const start = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`${field} must be a valid date in YYYY-MM-DD format`);
  }
  const end = new Date(`${value}T23:59:59.999Z`);
  return { day: value, start, end };
}

export function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export interface DateRange {
  from: Date;
  to: Date;
  fromDay: string;
  toDay: string;
  days: string[];
}

/**
 * Resolve an inclusive UTC day range.
 * Defaults: no bounds -> today only; only `from` -> from..today; only `to` -> to..to.
 */
export function resolveDateRange(from?: string, to?: string, opts: { maxDays?: number } = {}): DateRange {
  const today = dayKey(new Date());
  const toDay = to ?? today;
  const fromDay = from ?? toDay;
  const a = parseDay(fromDay, 'from');
  const b = parseDay(toDay, 'to');
  if (a.start.getTime() > b.start.getTime()) throw new BadRequestException('from must be on or before to');
  const dayMs = 86_400_000;
  const count = Math.round((b.start.getTime() - a.start.getTime()) / dayMs) + 1;
  const maxDays = opts.maxDays ?? 366;
  if (count > maxDays) throw new BadRequestException(`Date range cannot exceed ${maxDays} days`);
  const days: string[] = [];
  for (let i = 0; i < count; i += 1) days.push(dayKey(new Date(a.start.getTime() + i * dayMs)));
  return { from: a.start, to: b.end, fromDay, toDay, days };
}

/** Build a Prisma date filter from an optional YYYY-MM-DD range on a DateTime column. */
export function dateFilter(from?: string, to?: string, field = 'from'): { gte?: Date; lte?: Date } | undefined {
  const f: { gte?: Date; lte?: Date } = {};
  if (from) f.gte = parseDay(from, field).start;
  if (to) f.lte = parseDay(to, 'to').end;
  if (from && to && f.gte!.getTime() > f.lte!.getTime()) throw new BadRequestException('from must be on or before to');
  return Object.keys(f).length ? f : undefined;
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}
