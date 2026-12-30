import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockCountsService } from './stock-counts.service';
import { TransfersService } from './transfers.service';

@Module({
  controllers: [InventoryController],
  providers: [InventoryService, StockCountsService, TransfersService],
  exports: [InventoryService],
})
export class InventoryModule {}
