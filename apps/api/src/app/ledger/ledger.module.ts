import { Module } from '@nestjs/common';
import { LedgerController } from './ledger.controller';
import { LedgerService } from './ledger.service';
import { ProfitService } from './profit.service';

@Module({ controllers: [LedgerController], providers: [LedgerService, ProfitService] })
export class LedgerModule {}
