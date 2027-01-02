//! What the accountant needs for GST (ADR-038, ADR-039, ADR-060): a month or a quarter in the tables of the portal, as the
//! screen shows it and as a file, with registers of sales and purchases.

use crate::gallery::{away_as, refused};
use crate::gst::{Against, Bought, Doc, DocRow, Gstr1, Gstr3b, HsnRow, Tax, gstr1, gstr3b, state_name, sums};
use crate::reports::{Month, SHOP, Scope, file, mine, rupees, scope, silent, today, written};
use crate::stock::{given, qty};
use crate::web::Parts;
use crate::xlsx::{Cell, Sheet, col, wide};
use crate::{Failed, api, db::reading, goods::note};
use axum::Json;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use deadpool_postgres::Transaction;
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap, HashSet};

type Asked = HashMap<String, String>;
/// How the shop's turnover stands, which decides how many digits of the HSN code it has to write.
const TURNOVER: &str = "gst.turnover";

fn away(why: Failed) -> Response {
    away_as(why, "the report for GST", "AWAY", "This does not work right now")
}

/// Numbers of one counter and one kind in one year.
struct Series {
    credit: bool,
    first: String,
    last: String,
    count: usize,
    missing: i64,
}

struct Gathered {
    from: String,
    to: String,
    gstin: Option<String>,
    gstins: Vec<String>,
    /// All of the period, as the register lists them; the tables have only those of this registration.
    docs: Vec<Doc>,
    partial: bool,
    tests: usize,
    included: bool,
    /// Whether any of it is of a shop under regular GST: others file another form.
    files: bool,
    tables: Gstr1,
    bought: Vec<Bought>,
    summary: Option<Gstr3b>,
    /// Whether tax paid to suppliers is a credit of this registration.
    credit: bool,
    series: Vec<Series>,
    silent: Vec<String>,
    refused: i64,
    digits: usize,
}

fn total(rows: &[DocRow]) -> Tax {
    sums(rows.iter().map(|r| &r.tax))
}

impl Gathered {
    fn own(&self) -> impl Iterator<Item = &Doc> + Clone {
        self.docs.iter().filter(|d| d.shop_gstin == self.gstin)
    }

    /// Goods sold without an HSN code of as many digits as the shop has to write.
    fn without_hsn(&self) -> i64 {
        let short = |h: &&HsnRow| !h.hsn.as_deref().is_some_and(|c| c.len() >= self.digits && c.bytes().all(|b| b.is_ascii_digit()));
        self.tables.hsn.iter().filter(short).map(|h| h.value).sum()
    }
}

/// One month, or the three of a quarter; never one that has not begun.
fn period(query: &Asked, now: Month) -> Result<(String, String), Response> {
    let wrong = |field: &str, message: &str| (StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": "Validation failed", "errors": [{ "field": field, "message": message }] }))).into_response();
    let month = given(query, "month").map_or(Some(now), Month::read).filter(|m| *m <= now).ok_or_else(|| wrong("month", "A month that has begun, as 2026-12"))?;
    let months = match query.get("months").map_or("1", |m| m.trim()) {
        "1" => 1,
        "3" if month.month % 3 == 1 => 3,
        _ => return Err(wrong("months", "One month, or three from January, April, July or October")),
    };
    Ok((month.first(), month.after(months - 1).last()))
}

const SPAN: &str = "BETWEEN $2::text::date AND $3::text::date";

fn tax(of: &str) -> String {
    format!("jsonb_build_array(({of}.taxable_value * 100)::int8, ({of}.igst * 100)::int8, ({of}.cgst * 100)::int8, ({of}.sgst * 100)::int8, ({of}.cess * 100)::int8)")
}

/// The lines of a document: `amounts` has what was sold or came back, `l` what the bill said of the goods. Whether goods at 0%
/// are exempt or nil rated stands on the product, not on the bill.
fn lines(amounts: &str) -> String {
    format!(
        "jsonb_build_object('unit', l.unit, 'hsn', l.hsn_code, 'rate', (l.tax_rate_percent * 100)::int8, 'exempt', l.tax_rate_percent = 0 AND c.code = 'EXEMPT', 'milli', ({amounts}.qty * 1000)::int8, 'total', ({amounts}.line_total * 100)::int8, 'tax', {})",
        tax(amounts)
    )
}
const CLASS: &str = "JOIN catalogue.variant v ON v.id = l.variant_id JOIN catalogue.product p ON p.id = v.product_id JOIN tax.tax_class c ON c.id = p.tax_class_id";

fn head(of: &str, kind: &str, day: &str) -> String {
    format!(
        "jsonb_build_object('kind', {kind}, 'number', {of}.number, 'date', {day}, 'terminal', {of}.terminal_id, 'year', {of}.financial_year, 'sequence', {of}.sequence, 'gstin', {of}.recipient->>'gstin', 'buyer', {of}.recipient->>'name', 'place', {of}.place_of_supply,
            'mode', {of}.shop->>'taxMode', 'shop_gstin', {of}.shop->>'gstin', 'shop_state', {of}.shop->>'stateCode', 'test', coalesce({of}.shop->'test' = 'true'::jsonb, false), 'total', ({of}.grand_total * 100)::int8, 'round_off', ({of}.round_off * 100)::int8, 'tax', {})",
        tax(of)
    )
}

