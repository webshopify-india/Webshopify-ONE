import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { PurchasesService } from './purchases.service';

/** Purchases: suppliers and what is owed to them, purchase bills received into stock, returns and payments. */
@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get('suppliers')
  suppliers(@Query('q') q?: string) {
    return this.purchases.suppliers(requireTenant(), q);
  }

  @Post('suppliers')
  @HttpCode(201)
  createSupplier(@Body() body: Record<string, unknown>) {
    return this.purchases.createSupplier(requireTenant(), body ?? {});
  }

  @Patch('suppliers/:id')
  updateSupplier(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.purchases.updateSupplier(requireTenant(), id, body ?? {});
  }

  @Get('suppliers/:id/ledger')
  supplierLedger(@Param('id') id: string) {
    return this.purchases.supplierLedger(requireTenant(), id);
  }

  @Post('suppliers/:id/payments')
  @HttpCode(201)
  recordPayment(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.purchases.recordPayment(requireTenant(), id, body ?? {});
  }

  /** A correction on a supplier's account, with its reason. Owners only. */
  @Post('suppliers/:id/adjustments')
  @HttpCode(201)
  adjustLedger(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.purchases.adjustLedger(requireTenant(), id, body ?? {});
  }

  @Get('bills')
  bills(@Query('supplierId') supplierId?: string, @Query('branchId') branchId?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('limit') limit?: string) {
    return this.purchases.bills(requireTenant(), { supplierId: supplierId || undefined, branchId: branchId || undefined, from: from || undefined, to: to || undefined, limit: limit ? Number(limit) : undefined });
  }

  /** Works a purchase out without saving it; the form calls this while the person types. */
  @Post('bills/preview')
  @HttpCode(200)
  previewBill(@Body() body: Record<string, unknown>) {
    return this.purchases.previewBill(requireTenant(), body ?? {});
  }

  @Post('bills')
  @HttpCode(201)
  createBill(@Body() body: Record<string, unknown>) {
    return this.purchases.createBill(requireTenant(), body ?? {});
  }

  @Get('bills/:id')
  bill(@Param('id') id: string) {
    return this.purchases.bill(requireTenant(), id);
  }

  @Post('bills/:id/returns')
  @HttpCode(201)
  returnItems(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.purchases.returnItems(requireTenant(), id, body ?? {});
  }

  /** Cancels a bill that was entered by mistake; the same number can then be entered again. */
  @Post('bills/:id/cancel')
  @HttpCode(200)
  cancelBill(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.purchases.cancelBill(requireTenant(), id, body ?? {});
  }
}
