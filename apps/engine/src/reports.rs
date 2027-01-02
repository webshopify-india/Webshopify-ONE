//! What the shop has done, added up (ADR-060): the first page, the day book, and profit and loss. Worked out from the
//! documents each time, so that a bill that arrives late is in it. Money is whole paise here.

use crate::catalogue::AT;
use crate::gallery::{away_as, is_uuid};
use crate::stock::{TODAY, given, qty};
use crate::web::Parts;
use crate::xlsx::{Cell, Sheet, col, wide, workbook};
use crate::{Failed, api, catalogue::no_uuid, db::reading, goods::note};
use axum::Json;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use deadpool_postgres::Transaction;
use serde_json::{Value, json};
use std::collections::HashMap;

type Asked = Query<HashMap<String, String>>;

fn away(why: Failed) -> Response {
    away_as(why, "a report", "AWAY", "This does not work right now")
}

/// The shop a report is of and, unless it is of every branch, the shop's id once more and then the branches: what `$1` is in
/// every question here. The fence of the database keeps other shops out in any case. But it is worked out anew for each row,
/// while against a value that stands fixed it is asked once: a list of 50,000 rows takes a quarter of the time.
pub type Scope = Vec<String>;

pub fn scope(who: &api::Who) -> Scope {
    match &who.branches {
        None => vec![who.org.clone()],
        Some(ids) => [&who.org, &who.org].into_iter().chain(ids).cloned().collect(),
    }
}

fn of_all(scope: &Scope) -> bool {
    scope.len() == 1
}

/// Only what table `of` holds of the branches in `$1`, or of every one and with it what names none.
pub fn mine(of: &str) -> String {
    at(of, &format!("{of}.branch_id"))
}

pub fn at(of: &str, branch: &str) -> String {
    format!("({of}.{SHOP} AND (cardinality($1::text[]) = 1 OR {branch} = ANY($1::text[]::uuid[])))")
}

pub const SHOP: &str = "org_id = ($1::text[])[1]::uuid";

pub fn rupees(paise: i64) -> f64 {
    paise as f64 / 100.0
}

/// A file as the screens take it: its name, and what is in it.
pub fn file(name: String, sheets: &[Sheet]) -> Result<Response, Failed> {
    Ok(Json(json!({ "name": name, "base64": BASE64_STANDARD.encode(workbook(sheets)?) })).into_response())
}

fn wrong(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": message, "error": "Bad Request" }))).into_response()
}

/// Counters that have not been heard of since the day in `$2` ended, or for a while: their bills may be missing.
pub async fn silent(tx: &Transaction<'_>, ids: &Scope, until: &str) -> Result<Vec<String>, Failed> {
    let of = format!(
        "SELECT t.code FROM core.terminal t WHERE t.status = 'active' AND {}
            AND (t.last_sync_at IS NULL OR t.last_sync_at < least(now() - interval '15 minutes', (($2::text::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))) ORDER BY t.code",
        mine("t")
    );
    Ok(tx.query(&of, &[ids, &until]).await?.iter().map(|r| r.get(0)).collect())
}

/// A month written YYYY-MM.
#[derive(Clone, Copy, PartialEq, PartialOrd, Debug)]
pub struct Month {
    pub year: i32,
    pub month: u32,
}

impl Month {
    pub fn read(s: &str) -> Option<Self> {
        let (year, month) = s.split_once('-').filter(|(y, m)| y.len() == 4 && m.len() == 2 && s.bytes().filter(u8::is_ascii_digit).count() == 6)?;
        let read = Self { year: year.parse().ok()?, month: month.parse().ok()? };
        ((2000..2100).contains(&read.year) && (1..=12).contains(&read.month)).then_some(read)
    }
    pub fn before(self) -> Self {
        if self.month == 1 { Self { year: self.year - 1, month: 12 } } else { Self { month: self.month - 1, ..self } }
    }
    pub fn after(self, months: u32) -> Self {
        let n = self.month - 1 + months;
        Self { year: self.year + (n / 12) as i32, month: n % 12 + 1 }
    }
    pub fn first(self) -> String {
        format!("{self}-01")
    }
    pub fn last(self) -> String {
        let days = match self.month {
            2 if self.year % 4 == 0 && (self.year % 100 != 0 || self.year % 400 == 0) => 29,
            2 => 28,
            4 | 6 | 9 | 11 => 30,
            _ => 31,
        };
        format!("{self}-{days}")
    }
}

impl std::fmt::Display for Month {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{}-{:02}", self.year, self.month)
    }
}

/// Today on the shop's calendar, and its month.
pub async fn today(tx: &Transaction<'_>) -> Result<(String, Month), Failed> {
    let day: String = tx.query_one(&format!("SELECT {TODAY}::text"), &[]).await?.get(0);
    let month = Month::read(&day[..7]).ok_or("no month today")?;
    Ok((day, month))
}

/// A day turned round, as it is written in India.
pub fn written(day: &str) -> String {
    day.split('-').rev().collect::<Vec<_>>().join("-")
}

/// The first letter in capitals.
fn title(s: &str) -> String {
    let mut all = s.chars();
    all.next().map_or_else(String::new, |c| c.to_uppercase().chain(all).collect())
}

// ---- the first page ------------------------------------------------------------------------------

const SHOWN: usize = 5;
const CAN: &str = "can=sales.bill.view,inventory.stock.view,crm.customer.view,sites.order.manage,sites.site.manage";