async fn documents(tx: &Transaction<'_>, ids: &Scope, from: &str, to: &str) -> Result<Vec<Doc>, Failed> {
    // The lines are gathered by themselves and put to their documents here.
    let bills = format!("SELECT b.id::text, {}::text FROM sales.bill b WHERE {} AND b.bill_date {SPAN} ORDER BY b.bill_date, b.number", head("b", "b.doc_type", "b.bill_date"), mine("b"));
    let of_bills = format!(
        "SELECT b.id::text, jsonb_agg({} ORDER BY l.line_no)::text FROM sales.bill b JOIN sales.bill_line l ON l.org_id = b.org_id AND l.bill_id = b.id {CLASS} WHERE {} AND b.bill_date {SPAN} GROUP BY b.id",
        lines("l"),
        mine("b")
    );
    let notes = format!(
        "SELECT n.id::text, {}::text, b.number, b.bill_date::text, (b.grand_total * 100)::int8 FROM sales.credit_note n JOIN sales.bill b ON b.org_id = n.org_id AND b.id = n.bill_id WHERE {} AND n.note_date {SPAN} ORDER BY n.note_date, n.number",
        head("n", "'C'", "n.note_date"),
        mine("n")
    );
    let of_notes = format!(
        "SELECT n.id::text, jsonb_agg({} ORDER BY x.line_no)::text FROM sales.credit_note n JOIN sales.credit_line x ON x.org_id = n.org_id AND x.note_id = n.id JOIN sales.bill_line l ON l.org_id = x.org_id AND l.bill_id = x.bill_id AND l.line_no = x.line_no {CLASS} WHERE {} AND n.note_date {SPAN} GROUP BY n.id",
        lines("x"),
        mine("n")
    );
    let mut all = vec![];
    for (heads, lines, back) in [(bills, of_bills, false), (notes, of_notes, true)] {
        let found = tx.query(&lines, &[ids, &from, &to]).await?;
        let mut lines: HashMap<String, Vec<_>> = found.iter().map(|r| Ok((r.get(0), serde_json::from_str(r.get(1))?))).collect::<Result<_, Failed>>()?;
        for r in tx.query(&heads, &[ids, &from, &to]).await? {
            let mut doc: Doc = serde_json::from_str(r.get(1))?;
            doc.lines = lines.remove(r.get::<_, &str>(0)).unwrap_or_default();
            if back {
                doc.against = Some(Against { number: r.get(2), date: r.get(3), total: r.get(4) });
            }
            all.push(doc);
        }
    }
    Ok(all)
}

