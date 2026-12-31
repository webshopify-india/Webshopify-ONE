import { BadRequestException, Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant, requireUser } from '../tenant/tenant-context';
import { parseBootstrapInput } from './bootstrap-input';
import { OrganisationsService } from './organisations.service';
import { TurnoverService } from './turnover.service';

@Controller('organisations')
export class OrganisationsController {
  constructor(
    private readonly organisations: OrganisationsService,
    private readonly turnover: TurnoverService,
  ) {}

  /** Signup: the signed-in person creates an organisation and becomes its owner. Not a change to the organisation they may already be in. */
  @AllowWhenReadOnly()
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

  @Get('turnover')
  turnoverSaid() {
    requireUser();
    return this.turnover.view(requireTenant());
  }

  /** Owners only. */
  @Put('turnover')
  sayTurnover(@Body() body: { band?: unknown } | undefined) {
    return this.turnover.say(requireTenant(), body?.band);
  }
}
