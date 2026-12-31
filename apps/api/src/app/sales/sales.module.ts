import { Module } from '@nestjs/common';
import { CounterModule } from '../counter/counter.module';
import { RescueService } from './rescue.service';
import { SheetService } from './sheet.service';
import { SalesController, SharedController } from './sales.controller';
import { SalesService } from './sales.service';

@Module({ imports: [CounterModule], controllers: [SalesController, SharedController], providers: [SalesService, RescueService, SheetService] })
export class SalesModule {}
