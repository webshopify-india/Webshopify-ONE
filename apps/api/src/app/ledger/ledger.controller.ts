import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { LedgerService } from './ledger.service';

type Fields = Record<string, unknown>;

/** What is written by hand in the day book. The day book itself and profit and loss are read from the engine (ADR-060). */
@Controller('ledger')
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Post('expenses')
  @HttpCode(201)
  spend(@Body() body: Fields | undefined) {
    return this.ledger.spend(requireTenant(), body ?? {});
  }

  @Post('expenses/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: Fields | undefined) {
    return this.ledger.cancel(requireTenant(), id, body ?? {});
  }

  /** Money of a drawer that is no expense. */
  @Post('moves/set-aside')
  @HttpCode(200)
  setAside(@Body() body: Fields | undefined) {
    return this.ledger.setAside(requireTenant(), body ?? {});
  }
}
