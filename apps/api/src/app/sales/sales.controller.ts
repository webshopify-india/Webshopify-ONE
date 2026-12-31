import { Controller, Get, Param, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { SalesService } from './sales.service';

/** Bills are made at the counters and only read here (ADR-027). */
@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get('bills')
  bills(@Query('branchId') branchId?: string, @Query('day') day?: string, @Query('number') number?: string, @Query('before') before?: string) {
    return this.sales.day(requireTenant(), { branchId, day, number, before });
  }

  @Get('bills/:id')
  bill(@Param('id') id: string) {
    return this.sales.bill(requireTenant(), id);
  }
}
