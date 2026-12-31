import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EXPENSE_CATEGORIES, MONEY_MODES, type DayBook, type DayBookEntry, type DrawerMove } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { hasAtMostDecimals, isCalendarDay, todayInIndia } from '@webshopify-one/inventory';
import { isWords, oneLine } from '@webshopify-one/pos/bill';
import { sql, type SQL } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { xlsx, type Cell } from '../reports/xlsx';
import { byCategory, byMode } from './day-book';

type Row = Record<string, unknown>;
type Fields = Record<string, unknown>;
type FieldError = { field: string; message: string; code: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECORD = 'ledger.expense.record';
const given = (v: unknown) => v !== undefined && v !== null && v !== '';
const invalid = (errors: FieldError[]) => new BadRequestException({ message: 'Some fields need attention', code: 'VALIDATION', errors });
/** The day in India of a moment. */
const dayOf = (column: SQL) => sql`(${column} AT TIME ZONE 'Asia/Kolkata')::date`;

/** Where the figures are taken from: a list of branches, or null for all, and with that what names no branch. */
interface Span { from: string; to: string; ids: readonly string[] | null }

/** The day book: the money of each day, and what the shop spends (ADR-040). Worked out from the documents each time, so that a late bill is in it. */
@Injectable()
export class LedgerService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly audit: AuditService,
  ) {}

  async dayBook(ctx: TenantContext, q: { day?: string; branchId?: string }): Promise<DayBook> {
    await this.permissions.require(ctx, 'ledger.report.view');
    const day = q.day || todayInIndia();
    if (!isCalendarDay(day) || day > todayInIndia()) throw new BadRequestException('day must be a calendar day, today or earlier');
    if (q.branchId && !UUID.test(q.branchId)) throw new BadRequestException('branchId must be a UUID');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const everywhere = (await this.access.within(tx, ctx)) === null;
      const ids = await this.access.within(tx, ctx, q.branchId || undefined);
      const span = { from: day, to: day, ids };
      const entries = await this.entries(tx, ctx, span);
      const mine = inBranches(ids);
      const { rows: [t] } = await tx.execute<Row>(sql`
        SELECT (SELECT coalesce(sum(grand_total), 0) FROM sales.bill b WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.bill_date = ${day}) AS sold,
               (SELECT count(*)::int FROM sales.bill b WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.bill_date = ${day} AND (b.shop->>'test')::boolean) AS tests,
               (SELECT coalesce(sum(grand_total), 0) FROM sales.credit_note n WHERE n.org_id = ${ctx.orgId} AND ${mine(sql`n.branch_id`)} AND n.note_date = ${day}) AS returned,
               (SELECT coalesce(sum(p.amount), 0) FROM sales.bill b JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.bill_date = ${day} AND p.mode = 'kadan') AS on_kadan,
               (SELECT coalesce(sum(grand_total), 0) FROM purchase.purchase_bill b WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.bill_date = ${day} AND b.cancelled_at IS NULL) AS bought,
               (SELECT coalesce(sum(total), 0) FROM purchase.purchase_return r WHERE r.org_id = ${ctx.orgId} AND ${mine(sql`r.branch_id`)} AND r.return_date = ${day}) AS sent_back`);
      // Told only to whoever sees the whole shop: it is not of any one branch.
      const { rows: [none] } = everywhere && ids !== null ? await tx.execute<Row>(sql`
        SELECT count(*)::int AS n, coalesce(sum(amount), 0) AS amount FROM (
          SELECT -amount AS amount FROM crm.kadan_entry WHERE org_id = ${ctx.orgId} AND type = 'receipt' AND branch_id IS NULL AND entry_date = ${day}
          UNION ALL SELECT -p.amount FROM purchase.supplier_payment p LEFT JOIN purchase.purchase_bill b ON b.org_id = p.org_id AND b.id = p.bill_id WHERE p.org_id = ${ctx.orgId} AND coalesce(p.branch_id, b.branch_id) IS NULL AND p.paid_on = ${day}
        ) x`) : { rows: [{ n: 0, amount: 0 }] };
      const { rows: silent } = await tx.execute<Row>(sql`
        SELECT t.code FROM core.terminal t WHERE t.org_id = ${ctx.orgId} AND t.status = 'active' AND ${mine(sql`t.branch_id`)}
          AND (t.last_sync_at IS NULL OR t.last_sync_at < least(now() - interval '15 minutes', ((${day}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))) ORDER BY t.code`);
      const month = { from: `${day.slice(0, 7)}-01`, to: monthEnd(day.slice(0, 7)), ids };
      return {
        day, branchId: q.branchId || null,
        trade: { sold: Number(t['sold']), returned: Number(t['returned']), onKadan: Number(t['on_kadan']), bought: Number(t['bought']), sentBack: Number(t['sent_back']) },
        byMode: byMode(entries), entries, moves: await this.moves(tx, ctx, span),
        elsewhere: { count: none['n'] as number, amount: Number(none['amount']) },
        month: byCategory(await this.expenses(tx, ctx, month)), silent: silent.map((s) => s['code'] as string), testBills: t['tests'] as number,
      };
    });
  }

  /** A month for the accountant: each day, each entry, and what was spent on what. */
  async workbook(ctx: TenantContext, q: { month?: string; branchId?: string }): Promise<{ name: string; file: Buffer }> {
    await this.permissions.require(ctx, 'ledger.export');
    const month = q.month || todayInIndia().slice(0, 7);
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month > todayInIndia().slice(0, 7)) throw invalid([{ field: 'month', message: 'A month that has begun, as 2026-12', code: 'MONTH' }]);
    if (q.branchId && !UUID.test(q.branchId)) throw new BadRequestException('branchId must be a UUID');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const span = { from: `${month}-01`, to: monthEnd(month), ids: await this.access.within(tx, ctx, q.branchId || undefined) };
      const entries = await this.entries(tx, ctx, span), moves = await this.moves(tx, ctx, span);
      await this.audit.record(tx, ctx, { entity: 'day_book', entityId: q.branchId || ctx.orgId, action: 'exported', after: { month, entries: entries.length } });
      const date = (d: string) => d.split('-').reverse().join('-');
      const rupees = (n: number): Cell => ({ paise: Math.round(n * 100) });
      const col = (title: string, width = 14) => ({ title, width });
      const about = [`Day book ${month}, ${span.ids === null ? 'the whole shop' : 'one branch or the branches of the person who made this file'}`];
      const live = entries.filter((e) => e.cancelled === null), used = byMode(live).map((m) => m.mode);
      const KIND = { sale: 'Sales', return: 'Returned goods', kadan: 'Paid on an account', supplier: 'Paid to a supplier', expense: 'Expense' };
      const name = (s: string) => s[0].toUpperCase() + s.slice(1);
      return {
        name: `Day-book-${month}.xlsx`,
        file: xlsx([
          { name: 'Days', notes: about, columns: [col('Date'), ...used.flatMap((m) => [col(`${name(m)} in`), col(`${name(m)} out`)]), col('In'), col('Out'), col('Of that expenses', 18)], rows: [...new Set(live.map((e) => e.date))].sort().map((d) => {
            const of = live.filter((e) => e.date === d), sums = byMode(of), total = (k: 'in' | 'out') => sums.reduce((n, m) => n + Math.round(m[k] * 100), 0) / 100;
            return [date(d), ...used.flatMap((m) => { const s = sums.find((x) => x.mode === m); return [rupees(s?.in ?? 0), rupees(s?.out ?? 0)]; }), rupees(total('in')), rupees(total('out')), rupees(byCategory(of).reduce((n, c) => n + c.amount, 0))];
          }) },
          { name: 'Entries', notes: about, columns: [col('Date'), col('What', 22), col('Paid by', 10), col('In'), col('Out'), col('Documents', 11), col('Counter', 10), col('Name', 28), col('For', 14), col('Note', 40), col('Cancelled because', 30)], rows: entries.map((e) => [date(e.date), KIND[e.kind], name(e.mode), e.amount > 0 ? rupees(e.amount) : null, e.amount < 0 ? rupees(-e.amount) : null, e.count, e.counter, e.who, e.category && name(e.category), e.note, e.cancelled]) },
          { name: 'Expenses', notes: about, columns: [col('For', 18), col('Amount')], rows: byCategory(entries).map((c) => [name(c.category), rupees(c.amount)]) },
          { name: 'Drawer, no expense', notes: [...about, 'Money put into or taken from a drawer that is in none of the sums.'], columns: [col('Date'), col('Counter', 10), col('In'), col('Out'), col('Reason', 40), col('By', 20), col('Decided', 24)], rows: moves.map((m) => [date(m.date), m.counter, m.amount > 0 ? rupees(m.amount) : null, m.amount < 0 ? rupees(-m.amount) : null, m.reason, m.by, m.setAside ? 'No expense' : 'Nobody has said yet']) },
        ]),
      };
    });
  }

  /** Something the shop paid for that is no goods; or, with a move, what the money taken from a drawer was for. */
  async spend(ctx: TenantContext, body: Fields): Promise<{ id: string }> {
    await this.permissions.require(ctx, RECORD);
    const errors: FieldError[] = [];
    const id = String(body['id'] ?? '').toLowerCase();
    if (!UUID.test(id)) errors.push({ field: 'id', message: 'A UUID, made by whoever records it', code: 'ID' });
    const category = String(body['category'] ?? '');
    if (!(EXPENSE_CATEGORIES as readonly string[]).includes(category)) errors.push({ field: 'category', message: 'What it was for, from the list', code: 'CATEGORY' });
    const note = given(body['note']) ? oneLine(String(body['note'])) : null;
    if ((note !== null && (!isWords(note) || note.length > 300)) || (category === 'other' && note === null)) errors.push({ field: 'note', message: 'What it was for, in words', code: 'WORDS' });
    const move = body['move'] as { shiftId?: unknown; line?: unknown } | undefined;
    const amount = Number(body['amount']), mode = move ? 'cash' : String(body['mode'] ?? '');
    const date = given(body['date']) ? String(body['date']) : todayInIndia();
    if (!move) {
      if (!given(body['amount']) || !Number.isFinite(amount) || amount <= 0 || amount > 1e9 || !hasAtMostDecimals(amount, 2)) errors.push({ field: 'amount', message: 'Rupees, more than zero, at most two decimals', code: 'AMOUNT' });
      if (!isCalendarDay(date) || date > todayInIndia()) errors.push({ field: 'date', message: 'A day, today or earlier', code: 'DATE' });
      if (mode === 'other' || !(MONEY_MODES as readonly string[]).includes(mode)) errors.push({ field: 'mode', message: 'Cash, UPI, card, bank or cheque', code: 'MODE' });
      if (!UUID.test(String(body['branchId'] ?? ''))) errors.push({ field: 'branchId', message: 'Branch id (UUID)', code: 'ID' });
    }
    if (errors.length) throw invalid(errors);
    return withTenant(this.handle.db, ctx, async (tx) => {
      // Of money from a drawer the counter has said the day, the amount and the branch.
      const from = move ? await this.move(tx, ctx, move) : null;
      if (from && Number(from['amount']) > 0) throw new ConflictException({ message: 'This money came in: it is no expense', code: 'MOVE_IN' });
      const what = from ? { branchId: from['branch_id'] as string, date: from['day'] as string, amount: -Number(from['amount']) } : { branchId: String(body['branchId']), date, amount };
      if (from) await this.access.require(tx, ctx, what.branchId);
      else await this.access.forEntry(tx, ctx, what.branchId);
      const { rows: [there] } = await tx.execute<Row>(sql`SELECT category, amount, mode, spent_on::text AS day, cancelled_at FROM ledger.expense WHERE org_id = ${ctx.orgId} AND id = ${id}`);
      if (there) {
        if (there['category'] !== category || Number(there['amount']) !== what.amount || there['mode'] !== mode || there['day'] !== what.date || there['cancelled_at'] !== null) throw new ConflictException({ message: 'Another entry has this id', code: 'ENTRY_EXISTS' });
        return { id };
      }
      const { rowCount } = await tx.execute(sql`
        INSERT INTO ledger.expense (org_id, id, branch_id, spent_on, category, amount, mode, note, shift_id, line_no, created_by)
        VALUES (${ctx.orgId}, ${id}, ${what.branchId}, ${what.date}, ${category}, ${what.amount.toFixed(2)}, ${mode}, ${note ?? (from ? (from['reason'] as string) : null)}, ${from ? (from['shift_id'] as string) : null}, ${from ? (from['line_no'] as number) : null}, ${ctx.userId ?? null})
        ON CONFLICT DO NOTHING`);
      if (!rowCount) throw new ConflictException({ message: 'This is an expense already', code: 'MOVE_TAKEN' });
      await this.audit.record(tx, ctx, { entity: 'expense', entityId: id, action: 'create', after: { ...what, category, mode, note, fromDrawer: from !== null } });
      return { id };
    });
  }

  async cancel(ctx: TenantContext, id: string, body: Fields): Promise<{ id: string }> {
    await this.permissions.require(ctx, RECORD);
    const reason = given(body['reason']) ? oneLine(String(body['reason'])) : '';
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Expense not found', code: 'EXPENSE_NOT_FOUND' });
    if (reason.length < 3 || reason.length > 300 || !isWords(reason)) throw invalid([{ field: 'reason', message: 'Say why, in 3 to 300 characters', code: 'WORDS' }]);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { rows: [e] } = await tx.execute<Row>(sql`SELECT branch_id, amount, category, cancelled_at FROM ledger.expense WHERE org_id = ${ctx.orgId} AND id = ${id}`);
      if (!e) throw new NotFoundException({ message: 'Expense not found', code: 'EXPENSE_NOT_FOUND' });
      await this.access.require(tx, ctx, e['branch_id'] as string);
      const { rowCount } = await tx.execute(sql`UPDATE ledger.expense SET cancelled_at = now(), cancelled_by = ${ctx.userId ?? null}, cancel_reason = ${reason} WHERE org_id = ${ctx.orgId} AND id = ${id} AND cancelled_at IS NULL`);
      if (!rowCount) throw new ConflictException({ message: 'This expense is cancelled already', code: 'EXPENSE_CANCELLED' });
      await this.audit.record(tx, ctx, { entity: 'expense', entityId: id, action: 'cancel', reason, before: { amount: Number(e['amount']), category: e['category'] } });
      return { id };
    });
  }

  /** Money of a drawer that is no expense. Said by mistake, it can still be made one. */
  async setAside(ctx: TenantContext, body: Fields): Promise<{ done: true }> {
    await this.permissions.require(ctx, RECORD);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const m = await this.move(tx, ctx, body);
      await this.access.require(tx, ctx, m['branch_id'] as string);
      const { rowCount } = await tx.execute(sql`INSERT INTO ledger.move_set_aside (org_id, shift_id, line_no, set_by) VALUES (${ctx.orgId}, ${m['shift_id']}, ${m['line_no']}, ${ctx.userId ?? null}) ON CONFLICT DO NOTHING`);
      if (rowCount) await this.audit.record(tx, ctx, { entity: 'drawer_move', entityId: m['shift_id'] as string, action: 'set_aside', after: { line: m['line_no'], amount: Number(m['amount']), reason: m['reason'] } });
      return { done: true };
    });
  }

  private async move(tx: Tx, ctx: TenantContext, of: { shiftId?: unknown; line?: unknown }): Promise<Row> {
    const gone = new NotFoundException({ message: 'No such money of a drawer', code: 'MOVE_NOT_FOUND' });
    if (!UUID.test(String(of.shiftId ?? '')) || !Number.isInteger(of.line)) throw gone;
    const { rows: [m] } = await tx.execute<Row>(sql`SELECT m.shift_id, m.line_no, m.amount, m.reason, ${dayOf(sql`m.at`)}::text AS day, s.branch_id FROM sales.cash_move m JOIN sales.shift s ON s.org_id = m.org_id AND s.id = m.shift_id WHERE m.org_id = ${ctx.orgId} AND m.shift_id = ${of.shiftId} AND m.line_no = ${of.line}`);
    if (!m) throw gone;
    return m;
  }

  private async entries(tx: Tx, ctx: TenantContext, s: Span): Promise<DayBookEntry[]> {
    const mine = inBranches(s.ids), org = ctx.orgId;
    const { rows } = await tx.execute<Row>(sql`
      SELECT 1 AS part, b.bill_date::text AS day, 'sale' AS kind, p.mode, sum(p.amount) AS amount, count(DISTINCT b.id)::int AS count, t.code AS counter, NULL AS who, NULL AS note
      FROM sales.bill b JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id JOIN core.terminal t ON t.id = b.terminal_id
      WHERE b.org_id = ${org} AND ${mine(sql`b.branch_id`)} AND b.bill_date BETWEEN ${s.from} AND ${s.to} AND p.mode <> 'kadan' GROUP BY 2, 4, 7
      UNION ALL
      SELECT 2, n.note_date::text, 'return', n.refund_mode, -sum(n.grand_total), count(*)::int, t.code, NULL, NULL
      FROM sales.credit_note n JOIN core.terminal t ON t.id = n.terminal_id
      WHERE n.org_id = ${org} AND ${mine(sql`n.branch_id`)} AND n.note_date BETWEEN ${s.from} AND ${s.to} AND n.refund_mode <> 'kadan' GROUP BY 2, 4, 7
      UNION ALL
      SELECT 3, k.entry_date::text, 'kadan', k.mode, -k.amount, NULL, t.code, c.name, k.note
      FROM crm.kadan_entry k JOIN crm.customer c ON c.org_id = k.org_id AND c.id = k.customer_id LEFT JOIN core.terminal t ON t.id = k.terminal_id
      WHERE k.org_id = ${org} AND k.type = 'receipt' AND ${mine(sql`k.branch_id`)} AND k.entry_date BETWEEN ${s.from} AND ${s.to}
      UNION ALL
      SELECT 4, p.paid_on::text, 'supplier', p.mode, -p.amount, NULL, NULL, x.name, coalesce(p.reference, p.note)
      FROM purchase.supplier_payment p JOIN purchase.supplier x ON x.org_id = p.org_id AND x.id = p.supplier_id LEFT JOIN purchase.purchase_bill b ON b.org_id = p.org_id AND b.id = p.bill_id
      WHERE p.org_id = ${org} AND ${mine(sql`coalesce(p.branch_id, b.branch_id)`)} AND p.paid_on BETWEEN ${s.from} AND ${s.to}
      ORDER BY 2, 1, 7, 4, 8`);
    const documents = rows.map((r): DayBookEntry => ({ date: r['day'] as string, kind: r['kind'] as DayBookEntry['kind'], mode: r['mode'] as DayBookEntry['mode'], amount: Number(r['amount']), count: r['count'] as number | null, counter: r['counter'] as string | null, who: r['who'] as string | null, note: r['note'] as string | null, category: null, id: null, fromDrawer: false, cancelled: null }));
    return [...documents, ...(await this.expenses(tx, ctx, s))].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  private async expenses(tx: Tx, ctx: TenantContext, s: Span): Promise<DayBookEntry[]> {
    const { rows } = await tx.execute<Row>(sql`
      SELECT e.id, e.spent_on::text AS day, e.category, e.amount, e.mode, e.note, e.cancel_reason, t.code AS counter FROM ledger.expense e
      LEFT JOIN sales.shift h ON h.org_id = e.org_id AND h.id = e.shift_id LEFT JOIN core.terminal t ON t.id = h.terminal_id
      WHERE e.org_id = ${ctx.orgId} AND ${inBranches(s.ids)(sql`e.branch_id`)} AND e.spent_on BETWEEN ${s.from} AND ${s.to} ORDER BY e.spent_on, e.created_at, e.id`);
    return rows.map((r) => ({ date: r['day'] as string, kind: 'expense', mode: r['mode'] as DayBookEntry['mode'], amount: -Number(r['amount']), count: null, counter: r['counter'] as string | null, who: null, note: r['note'] as string | null, category: r['category'] as DayBookEntry['category'], id: r['id'] as string, fromDrawer: r['counter'] !== null, cancelled: r['cancel_reason'] as string | null }));
  }

  private async moves(tx: Tx, ctx: TenantContext, s: Span): Promise<DrawerMove[]> {
    const { rows } = await tx.execute<Row>(sql`
      SELECT m.shift_id, m.line_no, m.at, ${dayOf(sql`m.at`)}::text AS day, m.by_name, m.amount, m.reason, t.code AS counter, a.set_at IS NOT NULL AS aside
      FROM sales.cash_move m JOIN sales.shift h ON h.org_id = m.org_id AND h.id = m.shift_id JOIN core.terminal t ON t.id = h.terminal_id
      LEFT JOIN ledger.move_set_aside a ON a.org_id = m.org_id AND a.shift_id = m.shift_id AND a.line_no = m.line_no
      WHERE m.org_id = ${ctx.orgId} AND ${inBranches(s.ids)(sql`h.branch_id`)} AND m.at >= (${s.from}::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND m.at < ((${s.to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
        AND NOT EXISTS (SELECT 1 FROM ledger.expense e WHERE e.org_id = m.org_id AND e.shift_id = m.shift_id AND e.line_no = m.line_no AND e.cancelled_at IS NULL)
      ORDER BY m.at, m.shift_id, m.line_no`);
    return rows.map((r) => ({ shiftId: r['shift_id'] as string, line: r['line_no'] as number, date: r['day'] as string, at: new Date(r['at'] as string).toISOString(), counter: r['counter'] as string, by: r['by_name'] as string | null, amount: Number(r['amount']), reason: r['reason'] as string, setAside: r['aside'] as boolean }));
  }
}

const inBranches = (ids: readonly string[] | null) => (column: SQL): SQL => (ids === null ? sql`true` : ids.length === 0 ? sql`false` : sql`${column} IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
