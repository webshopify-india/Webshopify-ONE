import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { CatalogueService } from './catalogue.service';

/** Catalogue: reference data, products and import. Reads are open to every member and device of the organisation. */
@Controller('catalogue')
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('units')
  units() {
    return this.catalogue.units(requireTenant());
  }

  @Get('tax-classes')
  taxClasses() {
    return this.catalogue.taxClasses(requireTenant());
  }

  @Get('categories')
  categories() {
    return this.catalogue.categories(requireTenant());
  }

  @Post('categories')
  @HttpCode(201)
  createCategory(@Body() body: Record<string, unknown>) {
    return this.catalogue.createCategory(requireTenant(), body ?? {});
  }

  @Get('products')
  products(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.catalogue.searchProducts(requireTenant(), q, limit ? Number(limit) : undefined);
  }

  @Post('products')
  @HttpCode(201)
  createProduct(@Body() body: Record<string, unknown>) {
    return this.catalogue.createProduct(requireTenant(), body ?? {});
  }

  @Get('products/:id')
  product(@Param('id') id: string) {
    return this.catalogue.getProduct(requireTenant(), id);
  }

  @Patch('products/:id')
  updateProduct(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.catalogue.updateProduct(requireTenant(), id, body ?? {});
  }

  /** Body: { mode: 'validate' | 'commit', rows: [{ column: value }] } with the sample file's columns or their aliases. */
  @Post('products/import')
  @HttpCode(200)
  importProducts(@Body() body: Record<string, unknown>) {
    const mode = body?.['mode'];
    if (mode !== 'validate' && mode !== 'commit') throw new BadRequestException('mode must be validate or commit');
    return this.catalogue.importProducts(requireTenant(), mode, body?.['rows']);
  }
}