async fn purchases(tx: &Transaction<'_>, ids: &Scope, from: &str, to: &str) -> Result<Vec<Bought>, Failed> {
    let of = format!(
        "SELECT x.told::text FROM (
            SELECT b.bill_date AS day, false AS back, s.name, b.supplier_invoice_no AS number, jsonb_build_object('back', false, 'date', b.bill_date, 'number', b.supplier_invoice_no, 'against', NULL, 'supplier', s.name, 'gstin', s.gstin, 'state', s.state_code, 'inter', s.state_code <> br.state_code,
                'untaxed', (SELECT (coalesce(sum(l.taxable_value), 0) * 100)::int8 FROM purchase.purchase_line l WHERE l.org_id = b.org_id AND l.bill_id = b.id AND l.tax_rate_percent = 0), 'round_off', (b.round_off * 100)::int8, 'total', (b.grand_total * 100)::int8, 'tax', {}) AS told
            FROM purchase.purchase_bill b JOIN purchase.supplier s ON s.org_id = b.org_id AND s.id = b.supplier_id JOIN core.branch br ON br.org_id = b.org_id AND br.id = b.branch_id
            WHERE {} AND b.cancelled_at IS NULL AND b.bill_date {SPAN}
            UNION ALL
            SELECT r.return_date, true, s.name, r.reference, jsonb_build_object('back', true, 'date', r.return_date, 'number', r.reference, 'against', b.supplier_invoice_no, 'supplier', s.name, 'gstin', s.gstin, 'state', s.state_code, 'inter', s.state_code <> br.state_code,
                'untaxed', (SELECT (coalesce(sum(x.taxable_value), 0) * 100)::int8 FROM purchase.purchase_return_line x JOIN purchase.purchase_line l ON l.org_id = x.org_id AND l.id = x.bill_line_id WHERE x.org_id = r.org_id AND x.return_id = r.id AND l.tax_rate_percent = 0), 'round_off', 0, 'total', (r.total * 100)::int8, 'tax', {})
            FROM purchase.purchase_return r JOIN purchase.purchase_bill b ON b.org_id = r.org_id AND b.id = r.bill_id JOIN purchase.supplier s ON s.org_id = r.org_id AND s.id = r.supplier_id JOIN core.branch br ON br.org_id = r.org_id AND br.id = r.branch_id
            WHERE {} AND b.cancelled_at IS NULL AND r.return_date {SPAN}
         ) x ORDER BY x.day, x.back, x.name, x.number",
        tax("b"),
        mine("b"),
        tax("r"),
        mine("r")
    );
    tx.query(&of, &[ids, &from, &to]).await?.iter().map(|r| Ok(serde_json::from_str(r.get(0))?)).collect()
}

/// How many numbers of each series a counter has used and not sent.
async fn missing(tx: &Transaction<'_>, ids: &Scope, from: &str, to: &str) -> Result<HashMap<(String, String, String), i64>, Failed> {
    let of = format!(
        "WITH docs AS MATERIALIZED (
            SELECT b.terminal_id, b.doc_type, b.financial_year, b.sequence, b.bill_date AS day FROM sales.bill b WHERE {}
            UNION ALL SELECT n.terminal_id, 'C', n.financial_year, n.sequence, n.note_date FROM sales.credit_note n WHERE {}
         ), spans AS (
            SELECT terminal_id, doc_type, financial_year, max(sequence) AS last, coalesce(max(sequence) FILTER (WHERE day < $2::text::date), 0) AS before
            FROM docs WHERE day <= $3::text::date GROUP BY 1, 2, 3 HAVING bool_or(day >= $2::text::date)
         )
         SELECT s.terminal_id::text, s.doc_type, s.financial_year, greatest(s.last - s.before, 0) - (SELECT count(*) FROM docs d WHERE d.terminal_id = s.terminal_id AND d.doc_type = s.doc_type AND d.financial_year = s.financial_year AND d.sequence > s.before AND d.sequence <= s.last)
         FROM spans s",
        mine("b"),
        mine("n")
    );
    Ok(tx.query(&of, &[ids, &from, &to]).await?.iter().map(|r| ((r.get(0), r.get(1), r.get(2)), r.get(3))).collect())
}

