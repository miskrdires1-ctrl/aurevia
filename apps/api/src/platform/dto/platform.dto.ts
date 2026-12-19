import { IsIn } from 'class-validator';

export class UpdateTenantStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'ARCHIVED'])
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
}
