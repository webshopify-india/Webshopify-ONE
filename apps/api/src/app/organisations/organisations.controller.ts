import { BadRequestException, Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { requireTenant, requireUser } from '../tenant/tenant-context';
import { parseBootstrapInput } from './bootstrap-input';
import { OrganisationsService } from './organisations.service';

@Controller('organisations')
export class OrganisationsController {
  constructor(private readonly organisations: OrganisationsService) {}

  /** Signup: the signed-in person creates an organisation and becomes its owner. */
  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown) {
    const principal = requireUser();
    const parsed = parseBootstrapInput(body);
    if (!parsed.ok) {
      throw new BadRequestException({ message: 'Validation failed', errors: parsed.errors });
    }
    return this.organisations.bootstrap(parsed.value, principal.userId);
  }

  /** The selected organisation; requires a member with an organisation selected, or a registered device. */
  @Get('current')
  async current() {
    return this.organisations.current(requireTenant());
  }
}
