import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { InventoryService } from './inventory.service';
import { StockCountsService } from './stock-counts.service';

/** Stock: on-hand levels, the ledger of an item, its batches first-expiring first, the expiry list, manual entries, low-stock and negative-stock lists. */
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly counts: StockCountsService,
  ) {}

  @Get('levels')
  levels(@Query('branchId') branchId?: string, @Query('q') q?: string) {
    return this.inventory.levels(requireTenant(), branchId || undefined, q);
  }

  @Get('movements')
  movements(@Query('variantId') variantId: string, @Query('branchId') branchId?: string, @Query('limit') limit?: string, @Query('batchId') batchId?: string) {
    return this.inventory.movements(requireTenant(), variantId ?? '', branchId || undefined, limit ? Number(limit) : undefined, batchId || undefined);
  }

  /** One item's stock by batch, first-expiring first; with `qty`, which batches that quantity should come from (AC-INV-004). */
  @Get('batches')
  batches(@Query('variantId') variantId: string, @Query('branchId') branchId?: string, @Query('qty') qty?: string) {
    return this.inventory.batches(requireTenant(), variantId ?? '', branchId || undefined, qty);
  }

  /** Batches with stock that are past their date or within `withinDays` of it (the shop's setting when not given). */
  @Get('expiry')
  expiry(@Query('branchId') branchId?: string, @Query('withinDays') withinDays?: string) {
    return this.inventory.expiry(requireTenant(), branchId || undefined, withinDays);
  }

  @Post('adjustments')
  @HttpCode(201)
  adjust(@Body() body: Record<string, unknown>) {
    return this.inventory.adjust(requireTenant(), body ?? {});
  }

  @Get('low-stock')
  lowStock(@Query('branchId') branchId?: string) {
    return this.inventory.lowStock(requireTenant(), branchId || undefined);
  }

  @Get('exceptions')
  exceptions(@Query('branchId') branchId?: string) {
    return this.inventory.exceptions(requireTenant(), branchId || undefined);
  }

  // ---- stock counts (WSO-040, ADR-018) ----

  @Get('counts')
  listCounts(@Query('branchId') branchId?: string) {
    return this.counts.list(requireTenant(), branchId || undefined);
  }

  @Post('counts')
  @HttpCode(201)
  startCount(@Body() body: Record<string, unknown>) {
    return this.counts.start(requireTenant(), body ?? {});
  }

  /** The count with its sheet: `q` searches items, `show` is all, counted, uncounted or differences. */
  @Get('counts/:id')
  count(@Param('id') id: string, @Query('q') q?: string, @Query('show') show?: string, @Query('limit') limit?: string) {
    return this.counts.get(requireTenant(), id, { q, show, limit });
  }

  /** Write down what was found of one part of an item, or write it down again. */
  @Put('counts/:id/lines')
  setCountLine(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.counts.setLine(requireTenant(), id, body ?? {});
  }

  @Delete('counts/:id/lines/:lineId')
  removeCountLine(@Param('id') id: string, @Param('lineId') lineId: string) {
    return this.counts.removeLine(requireTenant(), id, lineId);
  }

  @Post('counts/:id/post')
  @HttpCode(200)
  postCount(@Param('id') id: string) {
    return this.counts.post(requireTenant(), id);
  }

  @Post('counts/:id/cancel')
  @HttpCode(200)
  cancelCount(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.counts.cancel(requireTenant(), id, body ?? {});
  }
}
