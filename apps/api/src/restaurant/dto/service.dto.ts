import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export const TABLE_STATUSES = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING', 'OUT_OF_SERVICE'] as const;

export class CreateTableDto {
  @IsUUID()
  branchId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @Matches(/^[A-Za-z0-9_-]{1,20}$/, { message: 'code must be 1-20 characters: letters, digits, - or _' })
  code: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  capacity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  zone?: string;

  @IsOptional()
  @IsUUID()
  outletId?: string;
}

export class UpdateTableDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,20}$/, { message: 'code must be 1-20 characters: letters, digits, - or _' })
  code?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  capacity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  zone?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateTableStatusDto {
  @IsIn(TABLE_STATUSES)
  status: (typeof TABLE_STATUSES)[number];
}

export class CreateWaiterAssignmentDto {
  @IsUUID()
  branchId: string;

  @IsUUID()
  waiterId: string;

  @IsOptional()
  @IsUUID()
  tableId?: string;

  @IsOptional()
  @IsUUID()
  orderId?: string;
}

export class CreateQrCodeDto {
  @IsOptional()
  @IsUUID()
  tableId?: string;

  @IsOptional()
  @IsUUID()
  roomId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string;

  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

export class ListQrCodesQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsUUID()
  tableId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  includeRevoked?: string;
}

export class CreateStationDto {
  @IsUUID()
  branchId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @Matches(/^[A-Za-z0-9_-]{1,20}$/, { message: 'code must be 1-20 characters: letters, digits, - or _' })
  code: string;
}

export class UpdateStationDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