async fn gather(tx: &Transaction<'_>, who: &api::Who, query: &Asked) -> Result<Result<Gathered, Response>, Failed> {
    let (from, to) = match period(query, today(tx).await?.1) {
        Ok(span) => span,
        Err(no) => return Ok(Err(no)),
    };
    let ids = &scope(who);
    let every = documents(tx, ids, &from, &to).await?;
    let included = query.get("test").is_some_and(|t| t == "1");
    let tests = every.iter().filter(|d| d.test).count();
    let read: Vec<Doc> = every.into_iter().filter(|d| included || !d.test).collect();
    let gstins: BTreeSet<&String> = read.iter().filter_map(|d| d.shop_gstin.as_ref()).collect();
    let gstins: Vec<String> = gstins.into_iter().cloned().collect();
    let asked = given(query, "gstin").map(str::to_owned);
    if asked.as_ref().is_some_and(|g| !gstins.contains(g)) {
        return Ok(Err(refused(StatusCode::BAD_REQUEST, "GSTIN_NOT_FOUND", "No bills of this GSTIN in the period")));
    }
    // Without a word on it: the registration used last; none only where no document has one. A shop may get its GSTIN in the
    // middle of a month.
    let last = read.iter().filter(|d| d.shop_gstin.is_some()).fold(None::<&Doc>, |a, d| if a.is_none_or(|a| d.date >= a.date) { Some(d) } else { a });
    let now: Option<String> = tx.query_one("SELECT CASE WHEN gst_scheme = 'regular' THEN gstin END FROM core.organisation WHERE id = ($1::text[])[1]::uuid", &[ids]).await?.get(0);
    // A month in which nothing was sold yet belongs to the registration the shop has now.
    let gstin = asked.or_else(|| last.and_then(|d| d.shop_gstin.clone())).or_else(|| if read.is_empty() { now.clone() } else { None });
    let own = || read.iter().filter(|d| d.shop_gstin == gstin);
    let regular = || own().filter(|d| d.mode == "regular");
    let tables = gstr1(regular());
    let files = regular().next().is_some();
    let bought = purchases(tx, ids, &from, &to).await?;
    // Tax paid while the shop had no registration, or another one, is no credit of this one.
    let credit = gstin.is_some() && gstin == now;
    let summary = (files || credit).then(|| gstr3b(&tables, if credit { &bought } else { &[] }));

    let missing = missing(tx, ids, &from, &to).await?;
    let mut by_series: HashMap<(&str, &str, &str), Vec<&Doc>> = HashMap::new();
    for d in own() {
        by_series.entry((&d.terminal, &d.kind, &d.year)).or_default().push(d);
    }
    let mut series: Vec<Series> = by_series
        .into_iter()
        .map(|((terminal, kind, year), mut of)| {
            of.sort_by_key(|d| d.sequence);
            let missing = missing.get(&(terminal.to_owned(), kind.to_owned(), year.to_owned())).copied().unwrap_or(0);
            Series { credit: kind == "C", first: of[0].number.clone(), last: of[of.len() - 1].number.clone(), count: of.len(), missing }
        })
        .collect();
    series.sort_by(|a, b| (a.credit, &a.first).cmp(&(b.credit, &b.first)));
    let of = format!("SELECT count(*) FROM sales.counter_message m JOIN core.terminal t ON t.id = m.terminal_id WHERE m.{SHOP} AND m.status = 'refused' AND {}", mine("t"));
    let refused = tx.query_one(&of, &[ids]).await?.get(0);
    Ok(Ok(Gathered {
        partial: who.branches.is_some(),
        silent: silent(tx, ids, &to).await?,
        digits: if who.setting["band"] == "last" { 6 } else { 4 },
        from, to, gstin, gstins, docs: read, tests, included, files, tables, bought, summary, credit, series, refused,
    }))
}

fn amounts(t: &Tax) -> Value {
    json!({ "taxableValue": rupees(t[0]), "igst": rupees(t[1]), "cgst": rupees(t[2]), "sgst": rupees(t[3]), "cess": rupees(t[4]) })
}

fn with(mut all: Value, t: &Tax) -> Value {
    if let (Some(all), Value::Object(more)) = (all.as_object_mut(), amounts(t)) {
        all.extend(more);
    }
    all
}

