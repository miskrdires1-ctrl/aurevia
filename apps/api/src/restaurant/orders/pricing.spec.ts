import { BadRequestException, ConflictException } from '@nestjs/common';
import { MenuItemForPricing, modifiersText, priceLines } from './pricing';

function makeItem(overrides: Partial<MenuItemForPricing> = {}): MenuItemForPricing {
  return {
    id: 'item-1',
    name: 'Doro Wat',
    sku: 'DORO',
    basePriceMinor: 45_000,
    taxRateBps: null,
    prepMinutes: 25,
    isActive: true,
    isAvailable: true,
    deletedAt: null,
    category: { id: 'cat-1', name: 'Mains', stationId: 'station-kitchen' },
    variants: [],
    modifierGroups: [],
    ...overrides,
  };
}

function mapOf(...items: MenuItemForPricing[]): Map<string, MenuItemForPricing> {
  return new Map(items.map((i) => [i.id, i]));
}

const sizeGroup = (overrides: Partial<MenuItemForPricing['modifierGroups'][number]['group']> = {}): MenuItemForPricing['modifierGroups'][number] => ({
  sortOrder: 0,
  group: {
    id: 'grp-size',
    name: 'Size',
    selectionType: 'SINGLE',
    isRequired: true,
    minSelections: 1,
    maxSelections: 1,
    isActive: true,
    modifiers: [
      { id: 'mod-reg', name: 'Regular', priceDeltaMinor: 0, isDefault: true, isActive: true, sortOrder: 0 },
      { id: 'mod-large', name: 'Large', priceDeltaMinor: 5_000, isDefault: false, isActive: true, sortOrder: 1 },
      { id: 'mod-old', name: 'Old', priceDeltaMinor: 9_999, isDefault: false, isActive: false, sortOrder: 2 },
    ],
    ...overrides,
  },
});

