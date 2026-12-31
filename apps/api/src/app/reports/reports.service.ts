import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { GstReport, GstSums, GstTable } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { todayInIndia } from '@webshopify-one/inventory';
import { gstr1, gstr3b, hsnDigitsOf, stateName, type TurnoverBand, type DocRow, type Gstr1, type Gstr3b, type InwardDoc, type OutDoc, type OutLine, type TaxSums } from '@webshopify-one/tax';
import { sql, type SQL } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { SettingsService } from '../settings/settings.service';
import { xlsx, type Cell, type SheetOfCells } from './xlsx';

type Row = Record<string, unknown>;
export interface GstQuery { month?: string; months?: string; gstin?: string; test?: string }
/** A document of the period: what the form needs of it, and what the register shows. */
interface Doc extends OutDoc, TaxSums { type: string; terminal: string; year: string; sequence: number; taxMode: string; shopGstin: string | null; shopState: string; roundOffPaise: number }
/** A supplier's bill, or goods that went back to one. */
interface Bought extends InwardDoc { date: string; number: string | null; against: string | null; supplier: string; stateCode: string; roundOffPaise: number; grandPaise: number }
interface Gathered { report: GstReport; docs: Doc[]; tables: Gstr1; bought: Bought[]; summary: Gstr3b | null; credit: boolean }

const paise = (v: unknown) => Math.round(Number(v) * 100);
const taxOf = (r: Row): TaxSums => ({ taxablePaise: paise(r['taxable_value']), cgstPaise: paise(r['cgst']), sgstPaise: paise(r['sgst']), igstPaise: paise(r['igst']), cessPaise: paise(r['cess']) });
const rupees = (s: TaxSums): GstSums => ({ taxableValue: s.taxablePaise / 100, igst: s.igstPaise / 100, cgst: s.cgstPaise / 100, sgst: s.sgstPaise / 100, cess: s.cessPaise / 100 });
const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0);
const sums = (rows: readonly TaxSums[]): TaxSums => ({ taxablePaise: sum(rows, (r) => r.taxablePaise), igstPaise: sum(rows, (r) => r.igstPaise), cgstPaise: sum(rows, (r) => r.cgstPaise), sgstPaise: sum(rows, (r) => r.sgstPaise), cessPaise: sum(rows, (r) => r.cessPaise) });
const placeName = (code: string) => `${code}-${stateName(code) ?? ''}`;

