import type { Sheet } from '@webshopify-one/contracts';
import { posDictionaries, receiptDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { stateTaxName } from '@webshopify-one/tax';
import type { BillLine } from './bill';
import { figure } from './receipt';
import type { KeptBill, KeptCredit } from './store';

const percent = (n: number) => `${Number(n.toFixed(3))}%`;
const inIndia = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = (date: string) => date.split('-').reverse().join('-');

/** A saved bill or credit note on A4: the particulars of rules 46, 46A, 49 and 53(1A), from the document alone, as on the receipt. */
export function sheetOf(doc: KeptBill | KeptCredit, lang: Lang): Sheet {
  const t = (key: string, params?: Record<string, string | number>) => translate(receiptDictionaries, lang, key, params);
  const unit = (code: string) => translate(posDictionaries, lang, `unit.${code}`);
  const { shop } = doc;
  const credit = doc.type === 'C' ? doc : null;
  const taxedLine = (l: BillLine) => l.ratePercent > 0 || l.cessPercent > 0;
  const withTax = doc.type === 'I' || doc.type === 'M' || (credit !== null && doc.lines.some(taxedLine));
  const inter = doc.place !== null;
  const stateTax = stateTaxName(shop.stateCode);
  const cess = doc.cessPaise > 0;
  const off = doc.lines.some((l) => l.discountPaise > 0);
  const hsn = shop.hsnDigits > 0 && doc.lines.some((l) => l.hsnCode);
  const state = (s: { state: string; stateCode: string }) => t('state', { state: s.state, code: s.stateCode });
  const taxOf = (l: BillLine) => l.cgstPaise + l.sgstPaise + l.igstPaise + l.cessPaise;
  const sum = (lines: readonly BillLine[], of: (l: BillLine) => number) => lines.reduce((n, l) => n + of(l), 0);

  const columns = [
    { text: '#', numeric: true }, { text: t('sheet.item'), numeric: false }, ...(hsn ? [{ text: 'HSN', numeric: false }] : []), { text: t('sheet.qty'), numeric: true }, { text: t(withTax ? 'sheet.priceWithTax' : 'sheet.price'), numeric: true },
    ...(off ? [{ text: t('discount'), numeric: true }] : []), ...(withTax ? [{ text: t('taxable'), numeric: true }, { text: 'GST', numeric: true }, { text: t('sheet.tax'), numeric: true }] : []), { text: t('sheet.amount'), numeric: true },
  ];
  const rows = doc.lines.map((l, i) => [
    String(i + 1), (lang === 'ta' && l.nameTa) || l.name, ...(hsn ? [l.hsnCode?.slice(0, shop.hsnDigits) ?? ''] : []), `${l.qtyMilli / 1000} ${unit(l.unit)}`, figure(l.pricePaise),
    ...(off ? [l.discountPaise > 0 ? figure(l.discountPaise) : ''] : []), ...(withTax ? [figure(l.taxablePaise), `${percent(l.ratePercent)}${l.cessPercent > 0 ? ` + ${t('cess')} ${percent(l.cessPercent)}` : ''}`, figure(taxOf(l))] : []), figure(l.totalPaise),
  ]);

  const rates = new Map<string, BillLine[]>();
  for (const l of doc.lines.filter(taxedLine)) rates.set(`${l.ratePercent}|${l.cessPercent}`, [...(rates.get(`${l.ratePercent}|${l.cessPercent}`) ?? []), l]);
  const free = doc.lines.filter((l) => !taxedLine(l));
  const taxes = withTax && {
    columns: ['GST', t('taxable'), ...(inter ? ['IGST'] : ['CGST', stateTax]), ...(cess ? [t('cess')] : [])],
    rows: [...rates.values()].sort((a, b) => a[0].ratePercent - b[0].ratePercent || a[0].cessPercent - b[0].cessPercent).map((g) => {
      const { ratePercent: rate, cessPercent } = g[0];
      const cell = (r: number, of: (l: BillLine) => number) => `${figure(sum(g, of))} (${percent(r)})`;
      return [percent(rate), figure(sum(g, (l) => l.taxablePaise)), ...(inter ? [cell(rate, (l) => l.igstPaise)] : [cell(rate / 2, (l) => l.cgstPaise), cell(rate / 2, (l) => l.sgstPaise)]), ...(cess ? [cell(cessPercent, (l) => l.cessPaise)] : [])];
    }),
  };

  const discount = sum(doc.lines, (l) => l.discountPaise);
  const sums = [
    ...(withTax ? [{ label: t('taxable'), value: figure(doc.taxablePaise - sum(free, (l) => l.taxablePaise)) }] : []),
    ...(withTax && free.length > 0 ? [{ label: t('exempt'), value: figure(sum(free, (l) => l.taxablePaise)) }] : []),
    ...(withTax ? [{ label: inter ? 'IGST' : `CGST + ${stateTax}`, value: figure(doc.cgstPaise + doc.sgstPaise + doc.igstPaise) }] : []),
    ...(cess ? [{ label: t('cess'), value: figure(doc.cessPaise) }] : []),
    ...(doc.roundOffPaise !== 0 ? [{ label: t('roundOff'), value: figure(doc.roundOffPaise) }] : []),
    { label: t('total'), value: `₹${figure(doc.grandPaise)}`, strong: true },
    ...(discount > 0 ? [{ label: t('discountAll'), value: figure(discount) }] : []),
  ];

  const r = doc.recipient;
  return {
    lang, title: t(`title.${doc.type}`), number: doc.number, test: shop.test ? t('test') : null, above: shop.taxMode === 'composition' ? t('composition') : null,
    shop: {
      name: (lang === 'ta' && shop.nameTa) || shop.name,
      lines: [shop.address, state(shop), ...(shop.phone ? [t('phone', { phone: shop.phone })] : []), ...(shop.gstin && shop.taxMode !== 'unregistered' ? [`GSTIN: ${shop.gstin}`] : []), ...(shop.fssai ? [`FSSAI: ${shop.fssai}`] : [])],
    },
    buyer: r && { label: t('sheet.buyer'), name: r.name, lines: [r.address, state(r), ...(r.gstin ? [`GSTIN: ${r.gstin}`] : [])] },
    facts: [
      { label: t('sheet.number'), value: doc.number }, { label: t('sheet.date'), value: `${day(doc.billDate)} ${inIndia.format(new Date(doc.createdAt))}` },
      ...(credit ? [{ label: t('sheet.against'), value: `${credit.against.number}, ${day(credit.against.billDate)}` }, { label: t('sheet.reason'), value: credit.reason }] : []),
      ...(doc.place ? [{ label: t('sheet.place'), value: `${doc.place.state} (${doc.place.stateCode})` }] : []),
    ],
    columns, rows, taxes: taxes || null, sums,
    payments: credit ? [{ label: `${t('refunded')} ${t(credit.mode)}`, value: figure(credit.grandPaise) }] : 'payments' in doc ? doc.payments.map((p) => ({ label: t(p.mode), value: figure(p.amountPaise) })) : [],
    notes: [...(withTax ? [t('included')] : []), ...(withTax && !credit ? [t('reverse')] : [])],
    sign: shop.taxMode === 'unregistered' ? null : t('sign', { shop: (lang === 'ta' && shop.nameTa) || shop.name }),
    // Rule 48(1) speaks of invoices; a bill of supply is asked for no marks.
    copies: doc.type !== 'I' && doc.type !== 'M' ? [] : [t('original'), t('sheet.duplicate'), t('sheet.triplicate')],
    fileName: doc.number.replace(/[^A-Za-z0-9]+/g, '-'),
  };
}
