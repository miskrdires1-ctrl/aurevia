import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { BranchesService } from './branches.service';
import { CreateBranchDto, UpdateBranchDto } from './dto/branch.dto';

@ApiTags('branches')
@ApiBearerAuth()
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  @RequirePermissions('branches:read')
  @ApiOperation({ summary: 'List branches of the current business' })
  list(@CurrentTenant() tenantId: string) {
    return this.branches.list(tenantId);
  }

  @Post()
  @RequirePermissions('branches:create')
  @ApiOperation({ summary: 'Create a branch' })
  create(@CurrentTenant() tenantId: string, @Body() dto: CreateBranchDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.branches.create(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch(':id')
  @RequirePermissions('branches:update')
  @ApiOperation({ summary: 'Update a branch' })
  update(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.branches.update(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete(':id')
  @RequirePermissions('branches:delete')
  @ApiOperation({ summary: 'Archive a branch (soft delete)' })
  remove(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.branches.remove(tenantId, id, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}