/// One question for the whole first page: a phone on a slow line asks once, and is sent sums and five names, not lists
/// (ADR-048). Of each part only who may see it is told.
pub async fn dashboard(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let branch = given(&query, "branchId");
    let bad = branch.is_some_and(|b| !is_uuid(b));
    reading!(parts, parts.api.at(CAN, if bad { "" } else { branch.unwrap_or("") }, "", &headers), |who, tx| {
        if bad {
            return Ok(no_uuid("branchId"));
        }
        let may = |what: &str| who.can.iter().any(|c| c == what);
        let (day, _) = today(&tx).await?;
        let ids = &scope(&who);
        let r = tx.query_one(&format!("SELECT to_char(now() AT TIME ZONE 'UTC', {AT}), EXISTS (SELECT 1 FROM sales.bill WHERE {SHOP})"), &[ids]).await?;
        let mut page = json!({ "day": day, "at": r.get::<_, &str>(0), "started": r.get::<_, bool>(1), "sales": null, "stock": null, "kadan": null, "orders": null, "complaints": null });
        if may("sales.bill.view") {
            page["sales"] = sales(&tx, ids, &day).await?;
        }
        if may("inventory.stock.view") {
            page["stock"] = stock(&tx, ids).await?;
        }
        if may("crm.customer.view") {
            let r = tx.query_one(&format!("SELECT count(*), (coalesce(sum(b), 0) * 100)::int8 FROM (SELECT sum(amount) AS b FROM crm.kadan_entry WHERE {SHOP} GROUP BY customer_id HAVING sum(amount) > 0) x"), &[ids]).await?;
            page["kadan"] = json!({ "customers": r.get::<_, i64>(0), "amount": rupees(r.get(1)) });
        }
        if may("sites.order.manage") {
            let r = tx.query_one(&format!("SELECT count(*) FILTER (WHERE status = 'new'), count(*) FILTER (WHERE status <> 'new') FROM sites.shop_order WHERE {SHOP} AND closed_at IS NULL"), &[ids]).await?;
            page["orders"] = json!({ "waiting": r.get::<_, i64>(0), "taken": r.get::<_, i64>(1) });
        }
        // A complaint has to be looked at within 48 hours (ADR-061).
        if may("sites.site.manage") {
            let r = tx.query_one(&format!("SELECT count(*) FROM sites.complaint WHERE {SHOP} AND closed_at IS NULL"), &[ids]).await?;
            page["complaints"] = r.get::<_, i64>(0).into();
        }
        Json(page).into_response()
    })
}

async fn sales(tx: &Transaction<'_>, ids: &Scope, day: &str) -> Result<Value, Failed> {
    let (bill, note) = (mine("b"), mine("n"));
    let (bills, notes) = (format!("{bill} AND b.bill_date = $2::text::date"), format!("{note} AND n.note_date = $2::text::date"));
    let of = format!(
        "SELECT count(*), (coalesce(sum(b.grand_total), 0) * 100)::int8, (SELECT count(*) FROM sales.credit_note n WHERE {notes}), (SELECT (coalesce(sum(n.grand_total), 0) * 100)::int8 FROM sales.credit_note n WHERE {notes}) FROM sales.bill b WHERE {bills}"
    );
    let sum = tx.query_one(&of, &[ids, &day]).await?;
    // The same day a week ago, as far as it had come by this hour.
    let of = format!("SELECT count(*), (coalesce(sum(b.grand_total) FILTER (WHERE b.made_at <= now() - interval '7 days'), 0) * 100)::int8 FROM sales.bill b WHERE {bill} AND b.bill_date = $2::text::date - 7");
    let before = tx.query_one(&of, &[ids, &day]).await?;
    let of = format!(
        "SELECT p.mode, (sum(p.amount) * 100)::int8 FROM sales.bill b JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id WHERE {bills} GROUP BY 1 ORDER BY array_position(ARRAY['cash', 'upi', 'card', 'kadan'], p.mode)"
    );
    let paid = tx.query(&of, &[ids, &day]).await?;
    let of = format!(
        "SELECT d.variant_id::text, p.name, p.name_ta, u.code, (d.qty * 1000)::int8, (d.amount * 100)::int8 FROM (
            SELECT variant_id, sum(qty) AS qty, sum(amount) AS amount FROM (
                SELECT l.variant_id, l.qty, l.line_total AS amount FROM sales.bill b JOIN sales.bill_line l ON l.org_id = b.org_id AND l.bill_id = b.id WHERE {bills}
                UNION ALL
                SELECT l.variant_id, -c.qty, -c.line_total FROM sales.credit_note n JOIN sales.credit_line c ON c.org_id = n.org_id AND c.note_id = n.id JOIN sales.bill_line l ON l.org_id = c.org_id AND l.bill_id = c.bill_id AND l.line_no = c.line_no WHERE {notes}
            ) x GROUP BY 1 HAVING sum(amount) > 0 ORDER BY 3 DESC, 1 LIMIT {SHOWN}
         ) d JOIN catalogue.variant v ON v.id = d.variant_id JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id ORDER BY d.amount DESC, d.variant_id"
    );
    let top = tx.query(&of, &[ids, &day]).await?;
    let of = format!(
        "SELECT t.code, to_char(t.last_sync_at AT TIME ZONE 'UTC', {AT}) FROM core.terminal t WHERE t.status = 'active' AND {} AND (t.last_sync_at IS NULL OR t.last_sync_at < now() - interval '15 minutes') ORDER BY t.code",
        mine("t")
    );
    let silent = tx.query(&of, &[ids]).await?;
    Ok(json!({
        "bills": sum.get::<_, i64>(0), "amount": rupees(sum.get(1)), "returned": { "notes": sum.get::<_, i64>(2), "amount": rupees(sum.get(3)) },
        "byMode": paid.iter().map(|p| json!({ "mode": p.get::<_, &str>(0), "amount": rupees(p.get(1)) })).collect::<Vec<_>>(),
        "weekAgo": (before.get::<_, i64>(0) > 0).then(|| rupees(before.get(1))),
        "top": top.iter().map(|r| json!({ "variantId": r.get::<_, &str>(0), "name": r.get::<_, &str>(1), "nameTa": r.get::<_, Option<&str>>(2), "unit": r.get::<_, &str>(3), "qty": qty(r.get(4)), "amount": rupees(r.get(5)) })).collect::<Vec<_>>(),
        "silent": silent.iter().map(|t| json!({ "code": t.get::<_, &str>(0), "lastHeardAt": t.get::<_, Option<&str>>(1) })).collect::<Vec<_>>(),
    }))
}

