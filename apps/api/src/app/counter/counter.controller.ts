import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import type { CounterHello, CounterItems } from '@webshopify-one/contracts';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireDevice } from '../tenant/tenant-context';
import { CounterService } from './counter.service';

/** For registered billing counters only (ADR-026): no person's sign-in opens these. */
@Controller('counter')
export class CounterController {
  constructor(private readonly counter: CounterService) {}

  /** The counter says that it is there and learns whose bills it writes. Changes nothing of the shop, so it works in a read-only account. */
  @AllowWhenReadOnly()
  @Post('hello')
  @HttpCode(200)
  hello(@Body() body: Record<string, unknown> | undefined): Promise<CounterHello> {
    const version = typeof body?.['appVersion'] === 'string' ? body['appVersion'].slice(0, 40) : undefined;
    return this.counter.hello(requireDevice(), version);
  }

  /** Items changed since a bookmark, or all of them; without cost prices. */
  @Get('items')
  items(@Query('since') since?: string, @Query('after') after?: string): Promise<CounterItems> {
    return this.counter.items(requireDevice(), since, after);
  }
}
