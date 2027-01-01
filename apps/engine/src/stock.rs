//! A shop's stock, read (ADR-058): what stands in each branch, the ledger of an item, its batches, and what is past its date
//! or near it. Entries, counts and transfers are still the API's. Quantities are whole thousandths of a unit here.

use crate::catalogue::{AT, COST, most, no_uuid, typed};
use crate::gallery::{away_as, is_uuid, refused};
use crate::web::Parts;
use crate::{Failed, db::reading};
use axum::Json;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use std::collections::HashMap;
use tokio_postgres::Row;
use tokio_postgres::types::{FromSql, Type};

type Asked = Query<HashMap<String, String>>;

/// How many days ahead the shop wants to hear about a batch's expiry.
const ALERT: &str = "inventory.expiry_alert_days";
/// The day on the shop's calendar. The shops are in India, whatever clock the server keeps.
pub const TODAY: &str = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
/// Places of the branches in `$1`, or of every branch.
const HERE: &str = "(SELECT l.id FROM inventory.location l WHERE $1::text[] IS NULL OR l.branch_id = ANY($1::text[]::uuid[]))";
const UNIT: &str = "u.code AS unit_code, u.name AS unit_name, u.name_ta AS unit_name_ta, u.decimals";

fn away(why: Failed) -> Response {
    away_as(why, "the stock", "AWAY", "This does not work right now")
}

/// What was asked under this name; an empty answer is none.
pub fn given<'a>(query: &'a HashMap<String, String>, name: &str) -> Option<&'a str> {
    query.get(name).map(String::as_str).filter(|v| !v.is_empty())
}

/// The first of these that names something and is no id.
fn wrong(ids: &[(&str, Option<&str>)]) -> Option<Response> {
    ids.iter().find(|(_, id)| id.is_some_and(|id| !is_uuid(id))).map(|(name, _)| no_uuid(name))
}

fn invalid(field: &str, message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": "Validation failed", "errors": [{ "field": field, "message": message }] }))).into_response()
}

pub fn qty(milli: i64) -> f64 {
    milli as f64 / 1000.0
}

/// "12", "23.5", "−1.5", and with `signed` "+25", with no more decimals than the unit has.
fn text(milli: i64, decimals: i32, signed: bool) -> String {
    let decimals = decimals.clamp(0, 3) as usize;
    let step = 10u64.pow(3 - decimals as u32);
    let (size, whole) = ((milli.unsigned_abs() + step / 2) / step, 10u64.pow(decimals as u32));
    let sign = if milli < 0 { "−" } else if signed && milli > 0 { "+" } else { "" };
    let part = format!("{:0decimals$}", size % whole);
    let part = if decimals == 0 { "" } else { part.trim_end_matches('0') };
    format!("{sign}{}{}{part}", size / whole, if part.is_empty() { "" } else { "." })
}

fn unit(r: &Row) -> Value {
    json!({ "code": r.get::<_, &str>("unit_code"), "name": r.get::<_, &str>("unit_name"), "nameTa": r.get::<_, Option<&str>>("unit_name_ta"), "decimals": r.get::<_, i32>("decimals") })
}

/// What an item's batches show against today.
fn state(days_left: Option<i32>, alert: i64) -> &'static str {
    match days_left {
        None => "no_date",
        Some(d) if d < 0 => "expired",
        Some(d) if i64::from(d) <= alert => "expiring",
        Some(_) => "fresh",
    }
}

fn alert_days(setting: &Value) -> Result<i64, Failed> {
    setting.as_i64().ok_or_else(|| "the API did not say how many days ahead".into())
}

/// A uuid as the database sends it: sixteen bytes, enough to find an item by.
#[derive(PartialEq, Eq, Hash)]
struct Id([u8; 16]);

impl<'a> FromSql<'a> for Id {
    fn from_sql(_: &Type, raw: &'a [u8]) -> Result<Self, Failed> {
        Ok(Self(raw.try_into()?))
    }
    fn accepts(of: &Type) -> bool {
        *of == Type::UUID
    }
}

/// Rows that begin with an item, found by it.
fn by_item(rows: Vec<Row>) -> HashMap<Id, Row> {
    rows.into_iter().map(|r| (r.get(0), r)).collect()
}

enum Show {
    All,
    Low,
    Negative,
}

