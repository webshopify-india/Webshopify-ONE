import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { AllowWhenReadOnly } from './allow-read-only.decorator';
import { SubscriptionsService } from './subscriptions.service';

/** Plans for the entry site, and an organisation's own plan and payment. */
@Controller()
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  /** Public: the demo, the paid plans on offer with the prices in force, and whether sign-up and payment are open. */
  @Public()
  @Get('plans')
  plans() {
    return this.subscriptions.plans();
  }

  /** The selected organisation's plan, its state (full, grace or read-only) and its history. */
  @Get('subscription')
  current() {
    return this.subscriptions.current(requireTenant());
  }

  /** Owner only. Works when the account is read-only: this is how it stops being read-only. */
  @AllowWhenReadOnly()
  @Post('subscription/checkout')
  @HttpCode(201)
  checkout(@Body() body: Record<string, unknown> | undefined) {
    return this.subscriptions.checkout(requireTenant(), body ?? {});
  }

  /** Development provider only: report the payment's outcome. */
  @AllowWhenReadOnly()
  @Post('subscription/checkout/:id/test-confirm')
  @HttpCode(200)
  confirmTest(@Param('id') id: string, @Body() body: Record<string, unknown> | undefined) {
    return this.subscriptions.confirmTest(requireTenant(), id, body?.['outcome']);
  }
}
