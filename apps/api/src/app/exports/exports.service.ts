import { ConflictException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ExportsView } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext } from '@webshopify-one/core';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import type { PoolClient } from 'pg';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { EXPORTED, type ExportTable } from './export-tables';
import { zipped, type ZipEntry } from './zip-stream';

type Row = Record<string, unknown>;
interface Column { name: string; type: string }
const MINUTES = 2;
/** Rows asked of the database at a time. */
const PAGE = 2_000;
/** Each holds a connection and a view of the database as it was; more would be felt at the counters. */
const AT_ONCE = 2;
const LONGEST_MS = 30 * 60_000;
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** Everything the shop has here, as one zip, made while it is sent (ADR-045). Owners only. */
@Injectable()
export class ExportsService {
  private readonly log = new Logger(ExportsService.name);
  private readonly running = new Set<string>();

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  /** The last downloads. */
  async list(ctx: TenantContext): Promise<ExportsView> {
    await this.permissions.require(ctx, 'core.data.export');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`SELECT t.used_at, t.finished_at, u.name FROM core.export_ticket t JOIN core."user" u ON u.id = t.requested_by WHERE t.org_id = ${ctx.orgId} AND t.used_at IS NOT NULL ORDER BY t.used_at DESC LIMIT 5`);
      return { last: rows.map((r) => ({ at: new Date(r['used_at'] as string).toISOString(), by: r['name'] as string, whole: r['finished_at'] !== null })) };
    });
  }

  /** A ticket for one download. It goes back in the body of a form, where no log writes it down. */
  async ask(ctx: TenantContext): Promise<{ ticket: string }> {
    await this.permissions.require(ctx, 'core.data.export');
    this.room(ctx.orgId);
    const ticket = Buffer.concat([Buffer.from(ctx.orgId.replace(/-/g, ''), 'hex'), randomBytes(24)]).toString('base64url');
    await withTenant(this.handle.db, ctx, async (tx) => {
      await tx.execute(sql`INSERT INTO core.export_ticket (org_id, token_hash, requested_by, expires_at) VALUES (${ctx.orgId}, ${hashOf(ticket)}, ${ctx.userId}, now() + ${MINUTES} * interval '1 minute')`);
      await this.audit.record(tx, ctx, { entity: 'organisation', entityId: ctx.orgId, action: 'data_export' });
    });
    return { ticket };
  }

  async open(ticket: unknown): Promise<{ name: string; file: Readable }> {
    const gone = () => new NotFoundException({ message: 'This download was used already or waited too long', code: 'TICKET_GONE' });
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{54}$/.test(ticket)) throw gone();
    const orgId = Buffer.from(ticket, 'base64url').subarray(0, 16).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    this.room(orgId);
    this.running.add(orgId);
    try {
      const hash = hashOf(ticket);
      const { rowCount } = await withTenant(this.handle.db, { orgId }, (tx) => tx.execute(sql`UPDATE core.export_ticket SET used_at = now() WHERE org_id = ${orgId} AND token_hash = ${hash} AND used_at IS NULL AND expires_at > now()`));
      if (!rowCount) throw gone();
      const file = Readable.from(this.bytes(orgId, hash), { objectMode: false });
      const late = setTimeout(() => file.destroy(new Error('an export took too long')), LONGEST_MS);
      file.once('close', () => clearTimeout(late));
      return { name: `Webshopify-One-${new Date().toISOString().slice(0, 10)}.zip`, file };
    } catch (error) {
      this.running.delete(orgId);
      throw error;
    }
  }

  private room(orgId: string): void {
    if (this.running.has(orgId)) throw new ConflictException({ message: 'A download of this shop is under way', code: 'EXPORT_RUNNING' });
    if (this.running.size >= AT_ONCE) throw new HttpException({ message: 'Others are downloading right now', code: 'EXPORT_BUSY' }, 503);
  }

  private async *bytes(orgId: string, hash: string): AsyncGenerator<Buffer> {
    let client: PoolClient | null = null, broken: Error | undefined;
    const count = { rows: 0 };
    try {
      client = await this.handle.pool.connect();
      // One view of the database for all tables, however long it takes, and no way to change anything.
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
      yield* zipped(this.entries(client, orgId, count));
      await withTenant(this.handle.db, { orgId }, (tx) => tx.execute(sql`UPDATE core.export_ticket SET finished_at = now(), rows = ${count.rows} WHERE org_id = ${orgId} AND token_hash = ${hash}`));
    } catch (error) {
      broken = error as Error;
      this.log.error({ message: 'an export broke off', orgId, error: broken.message });
      throw error;
    } finally {
      this.running.delete(orgId);
      await client?.query('ROLLBACK').catch((error: Error) => (broken = error));
      client?.release(broken);
    }
  }

  private async *entries(client: PoolClient, orgId: string, count: { rows: number }): AsyncGenerator<ZipEntry> {
    const { rows: [shop] } = await client.query<Row>(`SELECT to_jsonb(o) AS o, now() AS at FROM (SELECT id, legal_name, trade_name, trade_name_ta, gstin, gst_scheme, pan, state_code, default_language, status, settings, created_at, updated_at FROM core.organisation WHERE id = $1) o`, [orgId]);
    const made = new Date(shop['at'] as string).toISOString();
    yield { name: 'README.txt', text: () => [README(made)] };
    yield { name: 'json/core.organisation.json', text: () => [`${JSON.stringify([shop['o']], null, 1)}\n`] };
    // Who the ids in other tables stand for.
    const { rows: people } = await client.query<Row>(`SELECT u.id, u.name, u.phone, m.role, m.status FROM core.membership m JOIN core."user" u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY u.name, u.id`, [orgId]);
    yield { name: 'json/people.json', text: () => [`${JSON.stringify(people, null, 1)}\n`] };
    yield { name: 'csv/people.csv', text: () => [csvLine(['id', 'name', 'phone', 'role', 'status'], true), ...people.map((p) => csvLine([p['id'], guarded(p['name']), guarded(p['phone']), p['role'], p['status']] as Array<string | null>))] };
    // Rates belong to no shop, and its bills cannot be read without them.
    yield* this.table(client, 'tax.tax_rate', await this.columns(client, 'tax.tax_rate', []), 'EXISTS (SELECT 1 FROM tax.tax_class c WHERE c.id = t.tax_class_id AND (c.org_id = $1 OR c.org_id IS NULL))', orgId, count, []);
    const files: Array<{ table: string; rows: number }> = [];
    for (const table of EXPORTED) yield* this.table(client, table.name, await this.columns(client, table.name, table.omit ?? []), whose(table), orgId, count, files);
    const { rows: pictures } = await client.query<Row>('SELECT id FROM sites.picture WHERE org_id = $1 ORDER BY id', [orgId]);
    for (const { id } of pictures) yield { name: `pictures/${id}.webp`, text: async function* () { yield (await client.query<{ file: Buffer }>('SELECT coalesce(large, small) AS file FROM sites.picture WHERE org_id = $1 AND id = $2', [orgId, id])).rows[0].file; } };
    yield { name: 'manifest.json', text: () => [`${JSON.stringify({ made, organisation: orgId, complete: true, tables: files }, null, 1)}\n`] };
  }

  /** One table twice: as CSV for a spreadsheet, and as JSON, exactly as it is. */
  private async *table(client: PoolClient, name: string, columns: Column[], where: string, orgId: string, count: { rows: number }, files: Array<{ table: string; rows: number }>): AsyncGenerator<ZipEntry> {
    const from = `FROM ${name} t WHERE ${where} ORDER BY ${(await this.key(client, name)).map((k) => `t."${k}"`).join(', ')}`;
    const list = columns.map((c) => `t."${c.name}"`);
    let rows = 0;
    const text = columns.map((c) => ['text', 'jsonb'].includes(c.type));
    yield {
      name: `csv/${name}.csv`,
      text: async function* () {
        yield csvLine(columns.map((c) => c.name), true);
        for await (const page of pages<Array<string | null>>(client, `SELECT ${list.map((c) => `${c}::text`).join(', ')} ${from}`, orgId)) {
          rows += page.length;
          yield page.map((r) => csvLine(r.map((v, i) => (text[i] ? guarded(v) : v)))).join('');
        }
      },
    };
    yield {
      name: `json/${name}.json`,
      text: async function* () {
        let first = true;
        yield '[';
        for await (const page of pages<[string]>(client, `SELECT row_to_json(x)::text FROM (SELECT ${list.join(', ')} ${from}) x`, orgId)) {
          yield `${first ? '\n' : ',\n'}${page.map(([r]) => r).join(',\n')}`;
          first = false;
        }
        yield '\n]\n';
      },
    };
    count.rows += rows;
    files.push({ table: name, rows });
  }

  private async columns(client: PoolClient, table: string, omit: readonly string[]): Promise<Column[]> {
    const { rows } = await client.query<Column>(`SELECT a.attname AS name, t.typname AS type FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attname <> ALL ($2) ORDER BY a.attnum`, [table, omit]);
    return rows;
  }

  private async key(client: PoolClient, table: string): Promise<string[]> {
    const { rows } = await client.query<{ name: string }>(`SELECT a.attname AS name FROM pg_index i JOIN unnest(i.indkey::int[]) WITH ORDINALITY k(n, o) ON true JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY k.o`, [table]);
    return rows.map((r) => r.name);
  }
}

