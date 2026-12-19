import { BadRequestException, ConflictException } from '@nestjs/common';

export interface PricedLineInput {
  menuItemId: string;
  quantity: number;
  variantId?: string;
  modifierIds?: string[];
  specialInstructions?: string;
}

export interface MenuItemForPricing {
  id: string;
  name: string;
  sku: string | null;
  basePriceMinor: number;
  taxRateBps: number | null;
  prepMinutes: number | null;
  isActive: boolean;
  isAvailable: boolean;
  deletedAt: Date | null;
  category: { id: string; name: string; stationId: string | null };
  variants: Array<{ id: string; name: string; priceMinor: number | null; priceDeltaMinor: number; isDefault: boolean; isActive: boolean; sortOrder: number }>;
  modifierGroups: Array<{
    sortOrder: number;
    group: {
      id: string;
      name: string;
      selectionType: 'SINGLE' | 'MULTIPLE';
      isRequired: boolean;
      minSelections: number;
      maxSelections: number | null;
      isActive: boolean;
      modifiers: Array<{ id: string; name: string; priceDeltaMinor: number; isDefault: boolean; isActive: boolean; sortOrder: number }>;
    };
  }>;
}

export interface ModifierSnapshot {
  modifierId: string;
  groupId: string;
  groupName: string;
  name: string;
  priceDeltaMinor: number;
}

export interface PricedLine {
  menuItemId: string;
  nameSnapshot: string;
  skuSnapshot: string | null;
  variantNameSnapshot: string | null;
  /** Base unit price including the variant, excluding modifiers. */
  unitPriceMinor: number;
  quantity: number;
  modifiersSnapshot: ModifierSnapshot[];
  modifiersTotalMinor: number;
  lineSubtotalMinor: number;
  taxRateBps: number;
  specialInstructions: string | null;
  stationId: string | null;
  prepMinutes: number | null;
}

/**
 * Server-side price resolution. The client only chooses WHAT is ordered, never the price:
 * every amount is derived from the tenant's current menu rows.
 */
export function priceLines(lines: PricedLineInput[], itemsById: Map<string, MenuItemForPricing>, tenantTaxRateBps: number): PricedLine[] {
  if (!lines.length) throw new BadRequestException('At least one item is required');
  if (lines.length > 60) throw new BadRequestException('An order can contain at most 60 lines');

  return lines.map((line, idx) => {
    const label = `Line ${idx + 1}`;
    const item = itemsById.get(line.menuItemId);
    if (!item || item.deletedAt || !item.isActive) {
      throw new BadRequestException(`${label}: the selected menu item is not available`);
    }
    if (!item.isAvailable) throw new ConflictException(`"${item.name}" is currently unavailable`);
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99) {
      throw new BadRequestException(`${label}: quantity must be a whole number between 1 and 99`);
    }

    // Variant
    const activeVariants = item.variants.filter((v) => v.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
    let variant: (typeof activeVariants)[number] | undefined;
    if (line.variantId) {
      variant = activeVariants.find((v) => v.id === line.variantId);
      if (!variant) throw new BadRequestException(`${label}: the selected option for "${item.name}" is not available`);
    } else if (activeVariants.length > 0) {
      variant = activeVariants.find((v) => v.isDefault) ?? (activeVariants.length === 1 ? activeVariants[0] : undefined);
      if (!variant) throw new BadRequestException(`${label}: please choose an option for "${item.name}"`);
    }
    const unitPriceMinor = variant ? (variant.priceMinor ?? item.basePriceMinor + variant.priceDeltaMinor) : item.basePriceMinor;
    if (!Number.isSafeInteger(unitPriceMinor) || unitPriceMinor < 0) {
      throw new BadRequestException(`${label}: "${item.name}" has an invalid price configuration`);
    }

    // Modifiers
    const selected = new Set(line.modifierIds ?? []);
    if (selected.size !== (line.modifierIds ?? []).length) {
      throw new BadRequestException(`${label}: duplicate modifiers are not allowed`);
    }
    const groups = item.modifierGroups
      .filter((mg) => mg.group.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((mg) => mg.group);
    const allowedModifierIds = new Map<string, { group: (typeof groups)[number]; mod: (typeof groups)[number]['modifiers'][number] }>();
    for (const group of groups) {
      for (const mod of group.modifiers) {
        if (mod.isActive) allowedModifierIds.set(mod.id, { group, mod });
      }
    }
    const chosenByGroup = new Map<string, Array<{ group: (typeof groups)[number]; mod: (typeof groups)[number]['modifiers'][number] }>>();
    for (const modifierId of selected) {
      const hit = allowedModifierIds.get(modifierId);
      if (!hit) throw new BadRequestException(`${label}: a selected modifier is not offered for "${item.name}"`);
      const list = chosenByGroup.get(hit.group.id) ?? [];
      list.push(hit);
      chosenByGroup.set(hit.group.id, list);
    }
    const modifiersSnapshot: ModifierSnapshot[] = [];
    for (const group of groups) {
      const chosen = chosenByGroup.get(group.id) ?? [];
      const min = group.isRequired ? Math.max(group.minSelections, 1) : group.minSelections;
      const max = group.selectionType === 'SINGLE' ? 1 : group.maxSelections;
      if (chosen.length < min) {
        throw new BadRequestException(`${label}: choose at least ${min} option(s) for "${group.name}" on "${item.name}"`);
      }
      if (max != null && chosen.length > max) {
        throw new BadRequestException(
          group.selectionType === 'SINGLE'
            ? `${label}: only one option can be selected for "${group.name}" on "${item.name}"`
            : `${label}: choose at most ${max} option(s) for "${group.name}" on "${item.name}"`,
        );
      }
      chosen
        .sort((a, b) => a.mod.sortOrder - b.mod.sortOrder)
        .forEach(({ mod }) =>
          modifiersSnapshot.push({
            modifierId: mod.id,
            groupId: group.id,
            groupName: group.name,
            name: mod.name,
            priceDeltaMinor: mod.priceDeltaMinor,
          }),
        );
    }

    const modifiersTotalMinor = modifiersSnapshot.reduce((sum, m) => sum + m.priceDeltaMinor, 0);
    const effectiveUnit = unitPriceMinor + modifiersTotalMinor;
    if (effectiveUnit < 0) throw new BadRequestException(`${label}: "${item.name}" cannot be sold at a negative price`);
    const lineSubtotalMinor = effectiveUnit * line.quantity;

    return {
      menuItemId: item.id,
      nameSnapshot: item.name,
      skuSnapshot: item.sku,
      variantNameSnapshot: variant?.name ?? null,
      unitPriceMinor,
      quantity: line.quantity,
      modifiersSnapshot,
      modifiersTotalMinor,
      lineSubtotalMinor,
      taxRateBps: item.taxRateBps ?? tenantTaxRateBps,
      specialInstructions: line.specialInstructions?.trim() || null,
      stationId: item.category.stationId,
      prepMinutes: item.prepMinutes,
    };
  });
}

export function modifiersText(snapshot: unknown): string | null {
  if (!Array.isArray(snapshot)) return null;
  const names = snapshot
    .map((m) => (m && typeof m === 'object' && 'name' in m ? String((m as { name: unknown }).name) : ''))
    .filter(Boolean);
  return names.length ? names.join(', ') : null;
}
