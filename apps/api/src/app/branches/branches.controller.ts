import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { BranchesService } from './branches.service';

/** A shop's branches: the ones the caller works at, adding one, keeping its details right, closing it and opening it again (ADR-019). */
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  list() {
    return this.branches.list(requireTenant());
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.branches.create(requireTenant(), body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.branches.update(requireTenant(), id, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(@Param('id') id: string, @Body() body: Record<string, unknown> | undefined) {
    return this.branches.close(requireTenant(), id, body ?? {});
  }

  @Post(':id/reopen')
  @HttpCode(200)
  reopen(@Param('id') id: string) {
    return this.branches.reopen(requireTenant(), id);
  }
}
