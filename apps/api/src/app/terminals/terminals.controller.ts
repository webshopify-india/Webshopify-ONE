import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { parseCreateTerminal, TerminalsService } from './terminals.service';

@Controller('terminals')
export class TerminalsController {
  constructor(private readonly terminals: TerminalsService) {}

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.terminals.create(requireTenant(), parseCreateTerminal(body));
  }

  @Get()
  list() {
    return this.terminals.list(requireTenant());
  }

  /** Device side: redeem a registration code. */
  @Public()
  @Post('register')
  @HttpCode(200)
  register(@Body() body: unknown) {
    return this.terminals.register(body);
  }

  /** A new PC for this counter: a new counter with a code of its own; this one works until that one has joined. */
  @Post(':id/replace')
  @HttpCode(201)
  replace(@Param('id') id: string) {
    return this.terminals.replace(requireTenant(), id);
  }

  /** Takes access away, so it works in a read-only account too: a lost or stolen counter PC can always be cut off (ADR-012). */
  @AllowWhenReadOnly()
  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(@Param('id') id: string, @Body() body: Record<string, unknown> | undefined) {
    const reason = typeof body?.['reason'] === 'string' ? body['reason'].slice(0, 300) : undefined;
    return this.terminals.deactivate(requireTenant(), id, reason);
  }
}