/** What the accountant needs for GST: the tables of FORM GSTR-1 and GSTR-3B, and registers of sales and purchases (ADR-038, ADR-039). */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async gst(ctx: TenantContext, q: GstQuery): Promise<GstReport> {
    await this.permissions.require(ctx, 'ledger.report.view');
    return withTenant(this.handle.db, ctx, async (tx) => (await this.gather(tx, ctx, q)).report);
  }

  async gstWorkbook(ctx: TenantContext, q: GstQuery): Promise<{ name: string; file: Buffer }> {
    await this.permissions.require(ctx, 'ledger.export');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const g = await this.gather(tx, ctx, q), r = g.report;
      await this.audit.record(tx, ctx, { entity: 'gst_report', entityId: ctx.orgId, action: 'exported', after: { from: r.from, to: r.to, gstin: r.gstin, documents: g.docs.length, purchases: g.bought.length, test: r.test.included } });
      return { name: `${r.test.included ? 'TEST-' : ''}GST-${r.gstin ?? 'no-gstin'}-${r.from.slice(0, 7)}${r.from.slice(0, 7) === r.to.slice(0, 7) ? '' : `-to-${r.to.slice(0, 7)}`}.xlsx`, file: xlsx(sheetsOf(g)) };
    });
  }

  private async gather(tx: Tx, ctx: TenantContext, q: GstQuery): Promise<Gathered> {
    const { from, to } = period(q);
    const ids = await this.access.within(tx, ctx);
    const mine = (column: SQL) => (ids === null ? sql`true` : ids.length === 0 ? sql`false` : sql`${column} IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
    const line = sql`'unit', l.unit, 'hsn', l.hsn_code, 'rate', l.tax_rate_percent, 'exempt', l.tax_rate_percent = 0 AND c.code = 'EXEMPT'`;
    // Whether goods at 0% are exempt or nil rated stands on the product, not on the bill.
    const klass = sql`JOIN catalogue.variant v ON v.id = l.variant_id JOIN catalogue.product p ON p.id = v.product_id JOIN tax.tax_class c ON c.id = p.tax_class_id`;
    const { rows: bills } = await tx.execute<Row>(sql`
      SELECT b.*, b.bill_date::text AS day,
             (SELECT jsonb_agg(jsonb_build_object(${line}, 'qty', l.qty, 'taxable_value', l.taxable_value, 'cgst', l.cgst, 'sgst', l.sgst, 'igst', l.igst, 'cess', l.cess, 'line_total', l.line_total) ORDER BY l.line_no)
              FROM sales.bill_line l ${klass} WHERE l.org_id = b.org_id AND l.bill_id = b.id) AS lines
      FROM sales.bill b WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.bill_date BETWEEN ${from} AND ${to} ORDER BY b.bill_date, b.number`);
    const { rows: notes } = await tx.execute<Row>(sql`
      SELECT n.*, 'C' AS doc_type, n.note_date::text AS day, b.number AS bill_number, b.bill_date::text AS bill_day, b.grand_total AS bill_total,
             (SELECT jsonb_agg(jsonb_build_object(${line}, 'qty', x.qty, 'taxable_value', x.taxable_value, 'cgst', x.cgst, 'sgst', x.sgst, 'igst', x.igst, 'cess', x.cess, 'line_total', x.line_total) ORDER BY x.line_no)
              FROM sales.credit_line x JOIN sales.bill_line l ON l.org_id = x.org_id AND l.bill_id = x.bill_id AND l.line_no = x.line_no ${klass} WHERE x.org_id = n.org_id AND x.note_id = n.id) AS lines
      FROM sales.credit_note n JOIN sales.bill b ON b.org_id = n.org_id AND b.id = n.bill_id
      WHERE n.org_id = ${ctx.orgId} AND ${mine(sql`n.branch_id`)} AND n.note_date BETWEEN ${from} AND ${to} ORDER BY n.note_date, n.number`);

    const every = [...bills, ...notes];
    const isTest = (r: Row) => (r['shop'] as { test?: boolean }).test === true;
    const included = q.test === '1';
    const read = every.filter((r) => included || !isTest(r)).map(docOf);
    const gstins = [...new Set(read.flatMap((d) => (d.shopGstin ? [d.shopGstin] : [])))].sort();
    if (q.gstin && !gstins.includes(q.gstin)) throw new BadRequestException({ message: 'No bills of this GSTIN in the period', code: 'GSTIN_NOT_FOUND' });
    // Without a word on it: the registration used last; null only where no document has one. A shop may get its GSTIN in the middle of a month.
    const last = read.reduce<Doc | null>((a, d) => (d.shopGstin && (!a || d.date >= a.date) ? d : a), null);
    const { rows: [org] } = await tx.execute<Row>(sql`SELECT gst_scheme, gstin FROM core.organisation WHERE id = ${ctx.orgId}`);
    const now = org['gst_scheme'] === 'regular' ? (org['gstin'] as string | null) : null;
    // A month in which nothing was sold yet belongs to the registration the shop has now.
    const gstin = q.gstin ?? last?.shopGstin ?? (read.length ? null : now);
    const docs = read.filter((d) => d.shopGstin === gstin);
    const regular = docs.filter((d) => d.taxMode === 'regular');
    const tables = gstr1(regular, regular[0]?.shopState ?? '');

    const { rows: suppliers } = await tx.execute<Row>(sql`
      SELECT false AS back, b.bill_date::text AS day, b.supplier_invoice_no AS number, NULL AS against, s.name, s.gstin, s.state_code, s.state_code <> br.state_code AS inter, b.taxable_value, b.cgst, b.sgst, b.igst, b.cess, b.round_off, b.grand_total,
             (SELECT coalesce(sum(l.taxable_value), 0) FROM purchase.purchase_line l WHERE l.org_id = b.org_id AND l.bill_id = b.id AND l.tax_rate_percent = 0) AS untaxed
      FROM purchase.purchase_bill b JOIN purchase.supplier s ON s.org_id = b.org_id AND s.id = b.supplier_id JOIN core.branch br ON br.org_id = b.org_id AND br.id = b.branch_id
      WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.cancelled_at IS NULL AND b.bill_date BETWEEN ${from} AND ${to}
      UNION ALL
      SELECT true, r.return_date::text, r.reference, b.supplier_invoice_no, s.name, s.gstin, s.state_code, s.state_code <> br.state_code, r.taxable_value, r.cgst, r.sgst, r.igst, r.cess, 0, r.total,
             (SELECT coalesce(sum(x.taxable_value), 0) FROM purchase.purchase_return_line x JOIN purchase.purchase_line l ON l.org_id = x.org_id AND l.id = x.bill_line_id WHERE x.org_id = r.org_id AND x.return_id = r.id AND l.tax_rate_percent = 0)
      FROM purchase.purchase_return r JOIN purchase.purchase_bill b ON b.org_id = r.org_id AND b.id = r.bill_id JOIN purchase.supplier s ON s.org_id = r.org_id AND s.id = r.supplier_id JOIN core.branch br ON br.org_id = r.org_id AND br.id = r.branch_id
      WHERE r.org_id = ${ctx.orgId} AND ${mine(sql`r.branch_id`)} AND b.cancelled_at IS NULL AND r.return_date BETWEEN ${from} AND ${to}
      ORDER BY 2, 1, 5, 3`);
    const bought = suppliers.map((r): Bought => ({
      back: r['back'] as boolean, date: r['day'] as string, number: r['number'] as string | null, against: r['against'] as string | null, supplier: r['name'] as string, gstin: r['gstin'] as string | null, stateCode: r['state_code'] as string, interState: r['inter'] as boolean,
      untaxedPaise: paise(r['untaxed']), roundOffPaise: paise(r['round_off']), grandPaise: paise(r['grand_total']), ...taxOf(r),
    }));
    // Tax paid while the shop had no registration, or another one, is no credit of this one.
    const credit = gstin !== null && gstin === now;
    const summary = regular.length > 0 || credit ? gstr3b(tables, credit ? bought : []) : null;
    const got = bought.filter((b) => !b.back), gone = bought.filter((b) => b.back);

    const { rows: used } = await tx.execute<Row>(sql`
      WITH docs AS (
        SELECT terminal_id, doc_type, financial_year, sequence, bill_date AS day FROM sales.bill WHERE org_id = ${ctx.orgId} AND ${mine(sql`branch_id`)}
        UNION ALL SELECT terminal_id, 'C', financial_year, sequence, note_date FROM sales.credit_note WHERE org_id = ${ctx.orgId} AND ${mine(sql`branch_id`)}
      ), spans AS (
        SELECT terminal_id, doc_type, financial_year, max(sequence) AS last, coalesce(max(sequence) FILTER (WHERE day < ${from}), 0) AS before
        FROM docs WHERE day <= ${to} GROUP BY 1, 2, 3 HAVING bool_or(day >= ${from})
      )
      SELECT s.terminal_id, s.doc_type, s.financial_year, greatest(s.last - s.before, 0) - (SELECT count(*) FROM docs d WHERE d.terminal_id = s.terminal_id AND d.doc_type = s.doc_type AND d.financial_year = s.financial_year AND d.sequence > s.before AND d.sequence <= s.last)::int AS missing
      FROM spans s`);
    const missing = new Map(used.map((u) => [`${u['terminal_id']}|${u['doc_type']}|${u['financial_year']}`, Number(u['missing'])]));
    const series = new Map<string, Doc[]>();
    for (const d of docs) series.set(seriesOf(d), [...(series.get(seriesOf(d)) ?? []), d]);

    const { rows: silent } = await tx.execute<Row>(sql`
      SELECT t.code FROM core.terminal t WHERE t.org_id = ${ctx.orgId} AND t.status = 'active' AND ${mine(sql`t.branch_id`)}
        AND (t.last_sync_at IS NULL OR t.last_sync_at < least(now() - interval '15 minutes', ((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))) ORDER BY t.code`);
    const { rows: [refused] } = await tx.execute<Row>(sql`SELECT count(*)::int AS n FROM sales.counter_message m JOIN core.terminal t ON t.id = m.terminal_id WHERE m.org_id = ${ctx.orgId} AND m.status = 'refused' AND ${mine(sql`t.branch_id`)}`);

    const hsnDigits = hsnDigitsOf(((await this.settings.getIn(tx, ctx.orgId, 'gst.turnover')) as { band: TurnoverBand } | null)?.band ?? null);
    const table = (name: GstTable['table'], rows: readonly TaxSums[], count = rows.length): GstTable => ({ table: name, count, ...rupees(sums(rows)) });
    const documents = (rows: readonly DocRow[]) => new Set(rows.map((r) => r.number)).size;
    const sold = docs.filter((d) => !d.against), back = docs.filter((d) => d.against);
    return {
      docs: read, tables, bought, summary, credit,
      report: {
        from, to, gstin, gstins, partial: ids !== null, outside: read.length - docs.length,
        test: { documents: every.filter(isTest).length, included },
        files: regular.length > 0,
        bills: { count: sold.length, amount: sum(sold, (d) => d.grandPaise) / 100 },
        notes: { count: back.length, amount: sum(back, (d) => d.grandPaise) / 100 },
        tables: [table('b2b', tables.b2b, documents(tables.b2b)), table('b2cl', tables.b2cl, documents(tables.b2cl)), table('b2cs', tables.b2cs), table('cdnr', tables.cdnr, documents(tables.cdnr)), table('cdnur', tables.cdnur, documents(tables.cdnur))],
        nil: { nilRated: sum(tables.nil, (n) => n.nilPaise) / 100, exempt: sum(tables.nil, (n) => n.exemptPaise) / 100 },
        hsn: tables.hsn.map((h) => ({ registered: h.registered, hsnCode: h.hsnCode, uqc: h.uqc, ratePercent: h.ratePercent, qty: h.qtyMilli / 1000, value: h.valuePaise / 100, ...rupees(h) })),
        withoutHsn: sum(tables.hsn.filter((h) => !/^\d+$/.test(h.hsnCode ?? '') || (h.hsnCode as string).length < hsnDigits), (h) => h.valuePaise) / 100, hsnDigits,
        series: [...series.entries()].map(([key, of]) => {
          const inOrder = [...of].sort((a, b) => a.sequence - b.sequence);
          return { credit: of[0].type === 'C', first: inOrder[0].number, last: inOrder[inOrder.length - 1].number, count: of.length, missing: missing.get(key) ?? 0 };
        }).sort((a, b) => Number(a.credit) - Number(b.credit) || (a.first < b.first ? -1 : 1)),
        summary: summary && {
          outward: rupees(summary.outward), untaxed: summary.untaxedPaise / 100,
          interState: summary.interState.map((p) => ({ stateCode: p.place, state: stateName(p.place) ?? '', taxableValue: p.taxablePaise / 100, igst: p.igstPaise / 100 })),
          credit: credit ? rupees(summary.credit) : null,
          inwardUntaxed: { interState: summary.inwardUntaxed.interStatePaise / 100, intraState: summary.inwardUntaxed.intraStatePaise / 100 },
        },
        purchases: { count: got.length, amount: sum(got, (b) => b.grandPaise) / 100, returns: { count: gone.length, amount: sum(gone, (b) => b.grandPaise) / 100 }, taxWithoutGstin: sum(bought.filter((b) => b.gstin === null), (b) => (b.back ? -1 : 1) * (b.igstPaise + b.cgstPaise + b.sgstPaise + b.cessPaise)) / 100 },
        silent: silent.map((s) => s['code'] as string),
        refused: refused['n'] as number,
      },
    };
  }
}

const seriesOf = (d: Doc) => `${d.terminal}|${d.type}|${d.year}`;

function docOf(r: Row): Doc {
  const shop = r['shop'] as { gstin?: string | null; stateCode: string; taxMode: string };
  const buyer = r['recipient'] as { name?: string; gstin?: string } | null;
  return {
    type: r['doc_type'] as string, number: r['number'] as string, date: r['day'] as string, terminal: r['terminal_id'] as string, year: r['financial_year'] as string, sequence: r['sequence'] as number,
    gstin: buyer?.gstin ?? null, buyer: buyer?.name ?? null, place: r['place_of_supply'] as string | null, taxMode: shop.taxMode, shopGstin: shop.gstin ?? null, shopState: shop.stateCode,
    grandPaise: paise(r['grand_total']), roundOffPaise: paise(r['round_off']), ...taxOf(r),
    against: r['bill_number'] ? { number: r['bill_number'] as string, date: r['bill_day'] as string, grandPaise: paise(r['bill_total']) } : null,
    lines: ((r['lines'] as Row[] | null) ?? []).map((l): OutLine => ({ hsnCode: l['hsn'] as string | null, unit: l['unit'] as string, qtyMilli: Math.round(Number(l['qty']) * 1000), ratePercent: Number(l['rate']), exempt: l['exempt'] === true, totalPaise: paise(l['line_total']), ...taxOf(l) })),
  };
}

/** One month, or the three of a quarter; never one that has not begun. */
function period(q: GstQuery): { from: string; to: string } {
  const month = q.month || todayInIndia().slice(0, 7), months = Number(q.months ?? 1);
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month > todayInIndia().slice(0, 7)) throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'month', message: 'A month that has begun, as 2026-12' }] });
  const [year, m] = month.split('-').map(Number);
  if (months !== 1 && !(months === 3 && m % 3 === 1)) throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'months', message: 'One month, or three from January, April, July or October' }] });
  return { from: `${month}-01`, to: new Date(Date.UTC(year, m - 1 + months, 0)).toISOString().slice(0, 10) };
}

const TYPES: Readonly<Record<string, string>> = { I: 'Tax invoice', B: 'Bill of supply', M: 'Invoice-cum-bill of supply', S: 'Bill (not registered)', C: 'Credit note' };

/** In English, in the words of the portal: that is where the accountant types or compares them. */
function sheetsOf({ report: r, docs, tables: t, bought, summary: s3, credit }: Gathered): SheetOfCells[] {
  const day = (d: string) => d.split('-').reverse().join('-');
  const money = (n: number): Cell => ({ paise: n });
  const col = (title: string, width = 14) => ({ title, width });
  const TAX = [col('Taxable Value'), col('Integrated Tax'), col('Central Tax'), col('State/UT Tax'), col('Cess')];
  const tax = (s: TaxSums, sign = 1): Cell[] => [s.taxablePaise, s.igstPaise, s.cgstPaise, s.sgstPaise, s.cessPaise].map((n) => money(n === 0 ? 0 : sign * n));
  const about = [`${r.test.included ? 'WITH TEST BILLS - NOT FOR FILING. ' : ''}GSTIN ${r.gstin ?? 'none'}, ${day(r.from)} to ${day(r.to)}`];
  const buyers = [col('GSTIN of Recipient', 20), col('Receiver Name', 28)];
  const place = col('Place of Supply', 22);
  const buyer = (d: DocRow): Cell[] => [d.gstin, d.buyer];
  const listed = (name: string, rows: readonly DocRow[], withBuyer: boolean): SheetOfCells => ({ name, notes: about, columns: [...(withBuyer ? buyers : []), col('Invoice Number', 20), col('Invoice Date'), col('Invoice Value'), place, ...(withBuyer ? [col('Reverse Charge')] : []), col('Rate', 8), ...TAX], rows: rows.map((d) => [...(withBuyer ? buyer(d) : []), d.number, day(d.date), money(d.valuePaise), placeName(d.place), ...(withBuyer ? ['N'] : []), d.ratePercent, ...tax(d)]) });
  const noted = (name: string, rows: readonly DocRow[], withBuyer: boolean): SheetOfCells => ({ name, notes: about, columns: [...(withBuyer ? buyers : []), col('Note Number', 20), col('Note Date'), col('Note Type', 10), col('Note Value'), place, col('Rate', 8), ...TAX, col('Against Invoice', 20), col('Invoice Date')], rows: rows.map((d) => [...(withBuyer ? buyer(d) : []), d.number, day(d.date), 'C', money(d.valuePaise), placeName(d.place), d.ratePercent, ...tax(d), d.against?.number ?? null, d.against ? day(d.against.date) : null]) });
  const hsn = (name: string, registered: boolean): SheetOfCells => ({ name, notes: about, columns: [col('HSN', 12), col('UQC', 8), col('Total Quantity'), col('Total Value'), col('Rate', 8), ...TAX], rows: t.hsn.filter((h) => h.registered === registered).map((h) => [h.hsnCode, h.uqc, { milli: h.qtyMilli }, money(h.valuePaise), h.ratePercent, ...tax(h)]) });
  const nil = (interState: boolean, registered: boolean) => t.nil.find((n) => n.interState === interState && n.registered === registered);
  const all = (name: string, rows: readonly TaxSums[], sign = 1): Cell[] => [name, ...tax(sums(rows), sign)];
  const know: Cell[][] = [
    ...(r.partial ? [['Only the branches of the person who made this file: not enough for a return.']] : []),
    ...(r.outside ? [[`${r.outside} documents were made without this GSTIN: they are in the sales register only.`]] : []),
    ...(!r.files ? [['No bill of a shop under regular GST in this period: the tables of GSTR-1 are empty.']] : []),
    ...(r.test.documents && !r.test.included ? [[`${r.test.documents} documents of test counters are left out.`]] : []),
    ...(sum(r.series, (s) => s.missing) ? [[`${sum(r.series, (s) => s.missing)} numbers were used at a counter and have not arrived: see sheet docs.`]] : []),
    ...(r.silent.length ? [[`Not heard of since the period ended, or for a while: counter ${r.silent.join(', ')}.`]] : []),
    ...(r.refused ? [[`${r.refused} messages of counters were not taken: see the page Bills.`]] : []),
    ...(r.withoutHsn ? [[`Goods worth ${r.withoutHsn.toFixed(2)} were sold without an HSN code of ${r.hsnDigits} digits or more.`]] : []),
    ['Advances, exports, amendments of earlier periods and sales through e-commerce operators are not in this file.'],
    ['To be checked by the accountant before filing. Goods at 0% count as nil rated or exempt by what the product says today.'],
  ];
  return [
    { name: 'Summary', notes: about, columns: [col('Table of GSTR-1', 60), ...TAX], rows: [
      all('4A - Sales to registered buyers (b2b)', t.b2b), all('5 - Large sales to other States, buyers without GSTIN (b2cl)', t.b2cl), all('7 - Other sales to buyers without GSTIN, net (b2cs)', t.b2cs),
      ['8 - Nil rated and exempt, net (exemp)', money(sum(t.nil, (n) => n.nilPaise + n.exemptPaise))], all('9B - Credit notes to registered buyers (cdnr)', t.cdnr, -1), all('9B - Credit notes on large sales (cdnur)', t.cdnur, -1),
      all('12 - All of these by HSN', t.hsn), [], ...know] },
    { name: 'GSTR-3B', notes: about, columns: [col('Table of GSTR-3B', 60), ...TAX], rows: s3 ? [
      ['3.1(a) - Taxable outward supplies, net of credit notes', ...tax(s3.outward)], ['3.1(c) - Nil rated and exempt outward supplies, net', money(s3.untaxedPaise)],
      ...(s3.interState.length ? s3.interState.map((p): Cell[] => [`3.2 - of these to unregistered persons in ${placeName(p.place)}`, money(p.taxablePaise), money(p.igstPaise)]) : [['3.2 - Inter-State supplies to unregistered persons', money(0), money(0)] as Cell[]]),
      ...(credit ? [['4(A)(5) - Tax on bills of suppliers with a GSTIN, less goods returned', ...tax(s3.credit)] as Cell[]] : []),
      ['5 - Bought without tax from suppliers with a GSTIN, Inter-State', money(s3.inwardUntaxed.interStatePaise)], ['5 - Bought without tax from suppliers with a GSTIN, Intra-State', money(s3.inwardUntaxed.intraStatePaise)], [],
      ['The portal fills in tables 3.1 and 3.2 from GSTR-1 and table 4 from GSTR-2B. These figures come from the books of the shop and are there to be compared.'],
      ['Credit may be taken only for bills that GSTR-2B shows: compare the sheet Purchase register with it, bill by bill.'],
      ['Not taken off: credit that has to be given up, as for goods lost or written off, for own use, or for bills not paid within 180 days; and tax under reverse charge is not in this file.'],
    ] : [['No bill of a shop under regular GST in this period.']] },
    listed('b2b', t.b2b, true), listed('b2cl', t.b2cl, false),
    { name: 'b2cs', notes: about, columns: [place, col('Supply', 14), col('Rate', 8), ...TAX], rows: t.b2cs.map((p) => [placeName(p.place), p.interState ? 'Inter-State' : 'Intra-State', p.ratePercent, ...tax(p)]) },
    noted('cdnr', t.cdnr, true), noted('cdnur', t.cdnur, false),
    { name: 'exemp', notes: about, columns: [col('Description', 48), col('Nil Rated'), col('Exempted'), col('Non-GST')], rows: ([[true, true], [false, true], [true, false], [false, false]] as const).map(([inter, reg]) => [`${inter ? 'Inter' : 'Intra'}-State supplies to ${reg ? 'registered' : 'unregistered'} persons`, money(nil(inter, reg)?.nilPaise ?? 0), money(nil(inter, reg)?.exemptPaise ?? 0), money(0)]) },
    hsn('hsn(b2b)', true), hsn('hsn(b2c)', false),
    { name: 'docs', notes: about, columns: [col('Nature of Document', 30), col('From', 20), col('To', 20), col('Total Number'), col('Cancelled'), col('Not arrived')], rows: r.series.map((s) => [s.credit ? 'Credit Note' : 'Invoices for outward supply', s.first, s.last, s.count, 0, s.missing]) },
    { name: 'Sales register', notes: about, columns: [col('GSTIN of the shop', 20), col('Date'), col('Number', 20), col('Document', 28), col('Against', 20), ...buyers, place, ...TAX, col('Round off', 10), col('Total')], rows: docs.map((d) => { const sign = d.against ? -1 : 1; return [d.shopGstin, day(d.date), d.number, TYPES[d.type] ?? d.type, d.against?.number ?? null, d.gstin, d.buyer, placeName(d.place ?? d.shopState), ...tax(d, sign), money(d.roundOffPaise * sign || 0), money(d.grandPaise * sign)]; }) },
    { name: 'Purchase register', notes: about, columns: [col('Date'), col('Bill of the supplier', 22), col('Document', 12), col('Against', 22), col('GSTIN of Supplier', 20), col('Supplier', 28), col('State of Supplier', 22), ...TAX, col('Round off', 10), col('Total')], rows: bought.map((b) => { const sign = b.back ? -1 : 1; return [day(b.date), b.number, b.back ? 'Return' : 'Bill', b.against, b.gstin, b.supplier, placeName(b.stateCode), ...tax(b, sign), money(b.roundOffPaise * sign || 0), money(b.grandPaise * sign)]; }) },
  ];
}
