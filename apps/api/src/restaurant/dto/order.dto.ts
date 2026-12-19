import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'] as const;
export const ORDER_TYPES = ['DINE_IN', 'ROOM_SERVICE', 'TAKEAWAY'] as const;

export class OrderLineDto {
  @IsUUID()
  menuItemId: string;

  @IsInt()
  @Min(1)
  @Max(99)
  quantity: number;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('4', { each: true })
  modifierIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(240)
  specialInstructions?: string;
}

export class CreateOrderDto {
  @IsUUID()
  branchId: string;

  @IsOptional()
  @IsUUID()
  tableId?: string;

  @IsOptional()
  @IsIn(ORDER_TYPES)
  type?: (typeof ORDER_TYPES)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  guestCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsUUID()
  waiterId?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(100)
  idempotencyKey?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items: OrderLineDto[];
}

export class ListOrdersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  /** Comma-separated list of statuses, e.g. `PENDING,CONFIRMED`. */
  @IsOptional()
  @Matches(/^[A-Z_]+(,[A-Z_]+)*$/, { message: 'status must be a comma-separated list of statuses' })
  status?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  active?: string;

  @IsOptional()
  @IsUUID()
  tableId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  to?: string;
}

export class UpdateOrderStatusDto {
  @IsIn(ORDER_STATUSES)
  status: (typeof ORDER_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(240)
  note?: string;
}

export class ListTicketsQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsUUID()
  stationId?: string;

  /** Comma-separated list of ticket statuses. Defaults to the active queue. */
  @IsOptional()
  @Matches(/^[A-Z_]+(,[A-Z_]+)*$/, { message: 'status must be a comma-separated list of statuses' })
  status?: string;
}

export class UpdateTicketStatusDto {
  @IsIn(['QUEUED', 'PREPARING', 'READY', 'COMPLETED'])
  status: 'QUEUED' | 'PREPARING' | 'READY' | 'COMPLETED';
}

export class UpdateTicketDto {
  @IsIn(['NORMAL', 'HIGH', 'URGENT'])
  priority: 'NORMAL' | 'HIGH' | 'URGENT';
}

export class GuestCreateOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  guestName?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  guestCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items: OrderLineDto[];
}

export class GuestServiceRequestDto {
  @IsIn(['CALL_WAITER', 'REQUEST_BILL', 'ASSISTANCE', 'FEEDBACK', 'ROOM_SERVICE'])
  type: 'CALL_WAITER' | 'REQUEST_BILL' | 'ASSISTANCE' | 'FEEDBACK' | 'ROOM_SERVICE';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;
}

export class ListServiceRequestsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsIn(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CLOSED'])
  status?: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED';

  @IsOptional()
  @IsIn(['CALL_WAITER', 'REQUEST_BILL', 'ASSISTANCE', 'FEEDBACK', 'ROOM_SERVICE'])
  type?: 'CALL_WAITER' | 'REQUEST_BILL' | 'ASSISTANCE' | 'FEEDBACK' | 'ROOM_SERVICE';
}

export class UpdateServiceRequestDto {
  @IsIn(['ACKNOWLEDGED', 'RESOLVED', 'CLOSED'])
  status: 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED';
}