pub async fn levels(state: State<Parts>, headers: HeaderMap, query: Asked) -> Response {
    items(state, headers, query, Show::All).await
}

/// Items at or below their reorder level (AC-INV-006).
pub async fn low(state: State<Parts>, headers: HeaderMap, Query(mut query): Asked) -> Response {
    query.remove("q");
    items(state, headers, Query(query), Show::Low).await
}

/// Items below zero: exceptions to fix (Offline-Sync §8).
pub async fn below_zero(state: State<Parts>, headers: HeaderMap, Query(mut query): Asked) -> Response {
    query.remove("q");
    items(state, headers, Query(query), Show::Negative).await
}

/// On-hand of each item at a branch, or at every branch the caller works at; with what of it is past its date or near it, and
/// what other branches have sent here and nobody has received yet (AC-INV-010).
async fn items(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked, show: Show) -> Response {
    let branch = given(&query, "branchId");
    let bad = wrong(&[("branchId", branch)]);
    let words = typed(query.get("q")).replace(['%', '_'], "").replace('\\', "\\\\");
    reading!(parts, parts.api.member_at(COST, if bad.is_some() { "" } else { branch.unwrap_or("") }, ALERT, &headers), |who, tx| {
        if let Some(bad) = bad {
            return Ok(bad);
        }
        // What an item holds is added up by itself and joined here: joined by the database, a search in a shop of some size went
        // through all of it again for each item found.
        let held = format!("SELECT s.variant_id, (sum(s.qty_on_hand) * 1000)::int8, to_char(max(s.as_of) AT TIME ZONE 'UTC', {AT}) FROM inventory.stock_snapshot s WHERE s.location_id IN {HERE} GROUP BY s.variant_id");
        let dated = format!(
            "SELECT s.variant_id, count(DISTINCT s.batch_id), (coalesce(sum(s.qty_on_hand) FILTER (WHERE s.qty_on_hand > 0 AND b.expiry_date < {TODAY}), 0) * 1000)::int8,
                (coalesce(sum(s.qty_on_hand) FILTER (WHERE s.qty_on_hand > 0 AND b.expiry_date BETWEEN {TODAY} AND {TODAY} + $2::int), 0) * 1000)::int8
             FROM inventory.batch_stock s JOIN inventory.batch b ON b.id = s.batch_id WHERE s.qty_on_hand <> 0 AND s.location_id IN {HERE} GROUP BY s.variant_id"
        );
        let coming = "SELECT l.variant_id, (sum(l.qty_sent) * 1000)::int8 FROM inventory.transfer t JOIN inventory.transfer_line l ON l.transfer_id = t.id
             WHERE t.status = 'in_transit' AND ($1::text[] IS NULL OR t.to_branch_id = ANY($1::text[]::uuid[])) GROUP BY l.variant_id";
        let of = format!(
            "SELECT v.id::text, p.id::text, p.name, p.name_ta, v.sku, p.track_batches, {UNIT}, (v.reorder_level * 1000)::int8, v.id
             FROM catalogue.variant v JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id
             WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.name_ta ILIKE '%' || $1 || '%' OR v.sku ILIKE $1 || '%')
             ORDER BY p.name, v.id"
        );
        let (held, dated, coming) = (by_item(tx.query(&held, &[&who.branches]).await?), by_item(tx.query(&dated, &[&who.branches, &(alert_days(&who.setting)? as i32)]).await?), by_item(tx.query(coming, &[&who.branches]).await?));
        let rows = tx.query(&of, &[&words]).await?;
        let told = rows.iter().filter_map(|r| {
            let item: Id = r.get(11);
            let (held, dated, coming) = (held.get(&item), dated.get(&item), coming.get(&item).map_or(0, |c| c.get::<_, i64>(1)));
            let (decimals, reorder, on) = (r.get("decimals"), r.get::<_, Option<i64>>(10), held.map_or(0, |h| h.get::<_, i64>(1)));
            let low = reorder.is_some_and(|level| on <= level);
            if matches!(show, Show::Low) && !low || matches!(show, Show::Negative) && on >= 0 {
                return None;
            }
            Some(json!({
                "variantId": r.get::<_, &str>(0), "productId": r.get::<_, &str>(1), "name": r.get::<_, &str>(2), "nameTa": r.get::<_, Option<&str>>(3), "sku": r.get::<_, &str>(4), "unit": unit(r),
                "onHand": qty(on), "onHandText": text(on, decimals, false), "reorderLevel": reorder.map(qty), "low": low, "negative": on < 0,
                "lastMovementAt": held.map(|h| h.get::<_, &str>(2)), "trackBatches": r.get::<_, bool>(5), "batches": dated.map_or(0, |d| d.get::<_, i64>(1)),
                "expiredOnHand": qty(dated.map_or(0, |d| d.get(2))), "expiringOnHand": qty(dated.map_or(0, |d| d.get(3))), "incoming": qty(coming), "incomingText": text(coming, decimals, false),
            }))
        });
        Json(told.collect::<Vec<_>>()).into_response()
    })
}

