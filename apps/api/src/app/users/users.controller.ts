import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireDevice, requireTenant } from '../tenant/tenant-context';
import { parseInvite, parseUpdate, UsersService } from './users.service';

/** People with access to the organisation: list, invite, change, counter PIN. */
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.list(requireTenant());
  }

  @Post()
  @HttpCode(201)
  invite(@Body() body: unknown) {
    return this.users.invite(requireTenant(), parseInvite(body));
  }

  /** The service applies the read-only gate itself: suspending a person takes access away and always works; every other change needs a writable account. */
  @AllowWhenReadOnly()
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.users.update(requireTenant(), id, parseUpdate(body));
  }

  @Post(':id/pin')
  @HttpCode(200)
  setPin(@Param('id') id: string, @Body() body: Record<string, unknown> | undefined) {
    return this.users.setPin(requireTenant(), id, body ?? {});
  }
}

/** Device side: a counter unlocks a staff identity with a PIN. Identification, not a change, so it works in a read-only account too. */
@AllowWhenReadOnly()
@Controller('auth/pin')
export class PinController {
  constructor(private readonly users: UsersService) {}

  @Post('verify')
  @HttpCode(200)
  verify(@Body() body: Record<string, unknown> | undefined) {
    const device = requireDevice();
    return this.users.verifyPin(device, body?.['membershipId'], body?.['pin']);
  }
}
