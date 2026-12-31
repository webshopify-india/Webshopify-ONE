import { Module } from '@nestjs/common';
import { CounterModule } from '../counter/counter.module';
import { RescueService } from './rescue.service';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

@Module({ imports: [CounterModule], controllers: [SalesController], providers: [SalesService, RescueService] })
export class SalesModule {}
