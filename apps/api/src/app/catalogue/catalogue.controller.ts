import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseInterceptors } from '@nestjs/common';
import { CostInterceptor } from '../auth/cost.interceptor';
import { requireTenant } from '../tenant/tenant-context';
import { BarcodesService } from './barcodes.service';

/**
 * The shop's own barcodes, and what a scanned code stands for: by the rules the counter reads codes with. Units, tax classes,
 * groups and items are read and written by the engine, under the same addresses (ADR-057, ADR-059).
 */
@Controller('catalogue')
@UseInterceptors(CostInterceptor)
export class CatalogueController {
  constructor(private readonly barcodes: BarcodesService) {}

  /** The shop's own barcodes: the prefix of its item numbers and the layout of barcodes that carry a weight or a price. */
  @Get('barcode-scheme')
  barcodeScheme() {
    return this.barcodes.scheme(requireTenant());
  }

  @Put('barcode-scheme')
  updateBarcodeScheme(@Body() body: Record<string, unknown>) {
    return this.barcodes.updateScheme(requireTenant(), body ?? {});
  }

  /** What one of the shop's own codes names, for the engine's search (ADR-057): an item by its scale code, or by a barcode or SKU. */
  @Get('barcode-scheme/reading')
  reading(@Query('code') code?: string) {
    return this.barcodes.reading(requireTenant(), code);
  }

  /** What a scanned code stands for: the item, how much of it and for how much. */
  @Get('scan')
  scan(@Query('code') code?: string) {
    return this.barcodes.scan(requireTenant(), code);
  }

  /** Give an item without a barcode the shop's next number. */
  @Post('products/:id/barcode')
  @HttpCode(200)
  giveBarcode(@Param('id') id: string) {
    return this.barcodes.giveBarcode(requireTenant(), id);
  }

  /** Body: { scaleCode: number | "next" | null }. */
  @Put('products/:id/scale-code')
  setScaleCode(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.barcodes.setScaleCode(requireTenant(), id, body ?? {});
  }
}