/// Low as the stock list has it: what the branches hold together, against the item's level.
async fn stock(tx: &Transaction<'_>, ids: &Scope) -> Result<Value, Failed> {
    let of = format!(
        "WITH held AS MATERIALIZED (
            SELECT s.variant_id, sum(s.qty_on_hand) AS qty FROM inventory.stock_snapshot s JOIN inventory.location l ON l.id = s.location_id WHERE {} GROUP BY 1
         ), item AS MATERIALIZED (
            SELECT v.id, p.name, p.name_ta, u.code AS unit, coalesce(h.qty, 0) AS qty, v.reorder_level AS level
            FROM catalogue.variant v JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id LEFT JOIN held h ON h.variant_id = v.id WHERE v.{SHOP} AND v.deleted_at IS NULL AND p.deleted_at IS NULL
         )
         SELECT jsonb_build_object('low', (SELECT count(*) FROM item WHERE qty <= level), 'negative', (SELECT count(*) FROM item WHERE qty < 0),
            'items', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (SELECT id AS \"variantId\", name, name_ta AS \"nameTa\", unit, qty AS \"onHand\", level AS \"reorderLevel\" FROM item WHERE qty <= level ORDER BY qty / nullif(level, 0) NULLS FIRST, qty, name, id LIMIT {SHOWN}) x))::text",
        mine("l")
    );
    Ok(serde_json::from_str(tx.query_one(&of, &[ids]).await?.get(0))?)
}

// ---- the day book --------------------------------------------------------------------------------

const MODES: [&str; 6] = ["cash", "upi", "card", "bank", "cheque", "other"];

/// Money that came in or went out on a day; what went out is below zero.
struct Entry {
    date: String,
    kind: &'static str,
    mode: String,
    paise: i64,
    count: Option<i32>,
    counter: Option<String>,
    who: Option<String>,
    note: Option<String>,
    category: Option<String>,
    id: Option<String>,
    cancelled: Option<String>,
}

impl Entry {
    fn told(&self) -> Value {
        json!({
            "date": self.date, "kind": self.kind, "mode": self.mode, "amount": rupees(self.paise), "count": self.count, "counter": self.counter, "who": self.who, "note": self.note, "category": self.category, "id": self.id,
            "fromDrawer": self.kind == "expense" && self.counter.is_some(), "cancelled": self.cancelled,
        })
    }
}

/// What came in and went out, by the way it was paid; what was cancelled counts no more.
fn by_mode<'a>(entries: impl Iterator<Item = &'a Entry> + Clone) -> Vec<(&'static str, i64, i64)> {
    MODES
        .iter()
        .map(|mode| {
            let of = entries.clone().filter(|e| e.mode == *mode && e.cancelled.is_none()).map(|e| e.paise);
            (*mode, of.clone().filter(|n| *n > 0).sum(), -of.filter(|n| *n < 0).sum::<i64>())
        })
        .filter(|(_, came, went)| *came != 0 || *went != 0)
        .collect()
}

/// What was spent on what, the most first.
fn by_category<'a>(entries: impl Iterator<Item = &'a Entry>) -> Vec<(&'a str, i64)> {
    let mut sums: Vec<(&str, i64)> = vec![];
    for e in entries.filter(|e| e.cancelled.is_none()) {
        let Some(category) = e.category.as_deref() else { continue };
        match sums.iter_mut().find(|(c, _)| *c == category) {
            Some(sum) => sum.1 -= e.paise,
            None => sums.push((category, -e.paise)),
        }
    }
    sums.sort_by_key(|(_, paise)| std::cmp::Reverse(*paise));
    sums
}

fn spent(sums: &[(&str, i64)]) -> Vec<Value> {
    sums.iter().map(|(category, paise)| json!({ "category": category, "amount": rupees(*paise) })).collect()
}