const whose = (t: ExportTable) => (t.shared ? '(t.org_id = $1 OR t.org_id IS NULL)' : 't.org_id = $1');

/** The answer a page at a time: the next one is fetched when the one before has gone out. */
async function* pages<T>(client: PoolClient, query: string, orgId: string): AsyncGenerator<T[]> {
  await client.query({ text: `DECLARE export_rows NO SCROLL CURSOR FOR ${query}`, values: [orgId] });
  for (;;) {
    const { rows } = await client.query({ text: `FETCH FORWARD ${PAGE} FROM export_rows`, rowMode: 'array' });
    if (rows.length > 0) yield rows as T[];
    if (rows.length < PAGE) break;
  }
  await client.query('CLOSE export_rows');
}

/** A spreadsheet takes text that begins like this for a formula, and works it out. The JSON has it as it is. */
const guarded = <T>(v: T): T | string => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
/** Before the first line the mark by which Excel knows that Tamil is coming. */
const csvLine = (cells: ReadonlyArray<string | null>, first = false) => `${first ? '\ufeff' : ''}${cells.map((c) => (c === null ? '' : /[",\r\n]/.test(c) || c === '' ? `"${c.replace(/"/g, '""')}"` : c)).join(',')}\r\n`;

const README = (made: string) => `WEBSHOPIFY ONE
All data of your shop, as it was at ${made}.

csv/   One file for each table, for Excel or LibreOffice. Text that begins with = + - or @ has a ' before it, so that a
       spreadsheet does not take it for a formula. An empty cell is "not given"; "" is an empty text.
json/  The same tables, exactly as they are, for another program.
pictures/  The pictures of your website; sites.picture says which item each belongs to.
manifest.json  How many rows each table has. If it is missing, the download broke off.

Amounts are rupees, times are given with their zone. An "id" in one table is the "..._id" in another: sales.bill_line
belongs to sales.bill by bill_id. csv/people.csv says who worked here.
Not in it, for your safety: PINs, sign-in codes and the secrets of counters and links.
These files hold names and phone numbers of customers. Keep them safe, and delete them when you do not need them.

உங்கள் கடையின் எல்லாத் தகவல்களும், ${made} நேரத்தில் இருந்தபடி.

csv/   ஒவ்வோர் அட்டவணைக்கும் ஒரு கோப்பு; Excel அல்லது LibreOffice-ல் திறக்கலாம்.
json/  அதே அட்டவணைகள், வேறு மென்பொருளுக்கு.
pictures/  உங்கள் இணையதளத்தின் படங்கள்; எது எந்தப் பொருளுக்கு என்று sites.picture சொல்லும்.
manifest.json  ஒவ்வொன்றிலும் எத்தனை வரிகள் என்று இருக்கும். இது இல்லையென்றால் பதிவிறக்கம் பாதியில் நின்றுவிட்டது.

பாதுகாப்புக்காக PIN, உள்நுழைவுக் குறியீடுகள், கவுண்டர் ரகசியங்கள் இதில் இல்லை.
வாடிக்கையாளர்களின் பெயர்களும் எண்களும் இதில் உள்ளன. பத்திரமாக வையுங்கள்; தேவை முடிந்ததும் நீக்கிவிடுங்கள்.
`;
