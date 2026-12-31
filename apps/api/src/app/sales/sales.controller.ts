import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { RescueService } from './rescue.service';
import { SalesService } from './sales.service';
import { SheetService } from './sheet.service';

/** Bills are made at the counters and only read here (ADR-027). */
@Controller('sales')
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly rescue: RescueService,
    private readonly sheets: SheetService,
  ) {}

  /** Lines of a counter's second copy, brought by a person. In a read-only account too, as when the counter sends them. */
  @AllowWhenReadOnly()
  @Post('bills/bring-in')
  @HttpCode(200)
  bringIn(@Body() body: { lines?: unknown } | undefined) {
    return this.rescue.bringIn(requireTenant(), body?.lines);
  }

  @Get('bills')
  bills(@Query('branchId') branchId?: string, @Query('day') day?: string, @Query('number') number?: string, @Query('before') before?: string) {
    return this.sales.day(requireTenant(), { branchId, day, number, before });
  }

  /** Shifts closed on a day, and the bills that belong to none. */
  @Get('shifts')
  shifts(@Query('branchId') branchId?: string, @Query('day') day?: string) {
    return this.sales.shifts(requireTenant(), { branchId, day });
  }

  /** A bill or a credit note on A4. */
  @Get('sheets/:id')
  sheet(@Param('id') id: string, @Query('lang') lang?: string) {
    return this.sheets.sheet(requireTenant(), id, lang);
  }

  /** A link that shows this bill to whoever has it, for as long as the shop says. */
  @Post('bills/:id/share')
  @HttpCode(201)
  share(@Param('id') id: string) {
    return this.sheets.share(requireTenant(), id);
  }

  /** Ends every link to this bill. Also in a read-only account: it takes access away. */
  @AllowWhenReadOnly()
  @Post('bills/:id/unshare')
  @HttpCode(200)
  unshare(@Param('id') id: string) {
    return this.sheets.unshare(requireTenant(), id);
  }

  @Get('bills/:id')
  bill(@Param('id') id: string) {
    return this.sales.bill(requireTenant(), id);
  }
}

/** What a link in a message shows, without signing in. The secret comes in the body, where no log writes it down. */
@Controller('shared')
export class SharedController {
  constructor(private readonly sheets: SheetService) {}

  @Public()
  @AllowWhenReadOnly()
  @Post('bill')
  @HttpCode(200)
  bill(@Body() body: { token?: unknown; lang?: unknown } | undefined) {
    return this.sheets.shared(body?.token, body?.lang);
  }
}
