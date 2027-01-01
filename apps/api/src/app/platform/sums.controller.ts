import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { billTotals } from '@webshopify-one/pos/bill';
import { Public } from '../auth/public.decorator';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';

const LINES_MOST = 500;
const whole = (v: unknown, most: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= most;

/**
 * What quantities at prices come to, by the one arithmetic of bills (libs/domain/pos). The engine asks here instead of having
 * an arithmetic of its own (ADR-055, ADR-056). Nothing is read or kept, so anybody may ask.
 */
@Controller('sums')
export class SumsController {
  @Public()
  @AllowWhenReadOnly()
  @Post()
  @HttpCode(200)
  sums(@Body() body: { lines?: unknown } | undefined): { lines: number[]; total: number } {
    const lines = body?.lines;
    if (!Array.isArray(lines) || lines.length > LINES_MOST || lines.some((l) => !whole(l?.qtyMilli, 1e9) || !whole(l?.pricePaise, 1e12))) throw new BadRequestException('lines must be a list of qtyMilli and pricePaise');
    const sum = billTotals(
      (lines as Array<{ qtyMilli: number; pricePaise: number }>).map(({ qtyMilli, pricePaise }) => ({ variantId: '', name: '', nameTa: null, unit: '', hsnCode: null, qtyMilli, pricePaise, mrpPaise: null, discountPaise: 0, ratePercent: 0, cessPercent: 0 })),
      false,
    );
    return { lines: sum.lines.map((l) => l.totalPaise), total: sum.grandPaise };
  }
}
