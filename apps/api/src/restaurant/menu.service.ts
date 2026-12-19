import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCategoryDto,
  CreateItemDto,
  CreateMenuDto,
  CreateModifierGroupDto,
  CreateVariantDto,
  ModifierDto,
  UpdateCategoryDto,
  UpdateItemDto,
  UpdateMenuDto,
  UpdateModifierGroupDto,
  UpdateVariantDto,
} from './dto/menu.dto';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

const ITEM_INCLUDE = {
  variants: { orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }] },
  modifierGroups: {
    orderBy: { sortOrder: 'asc' as const },
    include: { group: { include: { modifiers: { orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }] } } } },
  },
};

@Injectable()
export class MenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Menu tree ────────────────────────────────────────────────────────────
  async tree(tenantId: string, branchId?: string) {
    return this.prisma.menu.findMany({
      where: { tenantId, deletedAt: null, ...(branchId ? { branchId } : {}) },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      include: {
        branch: { select: { id: true, name: true } },
        categories: {
          where: { deletedAt: null },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          include: {
            station: { select: { id: true, name: true, code: true } },
            items: {
              where: { deletedAt: null },
              orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
              include: ITEM_INCLUDE,
            },
          },
        },
      },
    });
  }

  // ── Menus ────────────────────────────────────────────────────────────────
  async createMenu(tenantId: string, dto: CreateMenuDto, actorId: string, meta: Meta) {
    const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId, deletedAt: null } });
    if (!branch) throw new NotFoundException('Branch not found');
    const existingCount = await this.prisma.menu.count({ where: { tenantId, branchId: dto.branchId, deletedAt: null } });
    const makeDefault = dto.isDefault === true || existingCount === 0;

    const menu = await this.prisma.$transaction(async (tx) => {
      if (makeDefault) {
        await tx.menu.updateMany({ where: { tenantId, branchId: dto.branchId, isDefault: true }, data: { isDefault: false } });
      }
      return tx.menu.create({
        data: {
          tenantId,
          branchId: dto.branchId,
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          isDefault: makeDefault,
        },
      });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.created', entityType: 'Menu', entityId: menu.id, after: { name: menu.name, branchId: menu.branchId }, ...meta });
    return menu;
  }

  async updateMenu(tenantId: string, id: string, dto: UpdateMenuDto, actorId: string, meta: Meta) {
    const existing = await this.prisma.menu.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Menu not found');
    const menu = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault === true) {
        await tx.menu.updateMany({ where: { tenantId, branchId: existing.branchId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      }
      return tx.menu.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          description: dto.description === undefined ? undefined : dto.description.trim() || null,
          isDefault: dto.isDefault,
          isActive: dto.isActive,
        },
      });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.updated', entityType: 'Menu', entityId: id, before: { name: existing.name, isDefault: existing.isDefault, isActive: existing.isActive }, after: { name: menu.name, isDefault: menu.isDefault, isActive: menu.isActive }, ...meta });
    return menu;
  }

  async deleteMenu(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.menu.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Menu not found');
    await this.prisma.menu.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, isDefault: false } });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.deleted', entityType: 'Menu', entityId: id, before: { name: existing.name }, ...meta });
    return { success: true };
  }

  // ── Categories ───────────────────────────────────────────────────────────
  async createCategory(tenantId: string, dto: CreateCategoryDto, actorId: string, meta: Meta) {
    const menu = await this.prisma.menu.findFirst({ where: { id: dto.menuId, tenantId, deletedAt: null } });
    if (!menu) throw new NotFoundException('Menu not found');
    if (dto.stationId) await this.assertStation(tenantId, dto.stationId);
    const category = await this.prisma.menuCategory.create({
      data: {
        tenantId,
        menuId: dto.menuId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        stationId: dto.stationId ?? null,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.category_created', entityType: 'MenuCategory', entityId: category.id, after: { name: category.name, menuId: category.menuId }, ...meta });
    return category;
  }

  async updateCategory(tenantId: string, id: string, dto: UpdateCategoryDto, actorId: string, meta: Meta) {
    const existing = await this.prisma.menuCategory.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Category not found');
    if (dto.stationId) await this.assertStation(tenantId, dto.stationId);
    const category = await this.prisma.menuCategory.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description === undefined ? undefined : dto.description.trim() || null,
        stationId: dto.stationId === undefined ? undefined : dto.stationId,
        sortOrder: dto.sortOrder,
        isActive: dto.isActive,
      },
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.category_updated', entityType: 'MenuCategory', entityId: id, before: { name: existing.name, isActive: existing.isActive }, after: { name: category.name, isActive: category.isActive }, ...meta });
    return category;
  }

  async deleteCategory(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.menuCategory.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Category not found');
    const items = await this.prisma.menuItem.count({ where: { categoryId: id, tenantId, deletedAt: null } });
    if (items > 0) throw new ConflictException(`Move or delete the ${items} item(s) in this category first`);
    await this.prisma.menuCategory.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.category_deleted', entityType: 'MenuCategory', entityId: id, before: { name: existing.name }, ...meta });
    return { success: true };
  }

  // ── Items ────────────────────────────────────────────────────────────────
  async createItem(tenantId: string, dto: CreateItemDto, actorId: string, meta: Meta) {
    const category = await this.prisma.menuCategory.findFirst({ where: { id: dto.categoryId, tenantId, deletedAt: null } });
    if (!category) throw new NotFoundException('Category not found');
    const groupIds = [...new Set(dto.modifierGroupIds ?? [])];
    if (groupIds.length) await this.assertModifierGroups(tenantId, groupIds);

    const variants = this.normalizeVariants(dto.variants ?? []);
    const item = await this.prisma.menuItem.create({
      data: {
        tenantId,
        categoryId: dto.categoryId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        imageUrl: dto.imageUrl?.trim() || null,
        sku: dto.sku?.trim() || null,
        basePriceMinor: dto.basePriceMinor,
        taxRateBps: dto.taxRateBps ?? null,
        prepMinutes: dto.prepMinutes ?? null,
        isAvailable: dto.isAvailable ?? true,
        isActive: dto.isActive ?? true,
        dietaryTags: (dto.dietaryTags ?? []).map((t) => t.trim()).filter(Boolean),
        allergens: (dto.allergens ?? []).map((t) => t.trim()).filter(Boolean),
        sortOrder: dto.sortOrder ?? 0,
        variants: variants.length ? { create: variants.map((v) => ({ ...v, tenantId })) } : undefined,
        modifierGroups: groupIds.length ? { create: groupIds.map((groupId, idx) => ({ groupId, sortOrder: idx })) } : undefined,
      },
      include: ITEM_INCLUDE,
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.item_created', entityType: 'MenuItem', entityId: item.id, after: { name: item.name, basePriceMinor: item.basePriceMinor, categoryId: item.categoryId }, ...meta });
    return item;
  }

  async updateItem(tenantId: string, id: string, dto: UpdateItemDto, actorId: string, meta: Meta) {
    const existing = await this.prisma.menuItem.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Menu item not found');
    if (dto.categoryId) {
      const category = await this.prisma.menuCategory.findFirst({ where: { id: dto.categoryId, tenantId, deletedAt: null } });
      if (!category) throw new NotFoundException('Category not found');
    }
    const item = await this.prisma.menuItem.update({
      where: { id },
      data: {
        categoryId: dto.categoryId,
        name: dto.name?.trim(),
        description: dto.description === undefined ? undefined : dto.description.trim() || null,
        imageUrl: dto.imageUrl === undefined ? undefined : dto.imageUrl.trim() || null,
        sku: dto.sku === undefined ? undefined : dto.sku.trim() || null,
        basePriceMinor: dto.basePriceMinor,
        taxRateBps: dto.taxRateBps === undefined ? undefined : dto.taxRateBps,
        prepMinutes: dto.prepMinutes === undefined ? undefined : dto.prepMinutes,
        isAvailable: dto.isAvailable,
        isActive: dto.isActive,
        dietaryTags: dto.dietaryTags ? dto.dietaryTags.map((t) => t.trim()).filter(Boolean) : undefined,
        allergens: dto.allergens ? dto.allergens.map((t) => t.trim()).filter(Boolean) : undefined,
        sortOrder: dto.sortOrder,
      },
      include: ITEM_INCLUDE,
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.item_updated', entityType: 'MenuItem', entityId: id, before: { name: existing.name, basePriceMinor: existing.basePriceMinor, isAvailable: existing.isAvailable, isActive: existing.isActive }, after: { name: item.name, basePriceMinor: item.basePriceMinor, isAvailable: item.isAvailable, isActive: item.isActive }, ...meta });
    return item;
  }

  async deleteItem(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.menuItem.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Menu item not found');
    await this.prisma.menuItem.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, isAvailable: false } });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.item_deleted', entityType: 'MenuItem', entityId: id, before: { name: existing.name }, ...meta });
    return { success: true };
  }

  async setItemModifierGroups(tenantId: string, id: string, groupIds: string[], actorId: string, meta: Meta) {
    const item = await this.prisma.menuItem.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!item) throw new NotFoundException('Menu item not found');
    const unique = [...new Set(groupIds)];
    if (unique.length) await this.assertModifierGroups(tenantId, unique);
    await this.prisma.$transaction(async (tx) => {
      await tx.menuItemModifierGroup.deleteMany({ where: { menuItemId: id } });
      if (unique.length) {
        await tx.menuItemModifierGroup.createMany({ data: unique.map((groupId, idx) => ({ menuItemId: id, groupId, sortOrder: idx })) });
      }
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.item_modifier_groups_set', entityType: 'MenuItem', entityId: id, after: { groupIds: unique }, ...meta });
    return this.prisma.menuItem.findFirstOrThrow({ where: { id }, include: ITEM_INCLUDE });
  }

  // ── Variants ─────────────────────────────────────────────────────────────
  async createVariant(tenantId: string, itemId: string, dto: CreateVariantDto, actorId: string, meta: Meta) {
    const item = await this.prisma.menuItem.findFirst({ where: { id: itemId, tenantId, deletedAt: null } });
    if (!item) throw new NotFoundException('Menu item not found');
    const [variant] = this.normalizeVariants([dto]);
    const created = await this.prisma.$transaction(async (tx) => {
      if (variant.isDefault) await tx.itemVariant.updateMany({ where: { menuItemId: itemId, tenantId }, data: { isDefault: false } });
      return tx.itemVariant.create({ data: { ...variant, tenantId, menuItemId: itemId } });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.variant_created', entityType: 'ItemVariant', entityId: created.id, after: { menuItemId: itemId, name: created.name, priceMinor: created.priceMinor, priceDeltaMinor: created.priceDeltaMinor }, ...meta });
    return created;
  }

  async updateVariant(tenantId: string, id: string, dto: UpdateVariantDto, actorId: string, meta: Meta) {
    const existing = await this.prisma.itemVariant.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Variant not found');
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault === true) {
        await tx.itemVariant.updateMany({ where: { menuItemId: existing.menuItemId, tenantId, id: { not: id } }, data: { isDefault: false } });
      }
      return tx.itemVariant.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          priceMinor: dto.priceMinor === undefined ? undefined : dto.priceMinor,
          priceDeltaMinor: dto.priceDeltaMinor,
          isDefault: dto.isDefault,
          isActive: dto.isActive,
          sortOrder: dto.sortOrder,
        },
      });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.variant_updated', entityType: 'ItemVariant', entityId: id, before: { name: existing.name, priceMinor: existing.priceMinor }, after: { name: updated.name, priceMinor: updated.priceMinor }, ...meta });
    return updated;
  }

  async deleteVariant(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.itemVariant.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Variant not found');
    await this.prisma.itemVariant.delete({ where: { id } });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.variant_deleted', entityType: 'ItemVariant', entityId: id, before: { name: existing.name, menuItemId: existing.menuItemId }, ...meta });
    return { success: true };
  }

  // ── Modifier groups ──────────────────────────────────────────────────────
  async listModifierGroups(tenantId: string) {
    return this.prisma.modifierGroup.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        modifiers: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] },
        _count: { select: { items: true } },
      },
    });
  }

  async createModifierGroup(tenantId: string, dto: CreateModifierGroupDto, actorId: string, meta: Meta) {
    const modifiers = this.normalizeModifiers(dto.modifiers ?? []);
    const max = this.normalizeGroupMax(dto.selectionType, dto.maxSelections, dto.minSelections ?? 0);
    const group = await this.prisma.modifierGroup.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        selectionType: dto.selectionType,
        isRequired: dto.isRequired ?? false,
        minSelections: dto.isRequired ? Math.max(dto.minSelections ?? 0, 1) : (dto.minSelections ?? 0),
        maxSelections: max,
        sortOrder: dto.sortOrder ?? 0,
        modifiers: modifiers.length ? { create: modifiers.map((m) => ({ ...m, tenantId })) } : undefined,
      },
      include: { modifiers: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.modifier_group_created', entityType: 'ModifierGroup', entityId: group.id, after: { name: group.name, selectionType: group.selectionType, modifiers: group.modifiers.length }, ...meta });
    return group;
  }

  async updateModifierGroup(tenantId: string, id: string, dto: UpdateModifierGroupDto, actorId: string, meta: Meta) {
    const existing = await this.prisma.modifierGroup.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Modifier group not found');
    const selectionType = dto.selectionType ?? existing.selectionType;
    const isRequired = dto.isRequired ?? existing.isRequired;
    const minSelections = isRequired ? Math.max(dto.minSelections ?? existing.minSelections, 1) : (dto.minSelections ?? existing.minSelections);
    const maxSelections = this.normalizeGroupMax(selectionType, dto.maxSelections === undefined ? existing.maxSelections : dto.maxSelections, minSelections);
    const modifiers = dto.modifiers ? this.normalizeModifiers(dto.modifiers) : null;

    const group = await this.prisma.$transaction(async (tx) => {
      if (modifiers) {
        await tx.itemModifier.deleteMany({ where: { groupId: id, tenantId } });
        if (modifiers.length) await tx.itemModifier.createMany({ data: modifiers.map((m) => ({ ...m, tenantId, groupId: id })) });
      }
      return tx.modifierGroup.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          selectionType,
          isRequired,
          minSelections,
          maxSelections,
          sortOrder: dto.sortOrder,
          isActive: dto.isActive,
        },
        include: { modifiers: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
      });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.modifier_group_updated', entityType: 'ModifierGroup', entityId: id, before: { name: existing.name, isActive: existing.isActive }, after: { name: group.name, isActive: group.isActive }, ...meta });
    return group;
  }

  async deleteModifierGroup(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.modifierGroup.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Modifier group not found');
    await this.prisma.modifierGroup.delete({ where: { id } });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'menu.modifier_group_deleted', entityType: 'ModifierGroup', entityId: id, before: { name: existing.name }, ...meta });
    return { success: true };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────
  private async assertStation(tenantId: string, stationId: string): Promise<void> {
    const station = await this.prisma.kitchenStation.findFirst({ where: { id: stationId, tenantId } });
    if (!station) throw new BadRequestException('Kitchen station not found');
  }

  private async assertModifierGroups(tenantId: string, groupIds: string[]): Promise<void> {
    const count = await this.prisma.modifierGroup.count({ where: { id: { in: groupIds }, tenantId } });
    if (count !== groupIds.length) throw new BadRequestException('One or more modifier groups were not found');
  }

  private normalizeVariants(input: CreateVariantDto[]): Array<{ name: string; priceMinor: number | null; priceDeltaMinor: number; isDefault: boolean; isActive: boolean; sortOrder: number }> {
    let defaultSeen = false;
    return input.map((v, idx) => {
      const isDefault = Boolean(v.isDefault) && !defaultSeen;
      if (isDefault) defaultSeen = true;
      return {
        name: v.name.trim(),
        priceMinor: v.priceMinor === undefined ? null : v.priceMinor,
        priceDeltaMinor: v.priceDeltaMinor ?? 0,
        isDefault,
        isActive: v.isActive ?? true,
        sortOrder: v.sortOrder ?? idx,
      };
    });
  }

  private normalizeModifiers(input: ModifierDto[]) {
    let defaultSeen = false;
    return input.map((m, idx) => {
      const isDefault = Boolean(m.isDefault) && !defaultSeen;
      if (isDefault) defaultSeen = true;
      return {
        name: m.name.trim(),
        priceDeltaMinor: m.priceDeltaMinor ?? 0,
        isDefault,
        isActive: m.isActive ?? true,
        sortOrder: m.sortOrder ?? idx,
      };
    });
  }

  private normalizeGroupMax(selectionType: 'SINGLE' | 'MULTIPLE', maxSelections: number | null | undefined, minSelections: number): number | null {
    if (selectionType === 'SINGLE') return 1;
    if (minSelections > 1 && (maxSelections ?? 0) < minSelections && maxSelections !== null) {
      throw new BadRequestException('maxSelections must be greater than or equal to minSelections');
    }
    return maxSelections ?? null;
  }
}
