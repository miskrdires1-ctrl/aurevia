import { Module } from '@nestjs/common';
import { GuestController } from './guest.controller';
import { GuestService } from './guest.service';
import { KitchenController } from './kitchen.controller';
import { KitchenService } from './kitchen.service';
import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { QrController } from './qr.controller';
import { QrService } from './qr.service';
import { ServiceRequestsController } from './service-requests.controller';
import { ServiceRequestsService } from './service-requests.service';
import { TablesController, WaiterAssignmentsController } from './tables.controller';
import { TablesService } from './tables.service';

@Module({
  controllers: [
    MenuController,
    TablesController,
    WaiterAssignmentsController,
    QrController,
    OrdersController,
    KitchenController,
    ServiceRequestsController,
    GuestController,
  ],
  providers: [MenuService, TablesService, QrService, OrdersService, KitchenService, ServiceRequestsService, GuestService],
  exports: [OrdersService],
})
export class RestaurantModule {}
