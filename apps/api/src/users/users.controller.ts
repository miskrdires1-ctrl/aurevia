import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import {
  AssignRolesDto,
  CreateUserDto,
  ListUsersQueryDto,
  ResetPasswordDto,
  UpdateRolePermissionsDto,
  UpdateUserDto,
} from './dto/user.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'List staff users of the current business' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListUsersQueryDto) {
    return this.users.list(tenantId, query);
  }

  @Get(':id')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'Get a staff user' })
  get(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.get(tenantId, id);
  }

  @Post()
  @RequirePermissions('users:create')
  @ApiOperation({ summary: 'Create a staff user with roles' })
  create(@CurrentTenant() tenantId: string, @Body() dto: CreateUserDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.users.create(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch(':id')
  @RequirePermissions('users:update')
  @ApiOperation({ summary: 'Update or suspend a staff user' })
  update(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.users.update(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Put(':id/roles')
  @RequirePermissions('users:assign_role')
  @ApiOperation({ summary: 'Replace the roles assigned to a staff user' })
  assignRoles(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignRolesDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.users.assignRoles(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/reset-password')
  @RequirePermissions('users:update')
  @ApiOperation({ summary: 'Reset a staff user password and revoke their sessions' })
  resetPassword(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.users.resetPassword(tenantId, id, dto.newPassword, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

@ApiTags('roles')
@ApiBearerAuth()
@Controller('roles')
export class RolesController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('roles:read')
  @ApiOperation({ summary: 'List roles with permissions and user counts' })
  list(@CurrentTenant() tenantId: string) {
    return this.users.listRoles(tenantId);
  }

  @Patch(':id/permissions')
  @RequirePermissions('roles:manage')
  @ApiOperation({ summary: 'Replace the permissions of a tenant role' })
  updatePermissions(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRolePermissionsDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.users.updateRolePermissions(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}
