import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { CustomersService } from './customers.service';

type Fields = Record<string, unknown>;

/** The shop's customers and their kadan (ADR-035). A customer belongs to the shop, not to a branch. */
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  list(@Query('q') q?: string, @Query('owing') owing?: string, @Query('from') from?: string) {
    return this.customers.list(requireTenant(), { q, owing: owing === '1', from: Number(from ?? 0) });
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: Fields | undefined) {
    return this.customers.create(requireTenant(), body ?? {});
  }

  @Get(':id')
  one(@Param('id') id: string) {
    return this.customers.one(requireTenant(), id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Fields | undefined) {
    return this.customers.update(requireTenant(), id, body ?? {});
  }

  @Get(':id/statement')
  statement(@Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.customers.statement(requireTenant(), id, from, to);
  }

  /** Money the customer paid. */
  @Post(':id/receipts')
  @HttpCode(201)
  receive(@Param('id') id: string, @Body() body: Fields | undefined) {
    return this.customers.enter(requireTenant(), id, 'receipt', body ?? {});
  }

  /** A correction, with its reason. Owners only. */
  @Post(':id/adjustments')
  @HttpCode(201)
  adjust(@Param('id') id: string, @Body() body: Fields | undefined) {
    return this.customers.enter(requireTenant(), id, 'adjustment', body ?? {});
  }

  /** Removes the personal details of someone who owes nothing. Owners only. */
  @Post(':id/erase')
  @HttpCode(200)
  erase(@Param('id') id: string) {
    return this.customers.erase(requireTenant(), id);
  }
}
