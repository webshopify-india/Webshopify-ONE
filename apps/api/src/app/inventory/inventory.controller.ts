import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { InventoryService } from './inventory.service';

/** Stock: on-hand levels, the ledger of an item, manual entries, low-stock and negative-stock lists. */
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('levels')
  levels(@Query('branchId') branchId?: string, @Query('q') q?: string) {
    return this.inventory.levels(requireTenant(), branchId || undefined, q);
  }

  @Get('movements')
  movements(@Query('variantId') variantId: string, @Query('branchId') branchId?: string, @Query('limit') limit?: string) {
    return this.inventory.movements(requireTenant(), variantId ?? '', branchId || undefined, limit ? Number(limit) : undefined);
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
}
