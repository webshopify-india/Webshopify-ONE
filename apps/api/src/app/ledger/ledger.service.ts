import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { EXPENSE_CATEGORIES, MONEY_MODES } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { hasAtMostDecimals, isCalendarDay, todayInIndia } from '@webshopify-one/inventory';
import { isWords, oneLine } from '@webshopify-one/pos/bill';
import { sql, type SQL } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';

type Row = Record<string, unknown>;
type Fields = Record<string, unknown>;
type FieldError = { field: string; message: string; code: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECORD = 'ledger.expense.record';
const given = (v: unknown) => v !== undefined && v !== null && v !== '';
const invalid = (errors: FieldError[]) => new BadRequestException({ message: 'Some fields need attention', code: 'VALIDATION', errors });
/** The day in India of a moment. */
const dayOf = (column: SQL) => sql`(${column} AT TIME ZONE 'Asia/Kolkata')::date`;

/** What the shop spends, and the money of a drawer that is no expense (ADR-040). */
@Injectable()
export class LedgerService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly audit: AuditService,
  ) {}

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
}
