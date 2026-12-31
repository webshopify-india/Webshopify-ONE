import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { CounterCustomer, CounterCustomers } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type Tx } from '@webshopify-one/core';
import type { KadanReceipt, NewCustomer } from '@webshopify-one/pos/kadan';
import { sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import type { DeviceContext } from '../tenant/tenant-context';
import { personOf, uuidOf } from './bill-message';

const PAGE = 1_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const rupees = (paise: number) => (paise / 100).toFixed(2);
const toPaise = (v: unknown) => Math.round(Number(v) * 100);

/** Customers and their accounts, as counters are told of them and write on them (ADR-035). */
@Injectable()
export class KadanService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  /** Those who changed since a bookmark, or all of them, in the order of their ids; the bookmark is that of the items (`CounterService.items`). */
  async customers(device: DeviceContext, since?: string, after?: string): Promise<CounterCustomers> {
    if (after !== undefined && !UUID.test(after)) throw new BadRequestException('after must be a customer id');
    return withTenant(this.handle.db, device, async (tx) => {
      const { rows: [here] } = await tx.execute<{ name: string; oldest: string }>(sql`
        SELECT (pg_control_system()).system_identifier || '.' || (SELECT oid FROM pg_database WHERE datname = current_database()) AS name, pg_snapshot_xmin(pg_current_snapshot())::text AS oldest`);
      const [, name, from] = /^(\d+\.\d+)-(\d{1,20})$/.exec(since ?? '') ?? [];
      const whole = name !== here.name;
      const { rows } = await tx.execute<Record<string, unknown>>(sql`
        SELECT c.id, c.name, c.name_ta, c.phone, c.address, c.gstin, c.kadan_limit, c.erased_at IS NOT NULL AS gone, coalesce((SELECT sum(e.amount) FROM crm.kadan_entry e WHERE e.org_id = c.org_id AND e.customer_id = c.id), 0) AS balance
        FROM crm.customer c WHERE c.org_id = ${device.orgId} AND ${whole ? sql`c.erased_at IS NULL` : sql`c.changed_xid >= ${from}::xid8`} ${after ? sql`AND c.id > ${after}` : sql``} ORDER BY c.id LIMIT ${PAGE}`);
      return {
        whole,
        customers: rows.filter((r) => !r['gone']).map((r): CounterCustomer => ({ id: r['id'] as string, name: r['name'] as string, nameTa: r['name_ta'] as string | null, phone: r['phone'] as string | null, address: r['address'] as string | null, gstin: r['gstin'] as string | null, limitPaise: r['kadan_limit'] === null ? null : toPaise(r['kadan_limit']), balancePaise: toPaise(r['balance']) })),
        gone: rows.filter((r) => r['gone']).map((r) => r['id'] as string),
        after: rows.length === PAGE ? (rows[rows.length - 1]['id'] as string) : null,
        bookmark: `${here.name}-${here.oldest}`,
      };
    });
  }

  /** Someone a counter wrote down. A number that is another customer's stays with that one: the new one is kept without it, as bills may hang on them. */
  async add(tx: Tx, device: DeviceContext, m: NewCustomer): Promise<void> {
    const c = m.customer;
    const { rows: [other] } = c.phone ? await tx.execute<{ id: string }>(sql`SELECT id FROM crm.customer WHERE org_id = ${device.orgId} AND phone = ${c.phone} AND id <> ${c.id}`) : { rows: [] };
    const { rowCount } = await tx.execute(sql`
      INSERT INTO crm.customer (org_id, id, name, name_ta, phone, address, kadan_limit) VALUES (${device.orgId}, ${c.id}, ${c.name}, ${c.nameTa}, ${other ? null : c.phone}, ${c.address}, ${c.limitPaise === null ? null : rupees(c.limitPaise)}) ON CONFLICT DO NOTHING`);
    // Two counters wrote down the same number at the same moment.
    if (rowCount === 0) await this.ensure(tx, device, c);
    await this.audit.record(tx, device, { entity: 'customer', entityId: c.id, action: 'create', after: { by: personOf(m.by), ...(other ? { phoneOf: other.id } : {}) } });
  }

  /** A bill is not lost because its customer did not arrive: they are written down with the name the bill has. */
  async ensure(tx: Tx, device: DeviceContext, c: { id: string; name: string }): Promise<void> {
    await tx.execute(sql`INSERT INTO crm.customer (org_id, id, name) VALUES (${device.orgId}, ${c.id}, ${c.name}) ON CONFLICT DO NOTHING`);
  }

  async enter(tx: Tx, device: DeviceContext, e: { customerId: string; type: 'sale' | 'receipt' | 'return'; paise: number; date: string; mode?: string; ref: { type: 'bill' | 'credit_note' | 'counter_receipt'; id: string }; note?: string; by: unknown; approvedBy?: unknown }): Promise<void> {
    await tx.execute(sql`
      INSERT INTO crm.kadan_entry (org_id, id, customer_id, branch_id, terminal_id, entry_date, type, amount, mode, ref_type, ref_id, note, made_by_name, approved_by_name)
      VALUES (${device.orgId}, ${e.ref.id}, ${e.customerId}, ${device.branchId}, ${device.terminalId}, ${e.date}, ${e.type}, ${rupees(e.paise)}, ${e.mode ?? null}, ${e.ref.type}, ${e.ref.id}, ${e.note ?? null}, ${personOf(e.by)?.name ?? null}, ${personOf(e.approvedBy)?.name ?? null})`);
  }

  async receive(tx: Tx, device: DeviceContext, r: KadanReceipt & { by?: unknown }): Promise<void> {
    await this.ensure(tx, device, r.customer);
    await this.enter(tx, device, { customerId: r.customer.id, type: 'receipt', paise: -r.amountPaise, date: r.billDate, mode: r.mode, ref: { type: 'counter_receipt', id: uuidOf(r.id) }, note: r.number, by: r.by });
  }
}