async fn entries(tx: &Transaction<'_>, ids: &Scope, from: &str, to: &str) -> Result<Vec<Entry>, Failed> {
    let span = "BETWEEN $2::text::date AND $3::text::date";
    let of = format!(
        "SELECT 1 AS part, b.bill_date::text AS day, 'sale' AS kind, p.mode, (sum(p.amount) * 100)::int8 AS amount, count(DISTINCT b.id)::int AS count, t.code AS counter, NULL::text AS who, NULL::text AS note
         FROM sales.bill b JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id JOIN core.terminal t ON t.id = b.terminal_id
         WHERE {} AND b.bill_date {span} AND p.mode <> 'kadan' GROUP BY 2, 4, 7
         UNION ALL
         SELECT 2, n.note_date::text, 'return', n.refund_mode, (-sum(n.grand_total) * 100)::int8, count(*)::int, t.code, NULL, NULL
         FROM sales.credit_note n JOIN core.terminal t ON t.id = n.terminal_id WHERE {} AND n.note_date {span} AND n.refund_mode <> 'kadan' GROUP BY 2, 4, 7
         UNION ALL
         SELECT 3, k.entry_date::text, 'kadan', k.mode, (-k.amount * 100)::int8, NULL, t.code, c.name, k.note
         FROM crm.kadan_entry k JOIN crm.customer c ON c.org_id = k.org_id AND c.id = k.customer_id LEFT JOIN core.terminal t ON t.id = k.terminal_id WHERE k.type = 'receipt' AND {} AND k.entry_date {span}
         UNION ALL
         SELECT 4, p.paid_on::text, 'supplier', p.mode, (-p.amount * 100)::int8, NULL, NULL, x.name, coalesce(p.reference, p.note)
         FROM purchase.supplier_payment p JOIN purchase.supplier x ON x.org_id = p.org_id AND x.id = p.supplier_id LEFT JOIN purchase.purchase_bill b ON b.org_id = p.org_id AND b.id = p.bill_id
         WHERE {} AND p.paid_on {span}
         ORDER BY 2, 1, 7, 4, 8",
        mine("b"),
        mine("n"),
        mine("k"),
        at("p", "coalesce(p.branch_id, b.branch_id)")
    );
    let mut all: Vec<Entry> = tx
        .query(&of, &[ids, &from, &to])
        .await?
        .iter()
        .map(|r| Entry {
            date: r.get(1),
            kind: ["sale", "return", "kadan", "supplier"][(r.get::<_, i32>(0) - 1) as usize],
            mode: r.get(3),
            paise: r.get(4),
            count: r.get(5),
            counter: r.get(6),
            who: r.get(7),
            note: r.get(8),
            category: None,
            id: None,
            cancelled: None,
        })
        .collect();
    all.extend(expenses(tx, ids, from, to).await?);
    all.sort_by(|a, b| a.date.cmp(&b.date));
    Ok(all)
}

async fn expenses(tx: &Transaction<'_>, ids: &Scope, from: &str, to: &str) -> Result<Vec<Entry>, Failed> {
    let of = format!(
        "SELECT e.id::text, e.spent_on::text, e.category, (-e.amount * 100)::int8, e.mode, e.note, e.cancel_reason, t.code FROM ledger.expense e
         LEFT JOIN sales.shift h ON h.org_id = e.org_id AND h.id = e.shift_id LEFT JOIN core.terminal t ON t.id = h.terminal_id
         WHERE {} AND e.spent_on BETWEEN $2::text::date AND $3::text::date ORDER BY e.spent_on, e.created_at, e.id",
        mine("e")
    );
    let rows = tx.query(&of, &[ids, &from, &to]).await?;
    Ok(rows.iter().map(|r| Entry { id: r.get(0), date: r.get(1), kind: "expense", category: r.get(2), paise: r.get(3), mode: r.get(4), count: None, counter: r.get(7), who: None, note: r.get(5), cancelled: r.get(6) }).collect())
}

/// Money put into or taken from a drawer that is no expense, or of which nobody has said yet.
struct Move {
    told: Value,
    paise: i64,
}

