// Money helpers. All amounts are integer minor units (1 ETB = 100 santim). Never floats.

export function assertMinor(value: number, label = 'amount'): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer in minor units`);
  }
}

/** Multiply minor units by a rational rate expressed in basis points (1% = 100 bps), rounding half up. */
export function applyBps(minor: number, bps: number): number {
  if (!Number.isSafeInteger(minor) || minor < 0) throw new Error('minor must be a non-negative integer');
  if (!Number.isInteger(bps) || bps < 0) throw new Error('bps must be a non-negative integer');
  return Math.floor((minor * bps + 5000) / 10000);
}

export interface CartLineInput {
  unitPriceMinor: number;
  quantity: number;
  taxRateBps: number;
}

export interface CartTotals {
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
}

/**
 * Server-side order/bill recalculation.
 * - subtotal = sum(unitPrice * qty)
 * - discount is a flat minor amount capped to subtotal
 * - service charge = bps applied on (subtotal - discount)
 * - tax is computed per line proportionally to its share after discount and service,
 *   using the line's own taxRateBps (menu item override or tenant default)
 * - total = subtotal - discount + service + tax
 */
export function calculateTotals(
  lines: CartLineInput[],
  opts: { discountMinor?: number; serviceChargeBps?: number; fallbackTaxRateBps?: number } = {},
): CartTotals {
  return calculateTotalsDetailed(lines, opts).totals;
}

/**
 * Same as calculateTotals but also returns the tax allocated to each line (same order as `lines`).
 * The per-line taxes always sum to `totals.taxMinor` (the last line absorbs rounding).
 */
export function calculateTotalsDetailed(
  lines: CartLineInput[],
  opts: { discountMinor?: number; serviceChargeBps?: number; fallbackTaxRateBps?: number } = {},
): { totals: CartTotals; lineTaxes: number[] } {
  const subtotalMinor = lines.reduce((sum, l) => {
    assertMinor(l.unitPriceMinor, 'unitPriceMinor');
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) throw new Error('quantity must be a positive integer');
    return sum + l.unitPriceMinor * l.quantity;
  }, 0);
  const discountMinor = Math.min(Math.max(opts.discountMinor ?? 0, 0), subtotalMinor);
  const serviceChargeBps = opts.serviceChargeBps ?? 0;
  const serviceChargeMinor = applyBps(subtotalMinor - discountMinor, serviceChargeBps);

  const lineTaxes: number[] = lines.map(() => 0);
  let taxMinor = 0;
  if (subtotalMinor > 0) {
    const netBase = subtotalMinor - discountMinor + serviceChargeMinor;
    let allocated = 0;
    const lastIndex = lines.length - 1;
    lines.forEach((line, idx) => {
      const rate = line.taxRateBps ?? opts.fallbackTaxRateBps ?? 0;
      const lineBase = line.unitPriceMinor * line.quantity;
      let base: number;
      if (idx === lastIndex) {
        base = netBase - allocated;
      } else {
        base = Math.floor((netBase * lineBase) / subtotalMinor);
        allocated += base;
      }
      const tax = applyBps(base, rate);
      lineTaxes[idx] = tax;
      taxMinor += tax;
    });
  }

  return {
    totals: {
      subtotalMinor,
      discountMinor,
      serviceChargeMinor,
      taxMinor,
      totalMinor: subtotalMinor - discountMinor + serviceChargeMinor + taxMinor,
    },
    lineTaxes,
  };
}

/** Formats minor units for display, e.g. 123450 -> "1,234.50 ETB". */
export function formatMinor(minor: number, currency = 'ETB'): string {
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}.${frac} ${currency}`;
}