describe('server-side order pricing', () => {
  it('prices a plain item from the menu and falls back to the tenant tax rate', () => {
    const [line] = priceLines([{ menuItemId: 'item-1', quantity: 2 }], mapOf(makeItem()), 1500);
    expect(line.unitPriceMinor).toBe(45_000);
    expect(line.lineSubtotalMinor).toBe(90_000);
    expect(line.taxRateBps).toBe(1500);
    expect(line.stationId).toBe('station-kitchen');
    expect(line.modifiersTotalMinor).toBe(0);
  });

  it('prefers the item tax override over the tenant default', () => {
    const [line] = priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(makeItem({ taxRateBps: 0 })), 1500);
    expect(line.taxRateBps).toBe(0);
  });

  it('uses a variant explicit price or base + delta', () => {
    const item = makeItem({
      variants: [
        { id: 'v-small', name: 'Small', priceMinor: 38_000, priceDeltaMinor: 0, isDefault: false, isActive: true, sortOrder: 0 },
        { id: 'v-large', name: 'Large', priceMinor: null, priceDeltaMinor: 12_000, isDefault: false, isActive: true, sortOrder: 1 },
      ],
    });
    const [small] = priceLines([{ menuItemId: 'item-1', quantity: 1, variantId: 'v-small' }], mapOf(item), 1500);
    expect(small.unitPriceMinor).toBe(38_000);
    expect(small.variantNameSnapshot).toBe('Small');
    const [large] = priceLines([{ menuItemId: 'item-1', quantity: 1, variantId: 'v-large' }], mapOf(item), 1500);
    expect(large.unitPriceMinor).toBe(57_000);
  });

  it('requires an explicit choice when several variants exist without a default', () => {
    const item = makeItem({
      variants: [
        { id: 'v1', name: 'Small', priceMinor: 38_000, priceDeltaMinor: 0, isDefault: false, isActive: true, sortOrder: 0 },
        { id: 'v2', name: 'Large', priceMinor: 55_000, priceDeltaMinor: 0, isDefault: false, isActive: true, sortOrder: 1 },
      ],
    });
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(item), 1500)).toThrow(/choose an option/i);
  });

  it('auto-selects a default variant or the only active variant', () => {
    const withDefault = makeItem({
      variants: [
        { id: 'v1', name: 'Small', priceMinor: 38_000, priceDeltaMinor: 0, isDefault: false, isActive: true, sortOrder: 0 },
        { id: 'v2', name: 'Large', priceMinor: 55_000, priceDeltaMinor: 0, isDefault: true, isActive: true, sortOrder: 1 },
        { id: 'v3', name: 'Hidden', priceMinor: 1, priceDeltaMinor: 0, isDefault: false, isActive: false, sortOrder: 2 },
      ],
    });
    expect(priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(withDefault), 1500)[0].unitPriceMinor).toBe(55_000);

    const single = makeItem({
      variants: [
        { id: 'v1', name: 'Only', priceMinor: 40_000, priceDeltaMinor: 0, isDefault: false, isActive: true, sortOrder: 0 },
        { id: 'v2', name: 'Hidden', priceMinor: 1, priceDeltaMinor: 0, isDefault: false, isActive: false, sortOrder: 1 },
      ],
    });
    expect(priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(single), 1500)[0].variantNameSnapshot).toBe('Only');
  });

  it('rejects unknown or inactive variants', () => {
    const item = makeItem({
      variants: [{ id: 'v1', name: 'Small', priceMinor: 38_000, priceDeltaMinor: 0, isDefault: true, isActive: true, sortOrder: 0 }],
    });
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, variantId: 'nope' }], mapOf(item), 1500)).toThrow(BadRequestException);
  });

  it('enforces single-select required modifier groups and adds deltas', () => {
    const item = makeItem({ modifierGroups: [sizeGroup()] });
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(item), 1500)).toThrow(/choose at least 1/i);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['mod-reg', 'mod-large'] }], mapOf(item), 1500)).toThrow(/only one option/i);

    const [line] = priceLines([{ menuItemId: 'item-1', quantity: 3, modifierIds: ['mod-large'] }], mapOf(item), 1500);
    expect(line.modifiersTotalMinor).toBe(5_000);
    expect(line.unitPriceMinor).toBe(45_000);
    expect(line.lineSubtotalMinor).toBe((45_000 + 5_000) * 3);
    expect(line.modifiersSnapshot).toEqual([{ modifierId: 'mod-large', groupId: 'grp-size', groupName: 'Size', name: 'Large', priceDeltaMinor: 5_000 }]);
    expect(modifiersText(line.modifiersSnapshot)).toBe('Large');
  });

  it('rejects hidden modifiers, duplicates and modifiers from other groups', () => {
    const item = makeItem({ modifierGroups: [sizeGroup()] });
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['mod-old'] }], mapOf(item), 1500)).toThrow(/not offered/i);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['mod-reg', 'mod-reg'] }], mapOf(item), 1500)).toThrow(/duplicate/i);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['mod-unknown'] }], mapOf(item), 1500)).toThrow(/not offered/i);
  });

  it('enforces min/max on multi-select groups', () => {
    const extras = sizeGroup({
      id: 'grp-extra',
      name: 'Extras',
      selectionType: 'MULTIPLE',
      isRequired: false,
      minSelections: 2,
      maxSelections: 2,
      modifiers: [
        { id: 'e1', name: 'Cheese', priceDeltaMinor: 1_500, isDefault: false, isActive: true, sortOrder: 0 },
        { id: 'e2', name: 'Egg', priceDeltaMinor: 1_000, isDefault: false, isActive: true, sortOrder: 1 },
        { id: 'e3', name: 'Chili', priceDeltaMinor: 500, isDefault: false, isActive: true, sortOrder: 2 },
      ],
    });
    const item = makeItem({ modifierGroups: [extras] });
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['e1'] }], mapOf(item), 1500)).toThrow(/at least 2/i);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['e1', 'e2', 'e3'] }], mapOf(item), 1500)).toThrow(/at most 2/i);
    const [line] = priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['e3', 'e1'] }], mapOf(item), 1500);
    expect(line.modifiersTotalMinor).toBe(2_000);
    expect(line.modifiersSnapshot.map((m) => m.name)).toEqual(['Cheese', 'Chili']);
  });

  it('ignores inactive modifier groups entirely', () => {
    const item = makeItem({ modifierGroups: [sizeGroup({ isActive: false })] });
    const [line] = priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(item), 1500);
    expect(line.modifiersSnapshot).toEqual([]);
  });

  it('rejects unavailable, inactive, deleted and unknown items', () => {
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(makeItem({ isAvailable: false })), 1500)).toThrow(ConflictException);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(makeItem({ isActive: false })), 1500)).toThrow(BadRequestException);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1 }], mapOf(makeItem({ deletedAt: new Date() })), 1500)).toThrow(BadRequestException);
    expect(() => priceLines([{ menuItemId: 'ghost', quantity: 1 }], mapOf(makeItem()), 1500)).toThrow(BadRequestException);
  });

  it('rejects invalid quantities, empty line lists and negative prices', () => {
    const item = makeItem();
    expect(() => priceLines([], mapOf(item), 1500)).toThrow(BadRequestException);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 0 }], mapOf(item), 1500)).toThrow(BadRequestException);
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1.5 }], mapOf(item), 1500)).toThrow(BadRequestException);
    const negative = makeItem({ modifierGroups: [sizeGroup({ isRequired: false, minSelections: 0, modifiers: [{ id: 'm', name: 'Discount', priceDeltaMinor: -50_000, isDefault: false, isActive: true, sortOrder: 0 }] })] });
    expect(() => priceLines([{ menuItemId: 'item-1', quantity: 1, modifierIds: ['m'] }], mapOf(negative), 1500)).toThrow(/negative price/i);
  });

  it('never trusts a price sent by the client (only item ids / options are read)', () => {
    const payload = { menuItemId: 'item-1', quantity: 1, unitPriceMinor: 1, lineSubtotalMinor: 1 } as unknown as Parameters<typeof priceLines>[0][number];
    const [line] = priceLines([payload], mapOf(makeItem()), 1500);
    expect(line.unitPriceMinor).toBe(45_000);
    expect(line.lineSubtotalMinor).toBe(45_000);
  });
});