/// The ledger of one item, newest first; of one of its batches when that is named.
pub async fn movements(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let (variant, branch, batch) = (query.get("variantId").map_or("", String::as_str), given(&query, "branchId"), given(&query, "batchId"));
    let bad = wrong(&[("variantId", Some(variant)), ("branchId", branch), ("batchId", batch)]);
    reading!(parts, parts.api.member_at(COST, if bad.is_some() { "" } else { branch.unwrap_or("") }, "", &headers), |who, tx| {
        if let Some(bad) = bad {
            return Ok(bad);
        }
        // Rows written in one step carry the same time: their ids, which grow with time, keep the order steady.
        let of = format!(
            "SELECT jsonb_build_object('id', m.id, 'reason', m.reason, 'note', m.note, 'refType', m.ref_type, 'batchId', m.batch_id, 'batchNo', b.batch_no, 'countNo', c.count_no, 'transferNo', t.doc_no, 'by', w.name,
                'createdAt', to_char(m.created_at AT TIME ZONE 'UTC', {AT}))::text, (m.qty_delta * 1000)::int8, u.decimals
             FROM inventory.stock_movement m JOIN catalogue.unit u ON u.id = m.unit_id LEFT JOIN core.\"user\" w ON w.id = m.created_by LEFT JOIN inventory.batch b ON b.id = m.batch_id
                LEFT JOIN inventory.stock_count_line cl ON m.ref_type = 'stock_count_line' AND cl.id = m.ref_id LEFT JOIN inventory.stock_count c ON c.id = cl.count_id
                LEFT JOIN inventory.transfer_line tl ON m.ref_type = 'transfer_line' AND tl.id = m.ref_id LEFT JOIN inventory.transfer t ON t.id = tl.transfer_id
             WHERE m.variant_id = $2::text::uuid AND ($1::text[] IS NULL OR m.branch_id = ANY($1::text[]::uuid[])) AND ($3::text IS NULL OR m.batch_id = $3::text::uuid)
             ORDER BY m.created_at DESC, m.id DESC LIMIT $4"
        );
        let rows = tx.query(&of, &[&who.branches, &variant, &batch, &most(query.get("limit"), 500.0)]).await?;
        let told = rows.iter().map(|r| {
            let (mut row, delta): (Value, i64) = (serde_json::from_str(r.get(0))?, r.get(1));
            row["qtyDelta"] = qty(delta).into();
            row["qtyText"] = text(delta, r.get(2), true).into();
            Ok(row)
        });
        Json(told.collect::<Result<Vec<_>, Failed>>()?).into_response()
    })
}

/// A batch as far as it decides where a quantity comes from: what it shows, and how long it may still be sold.
struct Part {
    milli: i64,
    days_left: Option<i32>,
}

/// Where a quantity should come from.
#[derive(Debug, PartialEq, Default)]
struct Plan {
    /// Which batch, and how much of it.
    take: Vec<(usize, i64)>,
    loose: i64,
    short: i64,
    /// Past their date and still showing stock: never suggested, always told.
    expired: Vec<usize>,
}

/// First-expiring first (AC-INV-004), as `planFefo` in `libs/domain/inventory`, by which bills are written: `parts` stand in
/// that order already. After the batches comes stock without one, and the rest is short.
fn plan(parts: &[Part], loose: i64, qty: i64) -> Plan {
    let (mut plan, mut left) = (Plan::default(), qty);
    for (i, part) in parts.iter().enumerate().filter(|(_, p)| p.milli > 0) {
        if part.days_left.is_some_and(|d| d < 0) {
            plan.expired.push(i);
        } else if left > 0 {
            let some = part.milli.min(left);
            plan.take.push((i, some));
            left -= some;
        }
    }
    plan.loose = loose.max(0).min(left);
    plan.short = left - plan.loose;
    plan
}

