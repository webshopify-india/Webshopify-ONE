import { posDictionaries, receiptDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { type BillLine } from './bill';
import { stateTaxName } from '@webshopify-one/tax';
import type { ReceiptRow } from './receipt-row';
import type { KeptBill, KeptCredit, KeptReceipt } from './store';

const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Figures without the sign of the rupee: no printer's own letters have it. */
export const figure = (paise: number) => money.format(paise / 100);
const percent = (n: number) => `${Number(n.toFixed(3))}%`;

const inIndia = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/**
 * What a receipt says, from the saved bill alone. The particulars are those of rules 46, 46A and 49 of the CGST Rules
 * for goods sold over the counter within the State, and of rule 53(1A) for a credit note; the FSSAI number by its orders of 2021.
 */
export function receiptRows(bill: KeptBill | KeptCredit | KeptReceipt, lang: Lang): ReceiptRow[] {
  if (bill.type === 'R') return paymentRows(bill, lang);
  const t = (key: string, params?: Record<string, string | number>) => translate(receiptDictionaries, lang, key, params);
  const unit = (code: string) => translate(posDictionaries, lang, `unit.${code}`);
  const { shop } = bill;
  const shopName = (lang === 'ta' && shop.nameTa) || shop.name;
  const credit = bill.type === 'C' ? bill : null;
  const withTax = bill.type === 'I' || bill.type === 'M' || (bill.type === 'C' && bill.lines.some((l) => l.ratePercent > 0 || l.cessPercent > 0));
  const inter = (bill.place ?? null) !== null;
  const stateTax = stateTaxName(shop.stateCode);
  const day = (date: string) => date.split('-').reverse().join('-');
  const centre = (text: string, more: { bold?: boolean; big?: boolean } = {}): ReceiptRow => ({ kind: 'text', align: 'centre', text, ...more });
  const left = (text: string): ReceiptRow => ({ kind: 'text', text });
  const rows: ReceiptRow[] = [];

  // Rule 5(1)(f): at the top.
  if (shop.taxMode === 'composition') rows.push(centre(t('composition')));
  if (shop.test) rows.push(centre(t('test'), { bold: true }));
  rows.push(centre(shopName, { bold: true, big: true }), centre(shop.address), centre(t('state', { state: shop.state, code: shop.stateCode })));
  if (shop.phone) rows.push(centre(t('phone', { phone: shop.phone })));
  if (shop.gstin && shop.taxMode !== 'unregistered') rows.push(centre(`GSTIN: ${shop.gstin}`));
  if (shop.fssai) rows.push(centre(`FSSAI: ${shop.fssai}`));
  rows.push({ kind: 'space' }, centre(t(`title.${bill.type}`), { bold: true }));
  if (bill.printed > 0) rows.push(centre(t('copy'), { bold: true }));
  else if (withTax && !credit) rows.push(centre(t('original')));
  rows.push({ kind: 'rule' }, left(t(credit ? 'numberC' : 'number', { number: bill.number })), left(t('date', { date: `${day(bill.billDate)} ${inIndia.format(new Date(bill.createdAt))}` })));
  if (credit) rows.push(left(t('against', { number: credit.against.number, date: day(credit.against.billDate) })));
  if (bill.recipient) {
    const r = bill.recipient;
    rows.push(left(`${t('to')} ${r.name}`), left(r.address), left(t('state', { state: r.state, code: r.stateCode })));
    if (r.gstin) rows.push(left(`GSTIN: ${r.gstin}`));
  }
  // Rule 46(n): named when it is another State.
  if (bill.place) rows.push(left(t('place', { state: bill.place.state, code: bill.place.stateCode })));

  rows.push({ kind: 'rule' });
  for (const l of bill.lines) rows.push(...lineRows(l));
  function lineRows(l: BillLine): ReceiptRow[] {
    const facts = [`${l.qtyMilli / 1000} ${unit(l.unit)} x ${figure(l.pricePaise)}`];
    if (l.hsnCode && shop.hsnDigits > 0) facts.push(`HSN ${l.hsnCode.slice(0, shop.hsnDigits)}`);
    if (withTax) facts.push(`GST ${percent(l.ratePercent)}${l.cessPercent > 0 ? ` + ${t('cess')} ${percent(l.cessPercent)}` : ''}`);
    const out: ReceiptRow[] = [{ kind: 'text', text: (lang === 'ta' && l.nameTa) || l.name, bold: true }, { kind: 'pair', left: facts, right: figure(l.totalPaise + l.discountPaise) }];
    if (l.discountPaise > 0) out.push({ kind: 'pair', left: [t('discount')], right: `-${figure(l.discountPaise)}` });
    return out;
  }

  rows.push({ kind: 'rule' });
  if (withTax) {
    // Tax by rate, central and State apart, as rule 46(k) to (m) asks; goods without tax by their value (rule 49(g)).
    const byRate = new Map<string, BillLine[]>();
    for (const l of bill.lines) if (l.ratePercent > 0 || l.cessPercent > 0) byRate.set(`${l.ratePercent}|${l.cessPercent}`, [...(byRate.get(`${l.ratePercent}|${l.cessPercent}`) ?? []), l]);
    const sum = (lines: BillLine[], key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'cessPaise') => figure(lines.reduce((n, l) => n + l[key], 0));
    const cess = bill.cessPaise > 0;
    const groups = [...byRate.values()].sort((a, b) => a[0].ratePercent - b[0].ratePercent || a[0].cessPercent - b[0].cessPercent);
    rows.push({
      kind: 'table',
      head: [t('rate'), t('value'), ...(inter ? ['IGST'] : ['CGST', stateTax]), ...(cess ? [t('cess')] : [])],
      rows: groups.map((g) => [
        percent(g[0].ratePercent), sum(g, 'taxablePaise'),
        ...(inter ? [sum(g, 'igstPaise')] : [sum(g, 'cgstPaise'), sum(g, 'sgstPaise')]), ...(cess ? [sum(g, 'cessPaise')] : []),
      ]),
    });
    for (const g of groups) rows.push(left(`${inter ? `IGST ${percent(g[0].ratePercent)}` : `${percent(g[0].ratePercent)} = CGST ${percent(g[0].ratePercent / 2)} + ${stateTax} ${percent(g[0].ratePercent / 2)}`}${g[0].cessPercent > 0 ? `; ${t('cess')} ${percent(g[0].cessPercent)}` : ''}`));
    const free = bill.lines.filter((l) => l.ratePercent === 0 && l.cessPercent === 0);
    rows.push({ kind: 'pair', left: [t('taxable')], right: figure(bill.taxablePaise - free.reduce((n, l) => n + l.taxablePaise, 0)) });
    if (free.length > 0) rows.push({ kind: 'pair', left: [t('exempt')], right: sum(free, 'taxablePaise') });
    rows.push({ kind: 'pair', left: [inter ? 'IGST' : `CGST + ${stateTax}`], right: figure(bill.cgstPaise + bill.sgstPaise + (bill.igstPaise ?? 0)) });
    if (cess) rows.push({ kind: 'pair', left: [t('cess')], right: figure(bill.cessPaise) });
  }
  rows.push({ kind: 'pair', left: [t('items', { count: bill.lines.length })], right: figure(bill.grandPaise - bill.roundOffPaise) });
  const off = bill.lines.reduce((n, l) => n + l.discountPaise, 0);
  if (off > 0) rows.push({ kind: 'pair', left: [t('discountAll')], right: figure(off) });
  if (bill.roundOffPaise !== 0) rows.push({ kind: 'pair', left: [t('roundOff')], right: figure(bill.roundOffPaise) });
  rows.push({ kind: 'pair', left: [t('total')], right: `Rs ${figure(bill.grandPaise)}`, bold: true, big: true }, { kind: 'rule' });
  if (credit) rows.push({ kind: 'pair', left: [`${t('refunded')} ${t(credit.mode)}`], right: figure(credit.grandPaise) }, left(t('reason', { reason: credit.reason })));
  for (const p of 'payments' in bill ? bill.payments : []) {
    rows.push({ kind: 'pair', left: [t(p.mode)], right: figure(p.amountPaise) });
    if (p.tenderedPaise !== undefined && p.tenderedPaise > p.amountPaise) {
      rows.push({ kind: 'pair', left: [t('given')], right: figure(p.tenderedPaise) }, { kind: 'pair', left: [t('change')], right: figure(p.tenderedPaise - p.amountPaise), bold: true });
    }
  }
  if ('customer' in bill && bill.customer && bill.payments.some((p) => p.mode === 'kadan')) {
    const c = bill.customer;
    rows.push(left(t('account', { name: (lang === 'ta' && c.nameTa) || c.name })), { kind: 'pair', left: [t('owed')], right: figure(c.owedPaise), bold: true });
  }
  if (withTax) rows.push(left(t('included')));
  if (withTax && !credit) rows.push(left(t('reverse')));
  // Rules 46(q) and 49(h). Whether a printed receipt may go without is a question for the accountant.
  if (shop.taxMode !== 'unregistered') rows.push({ kind: 'space' }, left(t('sign', { shop: shopName })), { kind: 'space' });
  if (!credit) rows.push(centre(t('thanks')));
  return rows;
}

/** What a customer gets for money paid on their account. It is no bill: nothing was sold. */
function paymentRows(r: KeptReceipt, lang: Lang): ReceiptRow[] {
  const t = (key: string, params?: Record<string, string | number>) => translate(receiptDictionaries, lang, key, params);
  const centre = (text: string, more: { bold?: boolean; big?: boolean } = {}): ReceiptRow => ({ kind: 'text', align: 'centre', text, ...more });
  const owed = r.customer.owedPaise;
  return [
    ...(r.shop.test ? [centre(t('test'), { bold: true })] : []),
    centre((lang === 'ta' && r.shop.nameTa) || r.shop.name, { bold: true, big: true }), centre(r.shop.address), ...(r.shop.phone ? [centre(t('phone', { phone: r.shop.phone }))] : []),
    { kind: 'space' }, centre(t('title.R'), { bold: true }), ...(r.printed > 0 ? [centre(t('copy'), { bold: true })] : []), { kind: 'rule' },
    { kind: 'text', text: t('numberR', { number: r.number }) }, { kind: 'text', text: t('date', { date: `${r.billDate.split('-').reverse().join('-')} ${inIndia.format(new Date(r.createdAt))}` }) },
    { kind: 'text', text: t('account', { name: (lang === 'ta' && r.customer.nameTa) || r.customer.name }) }, { kind: 'rule' },
    { kind: 'pair', left: [`${t('received')} (${t(r.mode)})`], right: `Rs ${figure(r.amountPaise)}`, bold: true, big: true },
    { kind: 'pair', left: [t(owed < 0 ? 'advance' : 'owed')], right: figure(Math.abs(owed)), bold: true }, centre(t('thanks')),
  ];
}

/** A page to try a printer with: big and small letters, a sum at the right edge and marks at both. It is no bill. */
export function testRows(lang: Lang, paperMm: number): ReceiptRow[] {
  const t = (key: string, params?: Record<string, string | number>) => translate(receiptDictionaries, lang, key, params);
  return [
    { kind: 'text', align: 'centre', text: 'Webshopify One', bold: true, big: true },
    { kind: 'text', align: 'centre', text: t('page.title'), bold: true },
    { kind: 'text', align: 'centre', text: t('test') },
    { kind: 'rule' },
    { kind: 'pair', left: [t('page.paper')], right: `${paperMm} mm` },
    { kind: 'pair', left: [t('total')], right: `Rs ${figure(123_456_700)}`, bold: true },
    { kind: 'rule' },
    { kind: 'pair', left: ['<<<'], right: '>>>' },
    { kind: 'text', text: t('page.edges') },
    { kind: 'text', text: t('page.cut') },
  ];
}

/** Can the printer write it with its own letters? They are sure only for plain ASCII. */
export const isPlain = (rows: readonly ReceiptRow[]) =>
  rows.every((r) => !/[^\x20-\x7e]/.test(r.kind === 'text' ? r.text : r.kind === 'pair' ? [...r.left, r.right].join('') : r.kind === 'table' ? [...r.head, ...r.rows.flat()].join('') : ''));
