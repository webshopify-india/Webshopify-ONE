import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { SharedLink, Sheet } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { isLang, type Lang } from '@webshopify-one/i18n';
import { sheetOf, type KeptBill, type KeptCredit } from '@webshopify-one/pos';
import { stateName } from '@webshopify-one/tax';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { SettingsService } from '../settings/settings.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Row = Record<string, unknown>;
const paise = (v: unknown) => Math.round(Number(v) * 100);
const milli = (v: unknown) => Math.round(Number(v) * 1000);
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const langOf = (v: unknown): Lang => (isLang(v as string) ? (v as Lang) : 'en');

/** Bills and credit notes on A4 (ADR-037): for whoever may see them, and for whoever was sent a link to one bill. */
@Injectable()
export class SheetService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async sheet(ctx: TenantContext, id: string, lang: unknown): Promise<Sheet> {
    await this.permissions.require(ctx, 'sales.bill.view');
    return withTenant(this.handle.db, ctx, async (tx) => sheetOf((await this.seen(tx, ctx, id)).doc, langOf(lang)));
  }

  /** A new link each time: the secret of an old one is not kept anywhere. */
  async share(ctx: TenantContext, id: string): Promise<SharedLink> {
    await this.permissions.require(ctx, 'sales.bill.view');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { doc } = await this.seen(tx, ctx, id);
      if (doc.type === 'C') throw new NotFoundException({ message: 'Bill not found', code: 'BILL_NOT_FOUND' });
      const days = Number(await this.settings.getIn(tx, ctx.orgId, 'bills.share_days'));
      // The shop's id in front says where to look: without it the search would have to go across all shops.
      const token = Buffer.concat([Buffer.from(ctx.orgId.replace(/-/g, ''), 'hex'), randomBytes(24)]).toString('base64url');
      const { rows: [row] } = await tx.execute<Row>(sql`INSERT INTO sales.bill_share (org_id, token_hash, bill_id, created_by, expires_at) VALUES (${ctx.orgId}, ${hashOf(token)}, ${id}, ${ctx.userId ?? null}, now() + ${days} * interval '1 day') RETURNING expires_at`);
      await this.audit.record(tx, ctx, { entity: 'bill', entityId: id, action: 'shared', after: { number: doc.number, days } });
      // After the #: a browser sends that part to nobody, so that it stands in no server's log.
      return { path: `/b#${token}`, expiresAt: new Date(row['expires_at'] as string).toISOString() };
    });
  }

  /** All links to this bill end now. */
  async unshare(ctx: TenantContext, id: string): Promise<{ ended: number }> {
    await this.permissions.require(ctx, 'sales.bill.view');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { doc } = await this.seen(tx, ctx, id);
      const { rowCount } = await tx.execute(sql`UPDATE sales.bill_share SET revoked_at = now() WHERE org_id = ${ctx.orgId} AND bill_id = ${id} AND revoked_at IS NULL AND expires_at > now()`);
      if (rowCount) await this.audit.record(tx, ctx, { entity: 'bill', entityId: id, action: 'unshared', after: { number: doc.number, links: rowCount } });
      return { ended: rowCount ?? 0 };
    });
  }

  /** For whoever has the link. Unknown, ended and past its time are one answer: nobody learns which. */
  async shared(token: unknown, lang: unknown): Promise<Sheet> {
    const gone = () => new NotFoundException({ message: 'This link does not work any more', code: 'LINK_GONE' });
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{54}$/.test(token)) throw gone();
    const hex = Buffer.from(token, 'base64url').subarray(0, 16).toString('hex');
    const ctx = { orgId: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') };
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { rows: [share] } = await tx.execute<Row>(sql`SELECT bill_id FROM sales.bill_share WHERE org_id = ${ctx.orgId} AND token_hash = ${hashOf(token)} AND revoked_at IS NULL AND expires_at > now()`);
      const found = share ? await this.document(tx, ctx.orgId, share['bill_id'] as string) : null;
      if (!found) throw gone();
      return sheetOf(found.doc, langOf(lang));
    });
  }

  private async seen(tx: Tx, ctx: TenantContext, id: string) {
    if (!UUID.test(id)) throw new BadRequestException('id must be a UUID');
    const found = await this.document(tx, ctx.orgId, id);
    const branches = found ? await this.access.within(tx, ctx) : [];
    if (!found || (branches !== null && !branches.includes(found.branchId))) throw new NotFoundException({ message: 'Bill not found', code: 'BILL_NOT_FOUND' });
    return found;
  }

  /** The document as the counter kept it, from the cloud's copy. */
  private async document(tx: Tx, orgId: string, id: string): Promise<{ doc: KeptBill | KeptCredit; branchId: string } | null> {
    const { rows: [b] } = await tx.execute<Row>(sql`SELECT *, bill_date::text AS day FROM sales.bill WHERE org_id = ${orgId} AND id = ${id}`);
    const amounts = (r: Row) => ({ taxablePaise: paise(r['taxable_value']), cgstPaise: paise(r['cgst']), sgstPaise: paise(r['sgst']), igstPaise: paise(r['igst']), cessPaise: paise(r['cess']) });
    const line = (l: Row) => ({ variantId: l['variant_id'] as string, name: l['name'] as string, nameTa: l['name_ta'] as string | null, unit: l['unit'] as string, hsnCode: l['hsn_code'] as string | null, qtyMilli: milli(l['qty']), pricePaise: paise(l['unit_price']), mrpPaise: null, ratePercent: Number(l['tax_rate_percent']), cessPercent: Number(l['cess_percent']), ...amounts(l), totalPaise: paise(l['line_total']) });
    const head = (r: Row) => ({
      id, number: r['number'] as string, billDate: r['day'] as string, createdAt: new Date(r['made_at'] as string).toISOString(), shop: r['shop'] as KeptBill['shop'], recipient: r['recipient'] as KeptBill['recipient'], printed: 0,
      place: r['place_of_supply'] === null ? null : { stateCode: r['place_of_supply'] as string, state: stateName(r['place_of_supply'] as string) ?? '' }, ...amounts(r), roundOffPaise: paise(r['round_off']), grandPaise: paise(r['grand_total']),
    });
    if (b) {
      const { rows: lines } = await tx.execute<Row>(sql`SELECT * FROM sales.bill_line WHERE org_id = ${orgId} AND bill_id = ${id} ORDER BY line_no`);
      const { rows: payments } = await tx.execute<Row>(sql`SELECT mode, amount FROM sales.bill_payment WHERE org_id = ${orgId} AND bill_id = ${id} ORDER BY line_no`);
      return { branchId: b['branch_id'] as string, doc: { ...head(b), type: b['doc_type'] as KeptBill['type'], customer: null, lines: lines.map((l) => ({ ...line(l), discountPaise: paise(l['discount']) })), payments: payments.map((p) => ({ mode: p['mode'] as KeptBill['payments'][number]['mode'], amountPaise: paise(p['amount']) })) } };
    }
    const { rows: [n] } = await tx.execute<Row>(sql`SELECT n.*, n.note_date::text AS day, b.number AS bill_number, b.bill_date::text AS bill_day FROM sales.credit_note n JOIN sales.bill b ON b.org_id = n.org_id AND b.id = n.bill_id WHERE n.org_id = ${orgId} AND n.id = ${id}`);
    if (!n) return null;
    const { rows: lines } = await tx.execute<Row>(sql`SELECT l.*, c.line_no, c.qty, c.taxable_value, c.cgst, c.sgst, c.igst, c.cess, c.line_total FROM sales.credit_line c JOIN sales.bill_line l ON l.org_id = c.org_id AND l.bill_id = c.bill_id AND l.line_no = c.line_no WHERE c.org_id = ${orgId} AND c.note_id = ${id} ORDER BY c.line_no`);
    return { branchId: n['branch_id'] as string, doc: { ...head(n), type: 'C', against: { id: n['bill_id'] as string, number: n['bill_number'] as string, billDate: n['bill_day'] as string }, mode: n['refund_mode'] as KeptCredit['mode'], reason: n['reason'] as string, restock: n['restocked'] as boolean, lines: lines.map((l) => ({ ...line(l), discountPaise: 0, lineNo: l['line_no'] as number })) } };
  }
}