/// One item's stock by batch, first-expiring first, with what it holds beyond its batches; with `qty`, also which batches
/// that quantity should come from.
pub async fn batches(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let (variant, branch) = (query.get("variantId").map_or("", String::as_str), given(&query, "branchId"));
    let bad = wrong(&[("variantId", Some(variant)), ("branchId", branch)]);
    reading!(parts, parts.api.member_at(COST, if bad.is_some() { "" } else { branch.unwrap_or("") }, ALERT, &headers), |who, tx| {
        if let Some(bad) = bad {
            return Ok(bad);
        }
        let of = format!(
            "SELECT p.name, p.name_ta, v.sku, p.track_batches, {UNIT}, {TODAY}::text,
                (coalesce((SELECT sum(s.qty_on_hand) FROM inventory.stock_snapshot s WHERE s.variant_id = v.id AND s.location_id IN {HERE}), 0) * 1000)::int8
             FROM catalogue.variant v JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id WHERE v.id = $2::text::uuid AND v.deleted_at IS NULL"
        );
        let Some(item) = tx.query_opt(&of, &[&who.branches, &variant]).await? else {
            return Ok(refused(StatusCode::NOT_FOUND, "PRODUCT_NOT_FOUND", "Product not found"));
        };
        let (decimals, on): (i32, i64) = (item.get("decimals"), item.get(9));
        let wanted = match given(&query, "qty") {
            None => None,
            Some(typed) => match quantity(typed, decimals) {
                Some(wanted) => Some(wanted),
                None if decimals == 0 => return Ok(invalid("qty", "A whole number, more than zero")),
                None => return Ok(invalid("qty", &format!("More than zero, up to {decimals} decimals"))),
            },
        };
        // By date, then those without one; where that is equal by when they came, as the API tells times, and by their id.
        let of = format!(
            "SELECT b.id::text, b.batch_no, b.mfg_date::text, b.expiry_date::text, b.mrp::float8, CASE WHEN $3 THEN b.cost_price::float8 END, b.expiry_date - {TODAY}, (sum(s.qty_on_hand) * 1000)::int8
             FROM inventory.batch_stock s JOIN inventory.batch b ON b.id = s.batch_id WHERE s.variant_id = $2::text::uuid AND s.location_id IN {HERE}
             GROUP BY b.id HAVING sum(s.qty_on_hand) <> 0 ORDER BY b.expiry_date NULLS LAST, date_trunc('milliseconds', b.created_at), b.id"
        );
        let rows = tx.query(&of, &[&who.branches, &variant, &who.also]).await?;
        let alert = alert_days(&who.setting)?;
        let held: Vec<Part> = rows.iter().map(|r| Part { milli: r.get(7), days_left: r.get(6) }).collect();
        let told = rows.iter().zip(&held).map(|(r, part)| {
            json!({
                "batchId": r.get::<_, &str>(0), "batchNo": r.get::<_, &str>(1), "mfgDate": r.get::<_, Option<&str>>(2), "expiryDate": r.get::<_, Option<&str>>(3), "mrp": r.get::<_, Option<f64>>(4), "costPrice": r.get::<_, Option<f64>>(5),
                "onHand": qty(part.milli), "onHandText": text(part.milli, decimals, false), "state": state(part.days_left, alert), "daysLeft": part.days_left,
            })
        });
        let loose = held.iter().fold(on, |left, part| left - part.milli);
        let mut view = json!({
            "variantId": variant, "name": item.get::<_, &str>(0), "nameTa": item.get::<_, Option<&str>>(1), "sku": item.get::<_, &str>(2), "unit": unit(&item), "trackBatches": item.get::<_, bool>(3),
            "today": item.get::<_, &str>(8), "alertDays": alert, "onHand": qty(on), "onHandText": text(on, decimals, false), "withoutBatch": qty(loose), "withoutBatchText": text(loose, decimals, false),
            "batches": told.collect::<Vec<_>>(),
        });
        if let Some(wanted) = wanted {
            let plan = plan(&held, loose, wanted);
            let named = |i: usize| (rows[i].get::<_, &str>(0), rows[i].get::<_, &str>(1), rows[i].get::<_, Option<&str>>(3));
            let take = plan.take.iter().map(|&(i, some)| {
                let (id, no, date) = named(i);
                json!({ "batchId": id, "batchNo": no, "expiryDate": date, "qty": qty(some), "qtyText": text(some, decimals, false) })
            });
            let expired = plan.expired.iter().map(|&i| {
                let (id, no, date) = named(i);
                json!({ "batchId": id, "batchNo": no, "expiryDate": date, "daysLeft": held[i].days_left, "onHand": qty(held[i].milli), "onHandText": text(held[i].milli, decimals, false) })
            });
            view["plan"] = json!({ "qty": qty(wanted), "take": take.collect::<Vec<_>>(), "fromWithoutBatch": qty(plan.loose), "short": qty(plan.short), "expired": expired.collect::<Vec<_>>() });
        }
        Json(view).into_response()
    })
}

