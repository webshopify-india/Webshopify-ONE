import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { BillsService } from './bills.service';
import { CounterController } from './counter.controller';
import { CounterService } from './counter.service';

@Module({ imports: [InventoryModule], controllers: [CounterController], providers: [CounterService, BillsService] })
export class CounterModule {}
