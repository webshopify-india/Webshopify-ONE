import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { BillsService } from './bills.service';
import { CounterController } from './counter.controller';
import { CounterService } from './counter.service';
import { KadanService } from './kadan.service';
import { RescueKey } from './rescue-key';
import { ReturnsService } from './returns.service';

@Module({ imports: [InventoryModule], controllers: [CounterController], providers: [ReturnsService, CounterService, BillsService, KadanService, RescueKey], exports: [BillsService, RescueKey] })
export class CounterModule {}
