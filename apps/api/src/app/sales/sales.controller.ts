import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { RescueService } from './rescue.service';
import { SalesService } from './sales.service';

/** Bills are made at the counters and only read here (ADR-027). */
@Controller('sales')
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly rescue: RescueService,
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

  @Get('bills/:id')
  bill(@Param('id') id: string) {
    return this.sales.bill(requireTenant(), id);
  }
}