fn report(g: &Gathered) -> Value {
    let t = &g.tables;
    let outside = g.docs.len() - g.own().count();
    let listed = |name: &str, rows: &[DocRow]| with(json!({ "table": name, "count": rows.iter().map(|r| &r.number).collect::<HashSet<_>>().len() }), &total(rows));
    let side = |back: bool| {
        let of = g.own().filter(move |d| d.against.is_some() == back);
        json!({ "count": of.clone().count(), "amount": rupees(of.map(|d| d.total).sum()) })
    };
    let bought = |back: bool| g.bought.iter().filter(move |b| b.back == back);
    let without: i64 = g.bought.iter().filter(|b| b.gstin.is_none()).map(|b| if b.back { -1 } else { 1 } * b.tax[1..].iter().sum::<i64>()).sum();
    json!({
        "from": g.from, "to": g.to, "gstin": g.gstin, "gstins": g.gstins, "partial": g.partial, "outside": outside,
        "test": { "documents": g.tests, "included": g.included }, "files": g.files, "bills": side(false), "notes": side(true),
        "tables": [listed("b2b", &t.b2b), listed("b2cl", &t.b2cl), with(json!({ "table": "b2cs", "count": t.b2cs.len() }), &sums(t.b2cs.iter().map(|r| &r.tax))), listed("cdnr", &t.cdnr), listed("cdnur", &t.cdnur)],
        "nil": { "nilRated": rupees(t.nil.iter().map(|n| n.nil).sum()), "exempt": rupees(t.nil.iter().map(|n| n.exempt).sum()) },
        "hsn": t.hsn.iter().map(|h| with(json!({ "registered": h.registered, "hsnCode": h.hsn, "uqc": h.uqc, "ratePercent": rupees(h.rate), "qty": qty(h.milli), "value": rupees(h.value) }), &h.tax)).collect::<Vec<_>>(),
        "withoutHsn": rupees(g.without_hsn()), "hsnDigits": g.digits,
        "series": g.series.iter().map(|s| json!({ "credit": s.credit, "first": s.first, "last": s.last, "count": s.count, "missing": s.missing })).collect::<Vec<_>>(),
        "summary": g.summary.as_ref().map(|s| json!({
            "outward": amounts(&s.outward), "untaxed": rupees(s.untaxed),
            "interState": s.inter.iter().map(|(code, value, igst)| json!({ "stateCode": code, "state": state_name(code), "taxableValue": rupees(*value), "igst": rupees(*igst) })).collect::<Vec<_>>(),
            "credit": g.credit.then(|| amounts(&s.credit)), "inwardUntaxed": { "interState": rupees(s.inward_untaxed[0]), "intraState": rupees(s.inward_untaxed[1]) },
        })),
        "purchases": {
            "count": bought(false).count(), "amount": rupees(bought(false).map(|b| b.total).sum()),
            "returns": { "count": bought(true).count(), "amount": rupees(bought(true).map(|b| b.total).sum()) }, "taxWithoutGstin": rupees(without),
        },
        "silent": g.silent, "refused": g.refused,
    })
}

pub async fn show(State(parts): State<Parts>, headers: HeaderMap, Query(query): Query<Asked>) -> Response {
    reading!(parts, parts.api.at("do=ledger.report.view", "", TURNOVER, &headers), |who, tx| {
        match gather(&tx, &who, &query).await? {
            Ok(g) => Json(report(&g)).into_response(),
            Err(no) => no,
        }
    })
}

/// The same as a file. It is written down who took it; also an account that has run out may: the figures are the shop's.
pub async fn take(State(parts): State<Parts>, headers: HeaderMap, Query(query): Query<Asked>) -> Response {
    reading!(parts, parts.api.at("do=ledger.export", "", TURNOVER, &headers), |who, tx| {
        let g = match gather(&tx, &who, &query).await? {
            Ok(g) => g,
            Err(no) => return Ok(no),
        };
        note(&tx, &who, "gst_report", &who.org, "exported", None, json!({ "from": g.from, "to": g.to, "gstin": g.gstin, "documents": g.docs.len(), "purchases": g.bought.len(), "test": g.included })).await?;
        tx.commit().await?;
        let (from, to) = (&g.from[..7], &g.to[..7]);
        let until = if from == to { String::new() } else { format!("-to-{to}") };
        file(format!("{}GST-{}-{from}{until}.xlsx", if g.included { "TEST-" } else { "" }, g.gstin.as_deref().unwrap_or("no-gstin")), &sheets(&g))?
    })
}