async fn moves(tx: &Transaction<'_>, ids: &Scope, from: &str, to: &str) -> Result<Vec<Move>, Failed> {
    let of = format!(
        "SELECT jsonb_build_object('shiftId', m.shift_id, 'line', m.line_no, 'date', (m.at AT TIME ZONE 'Asia/Kolkata')::date, 'at', to_char(m.at AT TIME ZONE 'UTC', {AT}), 'counter', t.code, 'by', m.by_name, 'amount', m.amount, 'reason', m.reason, 'setAside', a.set_at IS NOT NULL)::text, (m.amount * 100)::int8
         FROM sales.cash_move m JOIN sales.shift h ON h.org_id = m.org_id AND h.id = m.shift_id JOIN core.terminal t ON t.id = h.terminal_id
         LEFT JOIN ledger.move_set_aside a ON a.org_id = m.org_id AND a.shift_id = m.shift_id AND a.line_no = m.line_no
         WHERE {} AND m.at >= ($2::text::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND m.at < (($3::text::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
            AND NOT EXISTS (SELECT 1 FROM ledger.expense e WHERE e.org_id = m.org_id AND e.shift_id = m.shift_id AND e.line_no = m.line_no AND e.cancelled_at IS NULL)
         ORDER BY m.at, m.shift_id, m.line_no",
        mine("h")
    );
    tx.query(&of, &[ids, &from, &to]).await?.iter().map(|r| Ok(Move { told: serde_json::from_str(r.get(0))?, paise: r.get(1) })).collect()
}

/// A day there is, written YYYY-MM-DD.
fn is_day(s: &str) -> bool {
    s.len() == 10 && s.is_ascii() && Month::read(&s[..7]).is_some_and(|m| s.as_bytes()[7] == b'-' && s.as_bytes()[8..].iter().all(u8::is_ascii_digit) && &s[8..] >= "01" && *s <= *m.last())
}

/// The money of a day, and what the shop spent in its month (ADR-040).
pub async fn day_book(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let branch = given(&query, "branchId");
    let bad = branch.is_some_and(|b| !is_uuid(b));
    reading!(parts, parts.api.at("do=ledger.report.view", if bad { "" } else { branch.unwrap_or("") }, "", &headers), |who, tx| {
        let (now, _) = today(&tx).await?;
        let day = given(&query, "day").unwrap_or(&now).to_owned();
        if !is_day(&day) || day > now {
            return Ok(wrong("day must be a calendar day, today or earlier"));
        }
        if bad {
            return Ok(no_uuid("branchId"));
        }
        let ids = &scope(&who);
        let entries = entries(&tx, ids, &day, &day).await?;
        let of = format!(
            "SELECT (coalesce((SELECT sum(b.grand_total) FROM sales.bill b WHERE {bill} AND b.bill_date = $2::text::date), 0) * 100)::int8,
                    (coalesce((SELECT sum(n.grand_total) FROM sales.credit_note n WHERE {note} AND n.note_date = $2::text::date), 0) * 100)::int8,
                    (coalesce((SELECT sum(p.amount) FROM sales.bill b JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id WHERE {bill} AND b.bill_date = $2::text::date AND p.mode = 'kadan'), 0) * 100)::int8,
                    (coalesce((SELECT sum(b.grand_total) FROM purchase.purchase_bill b WHERE {bill} AND b.bill_date = $2::text::date AND b.cancelled_at IS NULL), 0) * 100)::int8,
                    (coalesce((SELECT sum(r.total) FROM purchase.purchase_return r WHERE {back} AND r.return_date = $2::text::date), 0) * 100)::int8,
                    (SELECT count(*) FROM sales.bill b WHERE {bill} AND b.bill_date = $2::text::date AND (b.shop->>'test')::boolean)",
            bill = mine("b"),
            note = mine("n"),
            back = mine("r")
        );
        let t = tx.query_one(&of, &[ids, &day]).await?;
        // Told only to whoever sees the whole shop: it is not of any one branch.
        let (count, amount) = if who.everywhere && !of_all(ids) {
            let r = tx
                .query_one(
                    &format!("SELECT count(*), (coalesce(sum(amount), 0) * 100)::int8 FROM (
                        SELECT -amount AS amount FROM crm.kadan_entry k WHERE k.{SHOP} AND type = 'receipt' AND branch_id IS NULL AND entry_date = $2::text::date
                        UNION ALL SELECT -p.amount FROM purchase.supplier_payment p LEFT JOIN purchase.purchase_bill b ON b.org_id = p.org_id AND b.id = p.bill_id WHERE p.{SHOP} AND coalesce(p.branch_id, b.branch_id) IS NULL AND p.paid_on = $2::text::date
                     ) x"),
                    &[ids, &day],
                )
                .await?;
            (r.get::<_, i64>(0), r.get(1))
        } else {
            (0, 0)
        };
        let month = Month::read(&day[..7]).ok_or("no month")?;
        let of_month = expenses(&tx, ids, &month.first(), &month.last()).await?;
        Json(json!({
            "day": day, "branchId": branch,
            "trade": { "sold": rupees(t.get(0)), "returned": rupees(t.get(1)), "onKadan": rupees(t.get(2)), "bought": rupees(t.get(3)), "sentBack": rupees(t.get(4)) },
            "byMode": by_mode(entries.iter()).iter().map(|(mode, came, went)| json!({ "mode": mode, "in": rupees(*came), "out": rupees(*went) })).collect::<Vec<_>>(),
            "entries": entries.iter().map(Entry::told).collect::<Vec<_>>(), "moves": moves(&tx, ids, &day, &day).await?.into_iter().map(|m| m.told).collect::<Vec<_>>(),
            "elsewhere": { "count": count, "amount": rupees(amount) },
            "month": spent(&by_category(of_month.iter())), "silent": silent(&tx, ids, &day).await?, "testBills": t.get::<_, i64>(5),
        }))
        .into_response()
    })
}

/// The month that was asked for, if it has begun.
fn begun(asked: Option<&str>, now: Month) -> Option<Month> {
    asked.map_or(Some(now), Month::read).filter(|m| *m <= now)
}

fn no_month() -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": "Validation failed", "errors": [{ "field": "month", "message": "A month that has begun, as 2026-12" }] }))).into_response()
}

fn paise(n: i64) -> Cell {
    Cell::Paise(n)
}

/// A month for the accountant: each day, each entry, and what was spent on what.
pub async fn day_book_file(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let branch = given(&query, "branchId");
    let bad = branch.is_some_and(|b| !is_uuid(b));
    reading!(parts, parts.api.at("do=ledger.export", if bad { "" } else { branch.unwrap_or("") }, "", &headers), |who, tx| {
        let Some(month) = begun(given(&query, "month"), today(&tx).await?.1) else { return Ok(no_month()) };
        if bad {
            return Ok(no_uuid("branchId"));
        }
        let ids = &scope(&who);
        let entries = entries(&tx, ids, &month.first(), &month.last()).await?;
        let moves = moves(&tx, ids, &month.first(), &month.last()).await?;
        note(&tx, &who, "day_book", branch.unwrap_or(&who.org), "exported", None, json!({ "month": month.to_string(), "entries": entries.len() })).await?;
        tx.commit().await?;

        let about = format!("Day book {month}, {}", if of_all(ids) { "the whole shop" } else { "one branch or the branches of the person who made this file" });
        let live: Vec<&Entry> = entries.iter().filter(|e| e.cancelled.is_none()).collect();
        let used: Vec<&str> = by_mode(live.iter().copied()).iter().map(|(mode, ..)| *mode).collect();
        let mut columns = vec![col("Date")];
        columns.extend(used.iter().flat_map(|m| [col(&format!("{} in", title(m))), col(&format!("{} out", title(m)))]));
        columns.extend([col("In"), col("Out"), wide("Of that expenses", 18)]);
        let mut dates: Vec<&str> = live.iter().map(|e| &*e.date).collect();
        dates.dedup();
        let days = dates.iter().map(|day| {
            let of = live.iter().copied().filter(|e| e.date == *day);
            let sums = by_mode(of.clone());
            let mut row: Vec<Cell> = vec![written(day).into()];
            for mode in &used {
                let (came, went) = sums.iter().find(|(m, ..)| m == mode).map_or((0, 0), |(_, came, went)| (*came, *went));
                row.extend([paise(came), paise(went)]);
            }
            row.extend([paise(sums.iter().map(|s| s.1).sum()), paise(sums.iter().map(|s| s.2).sum()), paise(by_category(of).iter().map(|c| c.1).sum())]);
            row
        });
        let side = |n: i64| [if n > 0 { paise(n) } else { Cell::Empty }, if n < 0 { paise(-n) } else { Cell::Empty }];
        let listed = entries.iter().map(|e| {
            let what = match e.kind {
                "sale" => "Sales",
                "return" => "Returned goods",
                "kadan" => "Paid on an account",
                "supplier" => "Paid to a supplier",
                _ => "Expense",
            };
            let [came, went] = side(e.paise);
            vec![
                written(&e.date).into(), what.into(), title(&e.mode).into(), came, went, e.count.map_or(Cell::Empty, |n| Cell::Number(n.into())),
                e.counter.clone().into(), e.who.clone().into(), e.category.as_deref().map(title).into(), e.note.clone().into(), e.cancelled.clone().into(),
            ]
        });
        let drawer = moves.iter().map(|m| {
            let [came, went] = side(m.paise);
            let said = |name: &str| Cell::from(m.told[name].as_str());
            vec![written(m.told["date"].as_str().unwrap_or("")).into(), said("counter"), came, went, said("reason"), said("by"), if m.told["setAside"] == true { "No expense" } else { "Nobody has said yet" }.into()]
        });
        file(
            format!("Day-book-{month}.xlsx"),
            &[
                Sheet { name: "Days".into(), notes: vec![about.clone()], columns, rows: days.collect() },
                Sheet {
                    name: "Entries".into(),
                    notes: vec![about.clone()],
                    columns: vec![col("Date"), wide("What", 22), wide("Paid by", 10), col("In"), col("Out"), wide("Documents", 11), wide("Counter", 10), wide("Name", 28), col("For"), wide("Note", 40), wide("Cancelled because", 30)],
                    rows: listed.collect(),
                },
                Sheet { name: "Expenses".into(), notes: vec![about.clone()], columns: vec![wide("For", 18), col("Amount")], rows: by_category(entries.iter()).iter().map(|(c, n)| vec![title(c).into(), paise(*n)]).collect() },
                Sheet {
                    name: "Drawer, no expense".into(),
                    notes: vec![about, "Money put into or taken from a drawer that is in none of the sums.".into()],
                    columns: vec![col("Date"), wide("Counter", 10), col("In"), col("Out"), wide("Reason", 40), wide("By", 20), wide("Decided", 24)],
                    rows: drawer.collect(),
                },
            ],
        )?
    })
}

// ---- profit and loss -----------------------------------------------------------------------------

/// What one unit had cost when it moved; where nobody knew it then, what is known of it now.
const COST: &str = "coalesce(m.cost_price, x.cost_price, v.cost_price)";
const KNOWN: &str = "JOIN catalogue.variant v ON v.id = m.variant_id LEFT JOIN inventory.batch x ON x.id = m.batch_id";
const MOVED_ON: &str = "(m.created_at AT TIME ZONE 'Asia/Kolkata')::date";
const SPAN: &str = "BETWEEN $2::text::date AND $3::text::date";
const TOP: usize = 10;

/// What bills took from the stock and credit notes put back, by the day on the document: a bill may arrive days later.
fn moved() -> String {
    format!(
        "SELECT m.variant_id, round(-m.qty_delta * {COST}, 2) AS cost FROM sales.bill b JOIN inventory.stock_movement m ON m.org_id = b.org_id AND m.ref_type = 'bill' AND m.ref_id = b.id AND m.reason = 'sale' {KNOWN} WHERE {} AND b.bill_date {SPAN}
         UNION ALL
         SELECT m.variant_id, round(-m.qty_delta * {COST}, 2) FROM sales.credit_note n JOIN inventory.stock_movement m ON m.org_id = n.org_id AND m.ref_type = 'credit_note' AND m.ref_id = n.id AND m.reason = 'return' {KNOWN} WHERE {} AND n.note_date {SPAN}",
        mine("b"),
        mine("n")
    )
}

/// Sales, cost, gross profit, what was written off, expenses, and what is left: in paise.
type Figures = [i64; 6];

async fn figures(tx: &Transaction<'_>, ids: &Scope, month: Month) -> Result<Figures, Failed> {
    let of = format!(
        "SELECT ((coalesce((SELECT sum(b.taxable_value + b.round_off) FROM sales.bill b WHERE {} AND b.bill_date {SPAN}), 0) - coalesce((SELECT sum(n.taxable_value + n.round_off) FROM sales.credit_note n WHERE {} AND n.note_date {SPAN}), 0)) * 100)::int8,
                (coalesce((SELECT sum(c.cost) FROM ({}) c), 0) * 100)::int8,
                (coalesce((SELECT -sum(round(m.qty_delta * {COST}, 2)) FROM inventory.stock_movement m {KNOWN} WHERE {} AND m.reason = 'wastage' AND {MOVED_ON} {SPAN}), 0) * 100)::int8,
                (coalesce((SELECT sum(e.amount) FROM ledger.expense e WHERE {} AND e.cancelled_at IS NULL AND e.spent_on {SPAN}), 0) * 100)::int8",
        mine("b"),
        mine("n"),
        moved(),
        mine("m"),
        mine("e")
    );
    let r = tx.query_one(&of, &[ids, &month.first(), &month.last()]).await?;
    let (sales, cost, lost, spent): (i64, i64, i64, i64) = (r.get(0), r.get(1), r.get(2), r.get(3));
    Ok([sales, cost, sales - cost, lost, spent, sales - cost - lost - spent])
}

fn told(f: Figures) -> Value {
    let [sales, cost, gross, lost, spent, profit] = f.map(rupees);
    json!({ "sales": sales, "cost": cost, "gross": gross, "writtenOff": lost, "expenses": spent, "profit": profit })
}

struct Item {
    id: String,
    name: String,
    name_ta: Option<String>,
    unit: String,
    milli: i64,
    sales: i64,
    cost: i64,
    unknown: bool,
}

/// Each item sold or returned in the month, the most profitable first.
async fn items(tx: &Transaction<'_>, ids: &Scope, month: Month) -> Result<Vec<Item>, Failed> {
    let of = format!(
        "WITH sold AS MATERIALIZED (
            SELECT variant_id, sum(qty) AS qty, sum(sales) AS sales FROM (
                SELECT l.variant_id, l.qty, l.taxable_value AS sales FROM sales.bill b JOIN sales.bill_line l ON l.org_id = b.org_id AND l.bill_id = b.id WHERE {} AND b.bill_date {SPAN}
                UNION ALL
                SELECT l.variant_id, -c.qty, -c.taxable_value FROM sales.credit_note n JOIN sales.credit_line c ON c.org_id = n.org_id AND c.note_id = n.id JOIN sales.bill_line l ON l.org_id = c.org_id AND l.bill_id = c.bill_id AND l.line_no = c.line_no WHERE {} AND n.note_date {SPAN}
            ) d GROUP BY 1
         ), cost AS MATERIALIZED (SELECT variant_id, sum(cost) AS cost, bool_or(cost IS NULL) AS unknown FROM ({}) m GROUP BY 1)
         SELECT d.variant_id::text, p.name, p.name_ta, u.code, (d.qty * 1000)::int8, (d.sales * 100)::int8, (coalesce(c.cost, 0) * 100)::int8, coalesce(c.unknown, false)
         FROM sold d JOIN catalogue.variant v ON v.id = d.variant_id JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id LEFT JOIN cost c ON c.variant_id = d.variant_id
         ORDER BY d.sales - coalesce(c.cost, 0) DESC, p.name, d.variant_id",
        mine("b"),
        mine("n"),
        moved()
    );
    let rows = tx.query(&of, &[ids, &month.first(), &month.last()]).await?;
    Ok(rows.iter().map(|r| Item { id: r.get(0), name: r.get(1), name_ta: r.get(2), unit: r.get(3), milli: r.get(4), sales: r.get(5), cost: r.get(6), unknown: r.get(7) }).collect())
}

/// What the shop earned in a month: sales less what the goods had cost, less what was written off and spent (ADR-041). What
/// goods cost is told only to those who may see it.
pub async fn profit(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let branch = given(&query, "branchId");
    let bad = branch.is_some_and(|b| !is_uuid(b));
    reading!(parts, parts.api.at("do=ledger.report.view,catalogue.cost.view", if bad { "" } else { branch.unwrap_or("") }, "", &headers), |who, tx| {
        let Some(month) = begun(given(&query, "month"), today(&tx).await?.1) else { return Ok(no_month()) };
        if bad {
            return Ok(no_uuid("branchId"));
        }
        let ids = &scope(&who);
        let (from, to) = (month.first(), month.last());
        let items = items(&tx, ids, month).await?;
        let of = format!("SELECT e.category, (sum(e.amount) * 100)::int8 FROM ledger.expense e WHERE {} AND e.cancelled_at IS NULL AND e.spent_on {SPAN} GROUP BY 1 ORDER BY 2 DESC, 1", mine("e"));
        let spent: Vec<(String, i64)> = tx.query(&of, &[ids, &from, &to]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
        let of = format!(
            "SELECT (coalesce((SELECT sum(round(m.qty_delta * {COST}, 2)) FROM inventory.stock_movement m {KNOWN} WHERE {} AND m.reason IN ('count', 'adjustment') AND {MOVED_ON} {SPAN}), 0) * 100)::int8,
                    (SELECT count(*) FROM sales.bill b WHERE {} AND b.bill_date {SPAN} AND (b.shop->>'test')::boolean)",
            mine("m"),
            mine("b")
        );
        let rest = tx.query_one(&of, &[ids, &from, &to]).await?;
        let gross = |i: &Item| i.sales - i.cost;
        let item = |i: &Item| json!({ "variantId": i.id, "name": i.name, "nameTa": i.name_ta, "unit": i.unit, "qty": qty(i.milli), "sales": rupees(i.sales), "cost": rupees(i.cost), "gross": rupees(gross(i)) });
        let unknown = || items.iter().filter(|i| i.unknown);
        Json(json!({
            "month": month.to_string(), "branchId": branch, "now": told(figures(&tx, ids, month).await?), "before": told(figures(&tx, ids, month.before()).await?),
            "expenses": spent.iter().map(|(category, n)| json!({ "category": category, "amount": rupees(*n) })).collect::<Vec<_>>(),
            "best": items.iter().filter(|i| gross(i) > 0).take(TOP).map(item).collect::<Vec<_>>(), "losing": items.iter().rev().filter(|i| gross(i) < 0).take(TOP).map(item).collect::<Vec<_>>(),
            "unknown": { "sales": rupees(unknown().map(|i| i.sales).sum()), "items": unknown().take(50).map(|i| json!({ "variantId": i.id, "name": i.name, "nameTa": i.name_ta })).collect::<Vec<_>>() },
            "stockFound": rupees(rest.get(0)), "silent": silent(&tx, ids, &to).await?, "testBills": rest.get::<_, i64>(1),
        }))
        .into_response()
    })
}

/// The months of the financial year up to this one, and every item of the month.
pub async fn profit_file(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let branch = given(&query, "branchId");
    let bad = branch.is_some_and(|b| !is_uuid(b));
    reading!(parts, parts.api.at("do=ledger.export,catalogue.cost.view", if bad { "" } else { branch.unwrap_or("") }, "", &headers), |who, tx| {
        let Some(month) = begun(given(&query, "month"), today(&tx).await?.1) else { return Ok(no_month()) };
        if bad {
            return Ok(no_uuid("branchId"));
        }
        let ids = &scope(&who);
        let mut months = vec![month];
        while months[0].month != 4 {
            months.insert(0, months[0].before());
        }
        let mut year = vec![];
        for m in &months {
            year.push(figures(&tx, ids, *m).await?);
        }
        let items = items(&tx, ids, month).await?;
        note(&tx, &who, "profit_report", branch.unwrap_or(&who.org), "exported", None, json!({ "month": month.to_string(), "items": items.len() })).await?;
        tx.commit().await?;

        let whose = if of_all(ids) { "The whole shop" } else { "One branch or the branches of the person who made this file" };
        let mut columns = vec![wide("", 36)];
        columns.extend(months.iter().map(|m| col(&m.to_string())));
        columns.push(col("Together"));
        let lines = ["Sales, without GST, less returns", "Cost of the goods sold", "Gross profit", "Goods written off", "Expenses", "Profit"];
        let rows = lines.iter().enumerate().map(|(i, title)| {
            let mut row = vec![Cell::from(*title)];
            row.extend(year.iter().map(|f| paise(f[i])));
            row.push(paise(year.iter().map(|f| f[i]).sum()));
            row
        });
        let without = items.iter().filter(|i| i.unknown).count().min(50);
        let mut notes = vec![format!("Items sold in {month}")];
        if without > 0 {
            notes.push(format!("{without} items without a cost price: their whole price counts as profit."));
        }
        file(
            format!("Profit-{month}.xlsx"),
            &[
                Sheet {
                    name: "Profit and loss".into(),
                    notes: vec![
                        format!("{whose}. From the shop's own books; to be checked by the accountant."),
                        "Cost is what the goods had cost when they were sold. Not in the profit: interest, depreciation, taxes on income, and differences found when the stock was counted.".into(),
                    ],
                    columns,
                    rows: rows.collect(),
                },
                Sheet {
                    name: "Items".into(),
                    notes,
                    columns: vec![wide("Item", 40), col("Quantity"), wide("Unit", 8), col("Sales"), col("Cost"), col("Gross profit")],
                    rows: items.iter().map(|i| vec![i.name.as_str().into(), Cell::Milli(i.milli), i.unit.as_str().into(), paise(i.sales), paise(i.cost), paise(i.sales - i.cost)]).collect(),
                },
            ],
        )?
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(kind: &'static str, mode: &str, paise: i64, category: Option<&str>, cancelled: bool) -> Entry {
        Entry { date: "2026-12-31".into(), kind, mode: mode.into(), paise, count: None, counter: None, who: None, note: None, category: category.map(Into::into), id: None, cancelled: cancelled.then(|| "Twice".into()) }
    }

    #[test]
    fn what_came_in_is_kept_apart_from_what_went_out() {
        let all = [entry("sale", "cash", 10, None, false), entry("sale", "cash", 20, None, false), entry("return", "cash", -30, None, false), entry("sale", "upi", 9_999, None, false), entry("expense", "cash", -4_000, Some("tea"), true)];
        assert_eq!(by_mode(all.iter()), [("cash", 30, 30), ("upi", 9_999, 0)]);
    }

    #[test]
    fn expenses_are_added_up_by_what_they_were_for_the_most_first() {
        let all = [entry("expense", "cash", -2_010, Some("tea"), false), entry("expense", "cash", -500_000, Some("rent"), false), entry("expense", "cash", -2_020, Some("tea"), false), entry("expense", "cash", -90_000, Some("wages"), true), entry("supplier", "cash", -70_000, None, false)];
        assert_eq!(by_category(all.iter()), [("rent", 500_000), ("tea", 4_030)]);
    }

    #[test]
    fn months_and_days_are_those_of_the_calendar() {
        let m = |s| Month::read(s).unwrap();
        assert_eq!([m("2027-02").last(), m("2028-02").last(), m("2026-12").last(), m("2027-04").first()], ["2027-02-28", "2028-02-29", "2026-12-31", "2027-04-01"]);
        assert_eq!([m("2027-01").before(), m("2026-12").before(), m("2026-10").after(3), m("2027-03").after(0)], [m("2026-12"), m("2026-11"), m("2027-01"), m("2027-03")]);
        for wrong in ["2027-13", "2027-00", "1999-01", "2027-1", "27-01", "2027-01-01", "", "20a7-01", "+027-01"] {
            assert_eq!(Month::read(wrong), None, "{wrong}");
        }
        assert!(["2027-01-31", "2028-02-29"].into_iter().all(is_day));
        assert!(!["2027-02-29", "2027-01-00", "2027-01-32", "2027-1-1", "2027-01-1x", "2027/01/01", ""].into_iter().any(is_day));
    }
}
