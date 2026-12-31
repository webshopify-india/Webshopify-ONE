import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { LedgerService } from './ledger.service';
import { ProfitService } from './profit.service';

type Fields = Record<string, unknown>;

@Controller('ledger')
export class LedgerController {
  constructor(
    private readonly ledger: LedgerService,
    private readonly profits: ProfitService,
  ) {}

  /** Sales less cost, losses and expenses of a month. */
  @Get('profit')
  profit(@Query('month') month?: string, @Query('branchId') branchId?: string) {
    return this.profits.report(requireTenant(), { month, branchId });
  }

  @AllowWhenReadOnly()
  @Post('profit/excel')
  @HttpCode(200)
  async profitExcel(@Query('month') month?: string, @Query('branchId') branchId?: string) {
    const { name, file } = await this.profits.workbook(requireTenant(), { month, branchId });
    return { name, base64: file.toString('base64') };
  }

  @Get('day-book')
  dayBook(@Query('day') day?: string, @Query('branchId') branchId?: string) {
    return this.ledger.dayBook(requireTenant(), { day, branchId });
  }

  /** A month as an Excel file. A POST, as it is written down who took it; also in a read-only account. */
  @AllowWhenReadOnly()
  @Post('day-book/excel')
  @HttpCode(200)
  async excel(@Query('month') month?: string, @Query('branchId') branchId?: string) {
    const { name, file } = await this.ledger.workbook(requireTenant(), { month, branchId });
    return { name, base64: file.toString('base64') };
  }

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