fn place_name(code: &str) -> String {
    format!("{code}-{}", state_name(code))
}

fn kind_name(kind: &str) -> &str {
    match kind {
        "I" => "Tax invoice",
        "B" => "Bill of supply",
        "M" => "Invoice-cum-bill of supply",
        "S" => "Bill (not registered)",
        "C" => "Credit note",
        other => other,
    }
}

/// In English, in the words of the portal: that is where the accountant types or compares them.
fn sheets(g: &Gathered) -> Vec<Sheet> {
    let t = &g.tables;
    let money = Cell::Paise;
    let cells = |t: &Tax, sign: i64| t.map(|n| Cell::Paise(sign * n));
    let taxes = || [col("Taxable Value"), col("Integrated Tax"), col("Central Tax"), col("State/UT Tax"), col("Cess")];
    let text = |s: &str| vec![Cell::from(s)];
    let about = vec![format!("{}GSTIN {}, {} to {}", if g.included { "WITH TEST BILLS - NOT FOR FILING. " } else { "" }, g.gstin.as_deref().unwrap_or("none"), written(&g.from), written(&g.to))];
    let sheet = |name: &str, columns: Vec<(String, u32)>, rows: Vec<Vec<Cell>>| Sheet { name: name.into(), notes: about.clone(), columns, rows };
    let buyers = || [wide("GSTIN of Recipient", 20), wide("Receiver Name", 28)];
    let place = || wide("Place of Supply", 22);
    let rate = |r: i64| Cell::Number(rupees(r));
    let all = |name: &str, of: &Tax, sign: i64| {
        let mut row = text(name);
        row.extend(cells(of, sign));
        row
    };

    let listed = |name: &str, rows: &[DocRow], known: bool| {
        let mut columns = if known { buyers().to_vec() } else { vec![] };
        columns.extend([wide("Invoice Number", 20), col("Invoice Date"), col("Invoice Value"), place()]);
        if known {
            columns.push(col("Reverse Charge"));
        }
        columns.push(wide("Rate", 8));
        columns.extend(taxes());
        let rows = rows.iter().map(|d| {
            let mut row: Vec<Cell> = if known { vec![d.gstin.clone().into(), d.buyer.clone().into()] } else { vec![] };
            row.extend([d.number.as_str().into(), written(&d.date).into(), money(d.value), place_name(&d.place).into()]);
            if known {
                row.push("N".into());
            }
            row.push(rate(d.rate));
            row.extend(cells(&d.tax, 1));
            row
        });
        sheet(name, columns, rows.collect())
    };
    let noted = |name: &str, rows: &[DocRow], known: bool| {
        let mut columns = if known { buyers().to_vec() } else { vec![] };
        columns.extend([wide("Note Number", 20), col("Note Date"), wide("Note Type", 10), col("Note Value"), place(), wide("Rate", 8)]);
        columns.extend(taxes());
        columns.extend([wide("Against Invoice", 20), col("Invoice Date")]);
        let rows = rows.iter().map(|d| {
            let mut row: Vec<Cell> = if known { vec![d.gstin.clone().into(), d.buyer.clone().into()] } else { vec![] };
            row.extend([d.number.as_str().into(), written(&d.date).into(), "C".into(), money(d.value), place_name(&d.place).into(), rate(d.rate)]);
            row.extend(cells(&d.tax, 1));
            let (number, date) = d.against.as_ref().map(|(number, date)| (number.clone(), written(date))).unzip();
            row.extend([number.into(), date.into()]);
            row
        });
        sheet(name, columns, rows.collect())
    };
    let hsn = |name: &str, registered: bool| {
        let mut columns = vec![wide("HSN", 12), wide("UQC", 8), col("Total Quantity"), col("Total Value"), wide("Rate", 8)];
        columns.extend(taxes());
        let rows = t.hsn.iter().filter(|h| h.registered == registered).map(|h| {
            let mut row = vec![h.hsn.clone().into(), h.uqc.into(), Cell::Milli(h.milli), money(h.value), rate(h.rate)];
            row.extend(cells(&h.tax, 1));
            row
        });
        sheet(name, columns, rows.collect())
    };

    let mut first = vec![
        all("4A - Sales to registered buyers (b2b)", &total(&t.b2b), 1),
        all("5 - Large sales to other States, buyers without GSTIN (b2cl)", &total(&t.b2cl), 1),
        all("7 - Other sales to buyers without GSTIN, net (b2cs)", &sums(t.b2cs.iter().map(|r| &r.tax)), 1),
        vec!["8 - Nil rated and exempt, net (exemp)".into(), money(t.nil.iter().map(|n| n.nil + n.exempt).sum())],
        all("9B - Credit notes to registered buyers (cdnr)", &total(&t.cdnr), -1),
        all("9B - Credit notes on large sales (cdnur)", &total(&t.cdnur), -1),
        all("12 - All of these by HSN", &sums(t.hsn.iter().map(|h| &h.tax)), 1),
        vec![],
    ];
    // What to know before these figures are used.
    let outside = g.docs.len() - g.own().count();
    let gone: i64 = g.series.iter().map(|s| s.missing).sum();
    let short = g.without_hsn();
    for (so, says) in [
        (g.partial, "Only the branches of the person who made this file: not enough for a return.".to_owned()),
        (outside > 0, format!("{outside} documents were made without this GSTIN: they are in the sales register only.")),
        (!g.files, "No bill of a shop under regular GST in this period: the tables of GSTR-1 are empty.".into()),
        (g.tests > 0 && !g.included, format!("{} documents of test counters are left out.", g.tests)),
        (gone != 0, format!("{gone} numbers were used at a counter and have not arrived: see sheet docs.")),
        (!g.silent.is_empty(), format!("Not heard of since the period ended, or for a while: counter {}.", g.silent.join(", "))),
        (g.refused > 0, format!("{} messages of counters were not taken: see the page Bills.", g.refused)),
        (short != 0, format!("Goods worth {}{}.{:02} were sold without an HSN code of {} digits or more.", if short < 0 { "-" } else { "" }, short.abs() / 100, short.abs() % 100, g.digits)),
        (true, "Advances, exports, amendments of earlier periods and sales through e-commerce operators are not in this file.".into()),
        (true, "To be checked by the accountant before filing. Goods at 0% count as nil rated or exempt by what the product says today.".into()),
    ] {
        if so {
            first.push(text(&says));
        }
    }
    let heading = |title: &str| {
        let mut columns = vec![wide(title, 60)];
        columns.extend(taxes());
        columns
    };

    let second = match &g.summary {
        None => vec![text("No bill of a shop under regular GST in this period.")],
        Some(s) => {
            let mut rows = vec![all("3.1(a) - Taxable outward supplies, net of credit notes", &s.outward, 1), vec!["3.1(c) - Nil rated and exempt outward supplies, net".into(), money(s.untaxed)]];
            if s.inter.is_empty() {
                rows.push(vec!["3.2 - Inter-State supplies to unregistered persons".into(), money(0), money(0)]);
            }
            rows.extend(s.inter.iter().map(|(code, value, igst)| vec![format!("3.2 - of these to unregistered persons in {}", place_name(code)).into(), money(*value), money(*igst)]));
            if g.credit {
                rows.push(all("4(A)(5) - Tax on bills of suppliers with a GSTIN, less goods returned", &s.credit, 1));
            }
            rows.extend([
                vec!["5 - Bought without tax from suppliers with a GSTIN, Inter-State".into(), money(s.inward_untaxed[0])],
                vec!["5 - Bought without tax from suppliers with a GSTIN, Intra-State".into(), money(s.inward_untaxed[1])],
                vec![],
                text("The portal fills in tables 3.1 and 3.2 from GSTR-1 and table 4 from GSTR-2B. These figures come from the books of the shop and are there to be compared."),
                text("Credit may be taken only for bills that GSTR-2B shows: compare the sheet Purchase register with it, bill by bill."),
                text("Not taken off: credit that has to be given up, as for goods lost or written off, for own use, or for bills not paid within 180 days; and tax under reverse charge is not in this file."),
            ]);
            rows
        }
    };

    let mut places = vec![place(), col("Supply"), wide("Rate", 8)];
    places.extend(taxes());
    let small = t.b2cs.iter().map(|p| {
        let mut row = vec![place_name(&p.place).into(), if p.inter { "Inter-State" } else { "Intra-State" }.into(), rate(p.rate)];
        row.extend(cells(&p.tax, 1));
        row
    });
    let nil = [(true, true), (false, true), (true, false), (false, false)].map(|(inter, registered)| {
        let (nil, exempt) = t.nil.iter().find(|n| n.inter == inter && n.registered == registered).map_or((0, 0), |n| (n.nil, n.exempt));
        vec![format!("{}-State supplies to {} persons", if inter { "Inter" } else { "Intra" }, if registered { "registered" } else { "unregistered" }).into(), money(nil), money(exempt), money(0)]
    });
    let numbers = g.series.iter().map(|s| {
        vec![if s.credit { "Credit Note" } else { "Invoices for outward supply" }.into(), s.first.as_str().into(), s.last.as_str().into(), Cell::Number(s.count as f64), Cell::Number(0.0), Cell::Number(s.missing as f64)]
    });

    let mut sold = vec![wide("GSTIN of the shop", 20), col("Date"), wide("Number", 20), wide("Document", 28), wide("Against", 20)];
    sold.extend(buyers());
    sold.push(place());
    sold.extend(taxes());
    sold.extend([wide("Round off", 10), col("Total")]);
    let sales = g.docs.iter().map(|d| {
        let sign = if d.against.is_some() { -1 } else { 1 };
        let mut row: Vec<Cell> = vec![
            d.shop_gstin.clone().into(), written(&d.date).into(), d.number.as_str().into(), kind_name(&d.kind).into(), d.against.as_ref().map(|a| a.number.clone()).into(), d.gstin.clone().into(), d.buyer.clone().into(),
            place_name(d.place.as_ref().unwrap_or(&d.shop_state)).into(),
        ];
        row.extend(cells(&d.tax, sign));
        row.extend([money(d.round_off * sign), money(d.total * sign)]);
        row
    });
    let mut purchased = vec![col("Date"), wide("Bill of the supplier", 22), wide("Document", 12), wide("Against", 22), wide("GSTIN of Supplier", 20), wide("Supplier", 28), wide("State of Supplier", 22)];
    purchased.extend(taxes());
    purchased.extend([wide("Round off", 10), col("Total")]);
    let purchases = g.bought.iter().map(|b| {
        let sign = if b.back { -1 } else { 1 };
        let mut row: Vec<Cell> = vec![written(&b.date).into(), b.number.clone().into(), if b.back { "Return" } else { "Bill" }.into(), b.against.clone().into(), b.gstin.clone().into(), b.supplier.as_str().into(), place_name(&b.state).into()];
        row.extend(cells(&b.tax, sign));
        row.extend([money(b.round_off * sign), money(b.total * sign)]);
        row
    });

    vec![
        sheet("Summary", heading("Table of GSTR-1"), first),
        sheet("GSTR-3B", heading("Table of GSTR-3B"), second),
        listed("b2b", &t.b2b, true),
        listed("b2cl", &t.b2cl, false),
        sheet("b2cs", places, small.collect()),
        noted("cdnr", &t.cdnr, true),
        noted("cdnur", &t.cdnur, false),
        sheet("exemp", vec![wide("Description", 48), col("Nil Rated"), col("Exempted"), col("Non-GST")], nil.into()),
        hsn("hsn(b2b)", true),
        hsn("hsn(b2c)", false),
        sheet("docs", vec![wide("Nature of Document", 30), wide("From", 20), wide("To", 20), col("Total Number"), col("Cancelled"), col("Not arrived")], numbers.collect()),
        sheet("Sales register", sold, sales.collect()),
        sheet("Purchase register", purchased, purchases.collect()),
    ]
}
