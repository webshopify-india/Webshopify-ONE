import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { RECEIPT_MODES, type Customer, type CustomerList, type KadanEntry, type Statement } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { addDays, hasAtMostDecimals, isCalendarDay, todayInIndia } from '@webshopify-one/inventory';
import { isWords, oneLine } from '@webshopify-one/pos/bill';
import { sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAGE = 50;
type Fields = Record<string, unknown>;
type FieldError = { field: string; message: string; code: string };
type Row = Record<string, unknown>;

/** Ten digits of an Indian mobile number, however it was typed: with spaces, 0 or +91 before it. Null: it is none. */
export function mobileOf(typed: string): string | null {
  const digits = typed.replace(/[\s().-]/g, '').replace(/^(\+?91|0)(?=[6-9]\d{9}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

const invalid = (errors: FieldError[]) => new BadRequestException({ message: 'Some fields need attention', code: 'VALIDATION', errors });
const given = (v: unknown) => v !== undefined && v !== null && v !== '';
const rupees = (n: number) => n.toFixed(2);

/** What is asked of a customer's fields; only those that were sent. */
function read(body: Fields): { value: Partial<Record<'name' | 'name_ta' | 'phone' | 'address' | 'gstin' | 'kadan_limit' | 'language', string | null>>; consent?: boolean; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const value: ReturnType<typeof read>['value'] = {};
  const words = (field: string, column: 'name' | 'name_ta' | 'address', most: number) => {
    if (!(field in body)) return;
    const text = given(body[field]) ? oneLine(String(body[field])) : null;
    if (text !== null && (!isWords(text) || text.length > most)) errors.push({ field, message: `Words, up to ${most} characters`, code: 'WORDS' });
    else value[column] = text;
  };
  words('name', 'name', 160);
  words('nameTa', 'name_ta', 160);
  words('address', 'address', 300);
  if ('phone' in body) {
    value.phone = given(body['phone']) ? mobileOf(String(body['phone'])) : null;
    if (given(body['phone']) && value.phone === null) errors.push({ field: 'phone', message: 'A mobile number of ten digits', code: 'PHONE' });
  }
  if ('gstin' in body) {
    value.gstin = given(body['gstin']) ? String(body['gstin']).trim().toUpperCase() : null;
    if (value.gstin !== null && !GSTIN.test(value.gstin)) errors.push({ field: 'gstin', message: 'Not a GSTIN', code: 'GSTIN' });
  }
  if ('limit' in body) {
    const n = given(body['limit']) ? Number(body['limit']) : null;
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 1e9 || !hasAtMostDecimals(n, 2))) errors.push({ field: 'limit', message: 'Rupees, not below zero', code: 'AMOUNT' });
    else value.kadan_limit = n === null ? null : rupees(n);
  }
  if ('language' in body) {
    if (body['language'] !== 'ta' && body['language'] !== 'en') errors.push({ field: 'language', message: 'ta or en', code: 'LANGUAGE' });
    else value.language = body['language'];
  }
  if ('marketingConsent' in body && typeof body['marketingConsent'] !== 'boolean') errors.push({ field: 'marketingConsent', message: 'true or false', code: 'CONSENT' });
  return { value, ...(typeof body['marketingConsent'] === 'boolean' ? { consent: body['marketingConsent'] } : {}), errors };
}

/**
 * Customers and kadan (ADR-035). What someone owes is the sum of their entries, worked out each time; entries are only
 * added. The audit log names what was changed of a person and not the person's details, which could not be removed from it.
 */
@Injectable()
export class CustomersService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: TenantContext, q: { q?: string; owing: boolean; from: number }): Promise<CustomerList> {
    await this.permissions.require(ctx, 'crm.customer.view');
    if (!Number.isSafeInteger(q.from) || q.from < 0) throw new BadRequestException('from must be a whole number');
    const text = oneLine(q.q ?? '').toLowerCase().slice(0, 100);
    // As a number is written: with spaces, or with the code of India before it.
    const digits = text.replace(/^\+91/, '').replace(/[\s+-]/g, '');
    const has = sql`(position(${text} IN lower(c.name)) > 0 OR position(${text} IN lower(coalesce(c.name_ta, ''))) > 0${/^\d+$/.test(digits) ? sql` OR position(${digits.replace(/^91(?=\d{10}$)/, '')} IN c.phone) > 0` : sql``})`;
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        ${this.query(ctx)} AND ${text ? has : sql`true`} AND c.erased_at IS NULL ${q.owing ? sql`AND coalesce(k.balance, 0) > 0` : sql``}
        ORDER BY ${q.owing ? sql`k.balance DESC,` : sql``} lower(c.name), c.id LIMIT ${PAGE + 1} OFFSET ${q.from}`);
      const { rows: [owing] } = await tx.execute<Row>(sql`SELECT count(*)::int AS customers, coalesce(sum(b), 0) AS amount FROM (SELECT sum(amount) AS b FROM crm.kadan_entry WHERE org_id = ${ctx.orgId} GROUP BY customer_id HAVING sum(amount) > 0) x`);
      return { customers: rows.slice(0, PAGE).map(view), next: rows.length > PAGE ? q.from + PAGE : null, owing: { customers: owing['customers'] as number, amount: Number(owing['amount']) } };
    });
  }

  async one(ctx: TenantContext, id: string): Promise<Customer> {
    await this.permissions.require(ctx, 'crm.customer.view');
    return withTenant(this.handle.db, ctx, (tx) => this.find(tx, ctx, id));
  }

  async create(ctx: TenantContext, body: Fields): Promise<Customer> {
    await this.permissions.require(ctx, 'crm.customer.manage');
    const { value, consent, errors } = read({ name: '', ...body });
    const id = String(body['id'] ?? '').toLowerCase();
    if (!UUID.test(id)) errors.push({ field: 'id', message: 'A UUID, made by whoever records the customer', code: 'ID' });
    if (!value.name && !errors.some((e) => e.field === 'name')) errors.push({ field: 'name', message: 'Required', code: 'WORDS' });
    const opening = given(body['openingBalance']) ? Number(body['openingBalance']) : 0;
    if (!Number.isFinite(opening) || Math.abs(opening) > 1e9 || !hasAtMostDecimals(opening, 2)) errors.push({ field: 'openingBalance', message: 'Rupees', code: 'AMOUNT' });
    if (errors.length) throw invalid(errors);
    return this.sayingWhoHasThePhone(ctx, value.phone, () =>
      withTenant(this.handle.db, ctx, async (tx) => {
        // Two clicks at the same moment: one after the other. Side by side the two unique indexes (id and number) let them block each other.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`customer:${ctx.orgId}:${id}`}, 0))`);
        const { rowCount } = await tx.execute(sql`
          INSERT INTO crm.customer (org_id, id, name, name_ta, phone, address, gstin, kadan_limit, language, marketing_consent_at, created_by)
          VALUES (${ctx.orgId}, ${id}, ${value.name}, ${value.name_ta ?? null}, ${value.phone ?? null}, ${value.address ?? null}, ${value.gstin ?? null}, ${value.kadan_limit ?? null}, ${value.language ?? 'ta'}, ${consent ? sql`now()` : null}, ${ctx.userId ?? null})
          ON CONFLICT (org_id, id) DO NOTHING`);
        // The same click once more: it is there already.
        if (rowCount === 0) return this.find(tx, ctx, id);
        if (opening !== 0) await tx.execute(sql`INSERT INTO crm.kadan_entry (org_id, id, customer_id, entry_date, type, amount, created_by) VALUES (${ctx.orgId}, gen_random_uuid(), ${id}, ${todayInIndia()}, 'opening', ${rupees(opening)}, ${ctx.userId ?? null})`);
        await this.audit.record(tx, ctx, { entity: 'customer', entityId: id, action: 'create', after: { openingBalance: opening, limit: value.kadan_limit ?? null, marketingConsent: consent === true } });
        return this.find(tx, ctx, id);
      }),
    );
  }

  async update(ctx: TenantContext, id: string, body: Fields): Promise<Customer> {
    await this.permissions.require(ctx, 'crm.customer.manage');
    const { value, consent, errors } = read(body);
    if ('name' in value && !value.name) errors.push({ field: 'name', message: 'Required', code: 'WORDS' });
    if (errors.length) throw invalid(errors);
    return this.sayingWhoHasThePhone(ctx, value.phone, () =>
      withTenant(this.handle.db, ctx, async (tx) => {
        const before = await this.find(tx, ctx, id, true);
        if (before.erased) throw new ConflictException({ message: 'The details of this customer were removed', code: 'CUSTOMER_ERASED' });
        const changes = Object.entries(value).map(([column, v]) => sql`${sql.identifier(column)} = ${v}`);
        const changesConsent = consent !== undefined && consent !== (before.marketingConsentAt !== null);
        if (changesConsent) changes.push(sql`marketing_consent_at = ${consent ? sql`now()` : null}`);
        if (changes.length === 0) return before;
        await tx.execute(sql`UPDATE crm.customer SET ${sql.join(changes, sql`, `)}, updated_at = now() WHERE org_id = ${ctx.orgId} AND id = ${id}`);
        await this.audit.record(tx, ctx, { entity: 'customer', entityId: id, action: 'update', before: { limit: before.limit }, after: { changed: Object.keys(value), ...('kadan_limit' in value ? { limit: value.kadan_limit === null ? null : Number(value.kadan_limit) } : {}), ...(changesConsent ? { marketingConsent: consent } : {}) } });
        return this.find(tx, ctx, id);
      }),
    );
  }

  /** The account between two days, both included; without them, the last three months. */
  async statement(ctx: TenantContext, id: string, fromDay?: string, toDay?: string): Promise<Statement> {
    await this.permissions.require(ctx, 'crm.customer.view');
    const to = toDay || todayInIndia();
    const from = fromDay || (isCalendarDay(to) ? addDays(to, -90) : '');
    if (!isCalendarDay(from) || !isCalendarDay(to) || from > to) throw new BadRequestException({ message: 'from and to must be calendar days, YYYY-MM-DD, in their order', code: 'DAYS' });
    return withTenant(this.handle.db, ctx, async (tx) => {
      const customer = await this.find(tx, ctx, id);
      const { rows: [sum] } = await tx.execute<Row>(sql`SELECT coalesce(sum(amount), 0) AS before FROM crm.kadan_entry WHERE org_id = ${ctx.orgId} AND customer_id = ${id} AND entry_date < ${from}`);
      const { rows } = await tx.execute<Row>(sql`
        SELECT e.*, e.entry_date::text AS day, coalesce(e.made_by_name, u.name) AS by_name, coalesce(b.number, n.number) AS number
        FROM crm.kadan_entry e LEFT JOIN core."user" u ON u.id = e.created_by
        LEFT JOIN sales.bill b ON e.ref_type = 'bill' AND b.org_id = e.org_id AND b.id = e.ref_id
        LEFT JOIN sales.credit_note n ON e.ref_type = 'credit_note' AND n.org_id = e.org_id AND n.id = e.ref_id
        WHERE e.org_id = ${ctx.orgId} AND e.customer_id = ${id} AND e.entry_date BETWEEN ${from} AND ${to} ORDER BY e.entry_date, e.created_at, e.id`);
      // In whole paise: many small sums in rupees would drift.
      const before = Math.round(Number(sum['before']) * 100);
      let paise = before;
      const entries = rows.map((r): KadanEntry => {
        paise += Math.round(Number(r['amount']) * 100);
        return {
          id: r['id'] as string, date: r['day'] as string, type: r['type'] as KadanEntry['type'], amount: Number(r['amount']), balance: paise / 100, mode: r['mode'] as KadanEntry['mode'], note: r['note'] as string | null,
          by: r['by_name'] as string | null, approvedBy: r['approved_by_name'] as string | null, refType: r['ref_type'] as string | null, refId: r['ref_id'] as string | null, refNumber: r['number'] as string | null,
        };
      });
      return { customer, from, to, before: before / 100, after: paise / 100, entries };
    });
  }

  /** A payment lowers what is owed, a correction goes either way. The id is the entry's own: the same click twice is one entry. */
  async enter(ctx: TenantContext, customerId: string, type: 'receipt' | 'adjustment', body: Fields): Promise<Customer> {
    await this.permissions.require(ctx, type === 'receipt' ? 'crm.kadan.receive' : 'crm.kadan.adjust');
    const errors: FieldError[] = [];
    const id = String(body['id'] ?? '').toLowerCase();
    if (!UUID.test(id)) errors.push({ field: 'id', message: 'A UUID, made by whoever records it', code: 'ID' });
    const amount = Number(body['amount']);
    if (!given(body['amount']) || !Number.isFinite(amount) || amount === 0 || (type === 'receipt' && amount < 0) || Math.abs(amount) > 1e9 || !hasAtMostDecimals(amount, 2)) errors.push({ field: 'amount', message: 'Rupees, not zero', code: 'AMOUNT' });
    const date = given(body['date']) ? String(body['date']) : todayInIndia();
    if (!isCalendarDay(date) || date > todayInIndia()) errors.push({ field: 'date', message: 'A day, today or earlier', code: 'DATE' });
    const mode = type === 'receipt' ? String(body['mode'] ?? 'cash') : null;
    if (mode !== null && !(RECEIPT_MODES as readonly string[]).includes(mode)) errors.push({ field: 'mode', message: 'Cash, UPI, card, bank or cheque', code: 'MODE' });
    const note = given(body['note']) ? oneLine(String(body['note'])) : null;
    if ((note?.length ?? 0) > 300 || (type === 'adjustment' && !(note && isWords(note)))) errors.push({ field: 'note', message: 'The reason, in words', code: 'WORDS' });
    const branchId = type === 'receipt' && given(body['branchId']) ? String(body['branchId']) : null;
    if (branchId && !UUID.test(branchId)) errors.push({ field: 'branchId', message: 'Branch id (UUID)', code: 'ID' });
    if (errors.length) throw invalid(errors);
    return withTenant(this.handle.db, ctx, async (tx) => {
      if (branchId) await this.access.forEntry(tx, ctx, branchId);
      const customer = await this.find(tx, ctx, customerId, true);
      if (customer.erased) throw new ConflictException({ message: 'The details of this customer were removed', code: 'CUSTOMER_ERASED' });
      const signed = type === 'receipt' ? -amount : amount;
      const { rowCount } = await tx.execute(sql`
        INSERT INTO crm.kadan_entry (org_id, id, customer_id, branch_id, entry_date, type, amount, mode, note, created_by)
        VALUES (${ctx.orgId}, ${id}, ${customerId}, ${branchId}, ${date}, ${type}, ${rupees(signed)}, ${mode}, ${note}, ${ctx.userId ?? null}) ON CONFLICT (org_id, id) DO NOTHING`);
      if (rowCount === 0) {
        const { rows: [there] } = await tx.execute<Row>(sql`SELECT customer_id, type, amount FROM crm.kadan_entry WHERE org_id = ${ctx.orgId} AND id = ${id}`);
        // Known by its id, and yet something else: nothing was written, and it must not look as if it was.
        if (there['customer_id'] !== customerId.toLowerCase() || there['type'] !== type || Number(there['amount']) !== signed) throw new ConflictException({ message: 'Another entry has this id', code: 'ENTRY_EXISTS' });
        return customer;
      }
      const after = await this.find(tx, ctx, customerId);
      await this.audit.record(tx, ctx, { entity: 'customer', entityId: customerId, action: type === 'receipt' ? 'kadan_received' : 'kadan_adjusted', reason: type === 'adjustment' ? (note as string) : undefined, before: { balance: customer.balance }, after: { balance: after.balance, entry: id, amount: signed, mode, date } });
      return after;
    });
  }

  /** At the person's wish (DPDP Act): what names them goes, what the books need stays. */
  async erase(ctx: TenantContext, id: string): Promise<Customer> {
    await this.permissions.require(ctx, 'crm.customer.erase');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const before = await this.find(tx, ctx, id, true);
      if (before.erased) return before;
      if (before.balance !== 0) throw new ConflictException({ message: 'The account is not settled', code: 'NOT_SETTLED' });
      await tx.execute(sql`UPDATE crm.customer SET name = '—', name_ta = NULL, phone = NULL, address = NULL, gstin = NULL, marketing_consent_at = NULL, erased_at = now(), updated_at = now() WHERE org_id = ${ctx.orgId} AND id = ${id}`);
      await this.audit.record(tx, ctx, { entity: 'customer', entityId: id, action: 'erase' });
      return this.find(tx, ctx, id);
    });
  }

  private query(ctx: TenantContext) {
    return sql`
      SELECT c.*, coalesce(k.balance, 0) AS balance, k.last_paid::text AS last_paid FROM crm.customer c
      LEFT JOIN (SELECT customer_id, sum(amount) AS balance, max(entry_date) FILTER (WHERE type = 'receipt') AS last_paid FROM crm.kadan_entry WHERE org_id = ${ctx.orgId} GROUP BY customer_id) k ON k.customer_id = c.id
      WHERE c.org_id = ${ctx.orgId}`;
  }

  /** `hold`: whoever changes the account at the same moment waits. */
  private async find(tx: Tx, ctx: TenantContext, id: string, hold = false): Promise<Customer> {
    const none = () => new NotFoundException({ message: 'Customer not found', code: 'CUSTOMER_NOT_FOUND' });
    if (!UUID.test(id)) throw none();
    if (hold) await tx.execute(sql`SELECT 1 FROM crm.customer WHERE org_id = ${ctx.orgId} AND id = ${id} FOR UPDATE`);
    const { rows: [row] } = await tx.execute<Row>(sql`${this.query(ctx)} AND c.id = ${id}`);
    if (!row) throw none();
    return view(row);
  }

  private async sayingWhoHasThePhone(ctx: TenantContext, phone: string | null | undefined, work: () => Promise<Customer>): Promise<Customer> {
    try {
      return await work();
    } catch (error) {
      const cause = (error as { cause?: { constraint?: string } }).cause ?? (error as { constraint?: string });
      if (cause.constraint !== 'customer_phone_uq') throw error;
      const { rows: [other] } = await withTenant(this.handle.db, ctx, (tx) => tx.execute<Row>(sql`SELECT id, name FROM crm.customer WHERE org_id = ${ctx.orgId} AND phone = ${phone ?? ''}`));
      throw new ConflictException({ message: 'Another customer has this phone number', code: 'CUSTOMER_PHONE', ...(other ? { customer: { id: other['id'], name: other['name'] } } : {}) });
    }
  }
}

function view(r: Row): Customer {
  const erased = r['erased_at'] !== null;
  return {
    id: r['id'] as string, name: erased ? '' : (r['name'] as string), nameTa: r['name_ta'] as string | null, phone: r['phone'] as string | null, address: r['address'] as string | null, gstin: r['gstin'] as string | null,
    limit: r['kadan_limit'] === null ? null : Number(r['kadan_limit']), language: r['language'] as Customer['language'], marketingConsentAt: r['marketing_consent_at'] ? new Date(r['marketing_consent_at'] as string).toISOString() : null, erased,
    balance: Number(r['balance']), lastPaidOn: r['last_paid'] as string | null,
  };
}
