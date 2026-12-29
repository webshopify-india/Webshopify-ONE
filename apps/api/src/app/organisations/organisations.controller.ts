import { BadRequestException, Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { requireTenant } from '../tenant/tenant-context';
import { parseBootstrapInput } from './bootstrap-input';
import { OrganisationsService } from './organisations.service';

@Controller('organisations')
export class OrganisationsController {
  constructor(private readonly organisations: OrganisationsService) {}

  /** Signup: create the organisation, its main branch and the owner. */
  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown) {
    const parsed = parseBootstrapInput(body);
    if (!parsed.ok) {
      throw new BadRequestException({ message: 'Validation failed', errors: parsed.errors });
    }
    return this.organisations.bootstrap(parsed.value);
  }

  /** The caller's organisation; requires a tenant context. */
  @Get('current')
  async current() {
    return this.organisations.current(requireTenant());
  }
}