/// More than zero, and no finer than the unit; in thousandths. More than a shop's stock can be written as is none.
fn quantity(typed: &str, decimals: i32) -> Option<i64> {
    let n = typed.trim().parse::<f64>().ok().filter(|n| *n > 0.0 && *n < 1e11)?;
    let fine = n * 10f64.powi(decimals);
    ((fine - fine.round()).abs() < 1e-6).then(|| (n * 1000.0).round() as i64)
}

/// What so many thousandths at this cost, in ten-thousandths of a rupee, come to in paise.
fn value(milli: i64, cost: i64) -> i64 {
    ((i128::from(milli) * i128::from(cost) + 50_000) / 100_000) as i64
}

/// Batches that still show stock and are past their date or near it, the earliest first: as far ahead as asked, or else as
/// the shop's own setting says.
pub async fn expiry(State(parts): State<Parts>, headers: HeaderMap, Query(query): Asked) -> Response {
    let branch = given(&query, "branchId");
    let days = given(&query, "withinDays").map(|d| if d.trim().is_empty() { Some(0.0) } else { d.trim().parse::<f64>().ok() }.filter(|d| d.fract() == 0.0 && (0.0..=730.0).contains(d)));
    let bad = wrong(&[("branchId", branch)]).or_else(|| (days == Some(None)).then(|| invalid("withinDays", "A whole number of days from 0 to 730")));
    reading!(parts, parts.api.member_at(COST, if bad.is_some() { "" } else { branch.unwrap_or("") }, ALERT, &headers), |who, tx| {
        if let Some(bad) = bad {
            return Ok(bad);
        }
        let alert = alert_days(&who.setting)?;
        let within = days.flatten().map_or(alert, |d| d as i64);
        let of = format!(
            "SELECT b.id::text, b.batch_no, v.id::text, p.id::text, p.name, p.name_ta, v.sku, {UNIT}, b.mfg_date::text, b.expiry_date::text, b.expiry_date - {TODAY}, (sum(s.qty_on_hand) * 1000)::int8, (b.cost_price * 10000)::int8
             FROM inventory.batch_stock s JOIN inventory.batch b ON b.id = s.batch_id JOIN catalogue.variant v ON v.id = s.variant_id JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id
             WHERE b.expiry_date <= {TODAY} + $2::int AND v.deleted_at IS NULL AND p.deleted_at IS NULL AND s.location_id IN {HERE}
             GROUP BY b.id, p.id, v.id, u.id HAVING sum(s.qty_on_hand) > 0 ORDER BY b.expiry_date, p.name, b.batch_no, b.id"
        );
        let found = tx.query(&of, &[&who.branches, &(within as i32)]).await?;
        let today: String = tx.query_one(&format!("SELECT {TODAY}::text"), &[]).await?.get(0);
        // Batches, paise and batches of unknown cost: past their date, and near it.
        let mut sides = [(0, 0, 0); 2];
        let mut rows = Vec::with_capacity(found.len());
        for r in &found {
            let (left, on, cost): (i32, i64, Option<i64>) = (r.get(13), r.get(14), r.get(15));
            let worth = cost.map(|cost| value(on, cost));
            let side = &mut sides[usize::from(left >= 0)];
            side.0 += 1;
            match worth {
                Some(paise) => side.1 += paise,
                None => side.2 += 1,
            }
            // A cost leaves only for who may see it, and so does all that is worked out from it.
            let (cost, worth) = if who.also { (cost, worth) } else { (None, None) };
            rows.push(json!({
                "batchId": r.get::<_, &str>(0), "batchNo": r.get::<_, &str>(1), "variantId": r.get::<_, &str>(2), "productId": r.get::<_, &str>(3), "name": r.get::<_, &str>(4), "nameTa": r.get::<_, Option<&str>>(5), "sku": r.get::<_, &str>(6),
                "unit": unit(r), "mfgDate": r.get::<_, Option<&str>>(11), "expiryDate": r.get::<_, &str>(12), "daysLeft": left, "state": if left < 0 { "expired" } else { "expiring" },
                "onHand": qty(on), "onHandText": text(on, r.get("decimals"), false), "costPrice": cost.map(|c| c as f64 / 10_000.0), "value": worth.map(|v| v as f64 / 100.0),
            }));
        }
        let [expired, expiring] = sides.map(|(batches, paise, unvalued)| match who.also {
            true => json!({ "batches": batches, "value": paise as f64 / 100.0, "unvalued": unvalued }),
            false => json!({ "batches": batches, "value": null, "unvalued": null }),
        });
        Json(json!({ "today": today, "alertDays": alert, "withinDays": within, "expired": expired, "expiring": expiring, "rows": rows })).into_response()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quantity_is_written_as_the_unit_has_it() {
        for (milli, decimals, signed, says) in [
            (12_000, 0, false, "12"), (23_500, 3, false, "23.5"), (-1_500, 3, false, "−1.5"), (25_000, 3, true, "+25"), (0, 3, true, "0"), (100_000, 3, false, "100"),
            (50, 3, false, "0.05"), (-5, 3, true, "−0.005"), (2_500, 0, false, "3"), (1_250, 1, false, "1.3"), (1_005, 2, false, "1.01"), (10_000, 1, false, "10"),
        ] {
            assert_eq!(text(milli, decimals, signed), says, "{milli} {decimals}");
        }
    }

    #[test]
    fn a_quantity_typed_is_more_than_zero_and_no_finer_than_the_unit() {
        for (typed, decimals, is) in [("1.5", 3, Some(1_500)), (" 2 ", 0, Some(2_000)), ("0.001", 3, Some(1)), ("1.5", 0, None), ("0.0001", 3, None), ("0", 3, None), ("-1", 3, None), ("x", 3, None), ("NaN", 3, None), ("inf", 3, None), ("1e300", 0, None)] {
            assert_eq!(quantity(typed, decimals), is, "{typed}");
        }
    }

    #[test]
    fn stock_at_cost_is_rounded_to_the_paisa_half_up() {
        assert_eq!([value(9_000, 374_300), value(500, 374_300), value(1, 1), value(3_333, 0)], [33_687, 1_872, 0, 0]);
    }

    #[test]
    fn what_expires_first_goes_first_and_what_has_expired_never_goes() {
        let part = |milli, days_left| Part { milli, days_left };
        let parts = [part(4_000, Some(-1)), part(3_000, Some(0)), part(-2_000, Some(3)), part(5_000, Some(9)), part(1_500, None)];
        assert_eq!(plan(&parts, 2_000, 2_500), Plan { take: vec![(1, 2_500)], loose: 0, short: 0, expired: vec![0] });
        assert_eq!(plan(&parts, 2_000, 9_000), Plan { take: vec![(1, 3_000), (3, 5_000), (4, 1_000)], loose: 0, short: 0, expired: vec![0] });
        assert_eq!(plan(&parts, 2_000, 12_000), Plan { take: vec![(1, 3_000), (3, 5_000), (4, 1_500)], loose: 2_000, short: 500, expired: vec![0] });
        assert_eq!(plan(&parts, -2_000, 10_000).short, 500);
    }

    #[test]
    fn a_batch_may_be_sold_on_its_last_day() {
        assert_eq!([None, Some(-1), Some(0), Some(30), Some(31)].map(|d| state(d, 30)), ["no_date", "expired", "expiring", "expiring", "fresh"]);
    }
}
