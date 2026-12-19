import { applyBps, calculateTotals, calculateTotalsDetailed, formatMinor, assertMinor } from './money';

describe('money helpers (integer minor units)', () => {
  describe('applyBps', () => {
    it('applies 15% to 10,000 santim = 1,500 santim', () => {
      expect(applyBps(10_000, 1500)).toBe(1_500);
    });
    it('rounds half up without floating point drift', () => {
      // 333 * 1500 bps = 49.95 -> 50
      expect(applyBps(333, 1500)).toBe(50);
      // 0.5 rounds up: 1 * 5000 bps = 0.5 -> 1
      expect(applyBps(1, 5000)).toBe(1);
      // 0.4999 rounds down: 1 * 4999 bps -> 0
      expect(applyBps(1, 4999)).toBe(0);
    });
    it('handles large values exactly (no overflow into float imprecision)', () => {
      expect(applyBps(9_007_199_254_740, 1000)).toBe(900_719_925_474);
    });
    it('rejects negative or non-integer input', () => {
      expect(() => applyBps(-1, 100)).toThrow();
      expect(() => applyBps(10.5, 100)).toThrow();
      expect(() => applyBps(100, -1)).toThrow();
      expect(() => applyBps(100, 1.5)).toThrow();
    });
  });

  describe('calculateTotals', () => {
    it('computes subtotal, service, tax and total', () => {
      const totals = calculateTotals(
        [
          { unitPriceMinor: 12_000, quantity: 2, taxRateBps: 1500 },
          { unitPriceMinor: 3_500, quantity: 1, taxRateBps: 1500 },
        ],
        { serviceChargeBps: 1000 },
      );
      // subtotal 27,500; service 10% = 2,750; net base 30,250; tax 15% = 4,538 (4537.5 half up)
      expect(totals.subtotalMinor).toBe(27_500);
      expect(totals.serviceChargeMinor).toBe(2_750);
      expect(totals.taxMinor).toBe(4_538);
      expect(totals.totalMinor).toBe(27_500 + 2_750 + 4_538);
    });

    it('caps the discount at the subtotal', () => {
      const totals = calculateTotals([{ unitPriceMinor: 1_000, quantity: 1, taxRateBps: 0 }], { discountMinor: 5_000 });
      expect(totals.discountMinor).toBe(1_000);
      expect(totals.totalMinor).toBe(0);
    });

    it('applies mixed tax rates per line without losing santim', () => {
      const totals = calculateTotals(
        [
          { unitPriceMinor: 1_000, quantity: 1, taxRateBps: 1500 },
          { unitPriceMinor: 1_000, quantity: 1, taxRateBps: 0 },
        ],
        { discountMinor: 200 },
      );
      // net base = 1,800; line1 share 900 -> tax 135; line2 gets remainder 900 -> tax 0
      expect(totals.taxMinor).toBe(135);
      expect(totals.totalMinor).toBe(1_800 + 135);
    });

    it('uses fallback tax rate when a line has none', () => {
      const totals = calculateTotals([{ unitPriceMinor: 10_000, quantity: 1, taxRateBps: undefined as unknown as number }], {
        fallbackTaxRateBps: 1500,
      });
      expect(totals.taxMinor).toBe(1_500);
    });

    it('returns zeros for an empty cart', () => {
      expect(calculateTotals([])).toEqual({ subtotalMinor: 0, discountMinor: 0, serviceChargeMinor: 0, taxMinor: 0, totalMinor: 0 });
    });

    it('rejects non-integer quantities and negative prices', () => {
      expect(() => calculateTotals([{ unitPriceMinor: 100, quantity: 1.5, taxRateBps: 0 }])).toThrow();
      expect(() => calculateTotals([{ unitPriceMinor: 100, quantity: 0, taxRateBps: 0 }])).toThrow();
      expect(() => calculateTotals([{ unitPriceMinor: -100, quantity: 1, taxRateBps: 0 }])).toThrow();
    });

    it('allocates rounding remainder to the last line so shares always sum to the base', () => {
      const totals = calculateTotals(
        [
          { unitPriceMinor: 333, quantity: 1, taxRateBps: 1500 },
          { unitPriceMinor: 333, quantity: 1, taxRateBps: 1500 },
          { unitPriceMinor: 334, quantity: 1, taxRateBps: 1500 },
        ],
        { discountMinor: 0 },
      );
      // shares: floor(1000*333/1000)=333, 333, last=334; taxes round half up: 50 + 50 + 50 = 150
      expect(totals.taxMinor).toBe(150);
    });
  });

  describe('calculateTotalsDetailed (per-line tax allocation)', () => {
    it('returns one tax share per line and they sum exactly to the total tax', () => {
      const { totals, lineTaxes } = calculateTotalsDetailed(
        [
          { unitPriceMinor: 10_000, quantity: 1, taxRateBps: 1500 },
          { unitPriceMinor: 2_000, quantity: 3, taxRateBps: 0 },
          { unitPriceMinor: 4_500, quantity: 1, taxRateBps: 1500 },
        ],
        { serviceChargeBps: 0 },
      );
      expect(lineTaxes).toHaveLength(3);
      expect(lineTaxes[1]).toBe(0);
      expect(lineTaxes.reduce((a, b) => a + b, 0)).toBe(totals.taxMinor);
      expect(totals.taxMinor).toBe(calculateTotals(
        [
          { unitPriceMinor: 10_000, quantity: 1, taxRateBps: 1500 },
          { unitPriceMinor: 2_000, quantity: 3, taxRateBps: 0 },
          { unitPriceMinor: 4_500, quantity: 1, taxRateBps: 1500 },
        ],
        { serviceChargeBps: 0 },
      ).taxMinor);
    });

    it('gives the rounding remainder to the last line', () => {
      const { totals, lineTaxes } = calculateTotalsDetailed(
        [
          { unitPriceMinor: 333, quantity: 1, taxRateBps: 1500 },
          { unitPriceMinor: 333, quantity: 1, taxRateBps: 1500 },
          { unitPriceMinor: 334, quantity: 1, taxRateBps: 1500 },
        ],
        {},
      );
      expect(totals.taxMinor).toBe(150);
      expect(lineTaxes).toEqual([50, 50, 50]);
      expect(lineTaxes.reduce((a, b) => a + b, 0)).toBe(totals.taxMinor);
    });

    it('applies discount and service charge to the taxed base', () => {
      const { totals, lineTaxes } = calculateTotalsDetailed([{ unitPriceMinor: 10_000, quantity: 1, taxRateBps: 1500 }], {
        discountMinor: 1_000,
        serviceChargeBps: 1000,
      });
      // base 10,000 - 1,000 = 9,000; service 10% = 900; taxable base = 9,900; tax 15% = 1,485
      expect(totals.serviceChargeMinor).toBe(900);
      expect(totals.taxMinor).toBe(1_485);
      expect(lineTaxes).toEqual([1_485]);
    });

    it('returns zero taxes for an empty cart', () => {
      const { totals, lineTaxes } = calculateTotalsDetailed([], { fallbackTaxRateBps: 1500 });
      expect(lineTaxes).toEqual([]);
      expect(totals.totalMinor).toBe(0);
    });
  });

  describe('formatMinor', () => {
    it('formats with thousands separators and two decimals', () => {
      expect(formatMinor(123_450)).toBe('1,234.50 ETB');
      expect(formatMinor(5)).toBe('0.05 ETB');
      expect(formatMinor(-1_000)).toBe('-10.00 ETB');
      expect(formatMinor(100, 'USD')).toBe('1.00 USD');
    });
  });

  describe('assertMinor', () => {
    it('rejects floats and negatives', () => {
      expect(() => assertMinor(1.1)).toThrow();
      expect(() => assertMinor(-5)).toThrow();
      expect(() => assertMinor(999)).not.toThrow();
    });
  });
});
