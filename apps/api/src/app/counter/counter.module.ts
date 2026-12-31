import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { BillsService } from './bills.service';
import { CounterController } from './counter.controller';
import { CounterService } from './counter.service';
import { KadanService } from './kadan.service';
import { RescueKey } from './rescue-key';

@Module({ imports: [InventoryModule], controllers: [CounterController], providers: [CounterService, BillsService, KadanService, RescueKey], exports: [BillsService, RescueKey] })
export class CounterModule {}
