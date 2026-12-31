import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import type { CounterAnswer, CounterBills, CounterCustomers, CounterHello, CounterItems, CounterMessage } from '@webshopify-one/contracts';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireDevice } from '../tenant/tenant-context';
import { BillsService } from './bills.service';
import { CounterService } from './counter.service';
import { KadanService } from './kadan.service';
import { ReturnsService } from './returns.service';

/** For registered billing counters only (ADR-026): no person's sign-in opens these. */
@Controller('counter')
export class CounterController {
  constructor(
    private readonly counter: CounterService,
    private readonly bills: BillsService,
    private readonly kadan: KadanService,
    private readonly returns: ReturnsService,
  ) {}

  /** The counter says that it is there and learns whose bills it writes. Changes nothing of the shop, so it works in a read-only account. */
  @AllowWhenReadOnly()
  @Post('hello')
  @HttpCode(200)
  hello(@Body() body: Record<string, unknown> | undefined): Promise<CounterHello> {
    const version = typeof body?.['appVersion'] === 'string' ? body['appVersion'].slice(0, 40) : undefined;
    const last = typeof body?.['lastBill'] === 'string' ? body['lastBill'] : undefined;
    return this.counter.hello(requireDevice(), version, last);
  }

  /** Items changed since a bookmark, or all of them; without cost prices. */
  @Get('items')
  items(@Query('since') since?: string, @Query('after') after?: string): Promise<CounterItems> {
    return this.counter.items(requireDevice(), since, after);
  }

  /** Customers and what they owe, changed since a bookmark, or all of them. */
  @Get('customers')
  customers(@Query('since') since?: string, @Query('after') after?: string): Promise<CounterCustomers> {
    return this.kadan.customers(requireDevice(), since, after);
  }

  /** Bills of any counter of the shop by their number, for goods that come back here. */
  @Get('bills')
  billsOf(@Query('number') number?: string): Promise<CounterBills> {
    return this.returns.bills(requireDevice(), number);
  }

  /**
   * What happened at the counter, the oldest first; an answer to each. Taken in a read-only account too: these bills were
   * made and handed out, and refusing them would lose them (ADR-012, ADR-027).
   */
  @AllowWhenReadOnly()
  @Post('messages')
  @HttpCode(200)
  async messages(@Body() body: { messages?: unknown } | undefined): Promise<{ answers: CounterAnswer[] }> {
    const device = requireDevice();
    const sent = body?.messages;
    if (!Array.isArray(sent) || sent.length > 100 || !sent.every((m: Partial<CounterMessage> | null) => typeof m?.key === 'string' && /^[\w:.-]{1,80}$/.test(m.key) && typeof m.type === 'string')) throw new BadRequestException('messages must be a list of at most 100');
    return { answers: await this.bills.take(device, sent as CounterMessage[]) };
  }
}
