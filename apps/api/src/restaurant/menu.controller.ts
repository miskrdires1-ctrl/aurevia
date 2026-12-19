import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import {
  CreateCategoryDto,
  CreateItemDto,
  CreateMenuDto,
  CreateModifierGroupDto,
  CreateVariantDto,
  SetItemModifierGroupsDto,
  UpdateCategoryDto,
  UpdateItemDto,
  UpdateMenuDto,
  UpdateModifierGroupDto,
  UpdateVariantDto,
} from './dto/menu.dto';
import { MenuService } from './menu.service';

@ApiTags('menu')
@ApiBearerAuth()
@Controller('menu')
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  @RequirePermissions('menu:read')
  @ApiQuery({ name: 'branchId', required: false })
  @ApiOperation({ summary: 'Full menu tree (menus → categories → items, variants, modifier groups)' })
  tree(@CurrentTenant() tenantId: string, @Query('branchId') branchId?: string) {
    return this.menu.tree(tenantId, branchId || undefined);
  }

  @Post()
  @RequirePermissions('menu:create')
  @ApiOperation({ summary: 'Create a menu for a branch' })
  createMenu(@CurrentTenant() tenantId: string, @Body() dto: CreateMenuDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.createMenu(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('menus/:id')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Update a menu' })
  updateMenu(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMenuDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.updateMenu(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete('menus/:id')
  @RequirePermissions('menu:delete')
  @ApiOperation({ summary: 'Delete a menu (soft delete)' })
  deleteMenu(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.deleteMenu(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post('categories')
  @RequirePermissions('menu:create')
  @ApiOperation({ summary: 'Create a category' })
  createCategory(@CurrentTenant() tenantId: string, @Body() dto: CreateCategoryDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.createCategory(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('categories/:id')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Update a category' })
  updateCategory(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.updateCategory(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete('categories/:id')
  @RequirePermissions('menu:delete')
  @ApiOperation({ summary: 'Delete an empty category (soft delete)' })
  deleteCategory(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.deleteCategory(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post('items')
  @RequirePermissions('menu:create')
  @ApiOperation({ summary: 'Create a menu item with optional variants and modifier groups' })
  createItem(@CurrentTenant() tenantId: string, @Body() dto: CreateItemDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.createItem(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('items/:id')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Update a menu item' })
  updateItem(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateItemDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.updateItem(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete('items/:id')
  @RequirePermissions('menu:delete')
  @ApiOperation({ summary: 'Delete a menu item (soft delete)' })
  deleteItem(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.deleteItem(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Put('items/:id/modifier-groups')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Replace the modifier groups linked to an item' })
  setItemModifierGroups(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetItemModifierGroupsDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.setItemModifierGroups(tenantId, id, dto.groupIds, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post('items/:id/variants')
  @RequirePermissions('menu:create')
  @ApiOperation({ summary: 'Add a variant to an item' })
  createVariant(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateVariantDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.createVariant(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('variants/:id')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Update a variant' })
  updateVariant(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVariantDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.updateVariant(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete('variants/:id')
  @RequirePermissions('menu:delete')
  @ApiOperation({ summary: 'Delete a variant' })
  deleteVariant(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.deleteVariant(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get('modifier-groups')
  @RequirePermissions('menu:read')
  @ApiOperation({ summary: 'List modifier groups' })
  listModifierGroups(@CurrentTenant() tenantId: string) {
    return this.menu.listModifierGroups(tenantId);
  }

  @Post('modifier-groups')
  @RequirePermissions('menu:create')
  @ApiOperation({ summary: 'Create a modifier group' })
  createModifierGroup(@CurrentTenant() tenantId: string, @Body() dto: CreateModifierGroupDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.createModifierGroup(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('modifier-groups/:id')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Update a modifier group' })
  updateModifierGroup(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateModifierGroupDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.updateModifierGroup(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete('modifier-groups/:id')
  @RequirePermissions('menu:delete')
  @ApiOperation({ summary: 'Delete a modifier group' })
  deleteModifierGroup(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.menu.deleteModifierGroup(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}
