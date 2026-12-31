import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { CounterBill, CounterBills, CounterReturn } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type Tx } from '@webshopify-one/core';
import { stateName } from '@webshopify-one/tax';
import { sql, type SQL } from 'drizzle-orm';
import { DB } from '../db/db.module';
import type { DeviceContext } from '../tenant/tenant-context';
import { ulidOf } from './bill-message';

type Row = Record<string, unknown>;
/** Longer than this without a word from a counter, and what came back there since is not known. It calls every half minute. */
const SILENT = sql`interval '5 minutes'`;
const MOST = 8;
const paise = (v: unknown) => Math.round(Number(v) * 100);
const milli = (v: unknown) => Math.round(Number(v) * 1000);
const amounts = (r: Row) => ({ taxablePaise: paise(r['taxable_value']), cgstPaise: paise(r['cgst']), sgstPaise: paise(r['sgst']), igstPaise: paise(r['igst']), cessPaise: paise(r['cess']) });

/** What counters have to know of each other for goods that come back (ADR-042). */
@Injectable()
export class ReturnsService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  /** Bills of the whole shop with this in their number, whichever counter made them, with all that came back of each. */
  async bills(device: DeviceContext, number: unknown): Promise<CounterBills> {
    const part = typeof number === 'string' ? number.toUpperCase() : '';
    // Fewer letters would be leafing through the shop's bills, not looking for one.
    if (!/^[A-Z0-9/]{4,16}$/.test(part)) throw new BadRequestException({ message: 'Four letters or figures of the number, or more', code: 'BILL_NUMBER' });
    return withTenant(this.handle.db, device, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT b.*, b.bill_date::text AS day, t.code AS counter, c.name AS customer_name, c.name_ta AS customer_name_ta,
               CASE WHEN t.id <> ${device.terminalId} AND (t.last_sync_at IS NULL OR t.last_sync_at < now() - ${SILENT}) THEN coalesce(t.last_sync_at, b.received_at) END AS silent
        FROM sales.bill b JOIN core.terminal t ON t.id = b.terminal_id LEFT JOIN crm.customer c ON c.org_id = b.org_id AND c.id = b.customer_id
        WHERE b.org_id = ${device.orgId} AND position(${part} IN b.number) > 0 ORDER BY b.number = ${part} DESC, b.made_at DESC, b.id DESC LIMIT ${MOST}`);
      if (rows.length === 0) return { bills: [] };
      const ids = sql.join(rows.map((r) => sql`${r['id']}::uuid`), sql`, `);
      const { rows: lines } = await tx.execute<Row>(sql`SELECT * FROM sales.bill_line WHERE org_id = ${device.orgId} AND bill_id IN (${ids}) ORDER BY bill_id, line_no`);
      const returns = await this.notes(tx, sql`n.org_id = ${device.orgId} AND n.bill_id IN (${ids})`);
      const at = (v: unknown) => new Date(v as string).toISOString();
      return {
        bills: rows.map((b): CounterBill => ({
          id: ulidOf(b['id'] as string), number: b['number'] as string, type: b['doc_type'] as CounterBill['type'], billDate: b['day'] as string, createdAt: at(b['made_at']), shop: b['shop'] as CounterBill['shop'], recipient: b['recipient'] as CounterBill['recipient'],
          place: b['place_of_supply'] === null ? null : { stateCode: b['place_of_supply'] as string, state: stateName(b['place_of_supply'] as string) ?? '' },
          customer: b['customer_id'] === null ? null : { id: b['customer_id'] as string, name: b['customer_name'] as string, nameTa: b['customer_name_ta'] as string | null },
          lines: lines.filter((l) => l['bill_id'] === b['id']).map((l) => ({ variantId: l['variant_id'] as string, name: l['name'] as string, nameTa: l['name_ta'] as string | null, unit: l['unit'] as string, hsnCode: l['hsn_code'] as string | null, qtyMilli: milli(l['qty']), pricePaise: paise(l['unit_price']), mrpPaise: l['mrp'] === null ? null : paise(l['mrp']), discountPaise: paise(l['discount']), ratePercent: Number(l['tax_rate_percent']), cessPercent: Number(l['cess_percent']), ...amounts(l), totalPaise: paise(l['line_total']) })),
          ...amounts(b), roundOffPaise: paise(b['round_off']), grandPaise: paise(b['grand_total']), counter: b['counter'] as string, silentSince: b['silent'] === null ? null : at(b['silent']),
          returns: returns.filter((n) => n.billId === ulidOf(b['id'] as string)),
        })),
      };
    });
  }

  /** Of this counter's bills, what came back at others: told at every call, so that it knows it when the line is down. */
  elsewhere(tx: Tx, device: DeviceContext): Promise<CounterReturn[]> {
    return this.notes(tx, sql`n.org_id = ${device.orgId} AND n.terminal_id <> ${device.terminalId} AND n.received_at > now() - interval '100 days' AND EXISTS (SELECT 1 FROM sales.bill b WHERE b.org_id = n.org_id AND b.id = n.bill_id AND b.terminal_id = ${device.terminalId})`);
  }

  private async notes(tx: Tx, which: SQL): Promise<CounterReturn[]> {
    const { rows } = await tx.execute<Row>(sql`
      SELECT n.id, n.bill_id, jsonb_agg(jsonb_build_object('lineNo', l.line_no, 'qtyMilli', (l.qty * 1000)::int) ORDER BY l.line_no) AS lines
      FROM sales.credit_note n JOIN sales.credit_line l ON l.org_id = n.org_id AND l.note_id = n.id WHERE ${which} GROUP BY n.id, n.bill_id ORDER BY n.id`);
    return rows.map((n) => ({ noteId: ulidOf(n['id'] as string), billId: ulidOf(n['bill_id'] as string), lines: n['lines'] as CounterReturn['lines'] }));
  }
}
