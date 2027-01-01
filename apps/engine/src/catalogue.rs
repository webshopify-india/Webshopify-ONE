//! A shop's items, read (ADR-057): units, tax classes, groups, and the items themselves. `goods.rs`
//! writes them. What a scanned code stands for is the API's: the counter reads codes by the same rules.

use crate::gallery::{away_as, is_uuid, refused};
use crate::web::Parts;
use crate::{Failed, api, db::reading};
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use deadpool_postgres::Transaction;
use serde_json::{Value, json};
use std::collections::HashMap;

/// Who sees what an item cost (OD-034).
pub const COST: &str = "catalogue.cost.view";

fn away(why: Failed) -> Response {
    away_as(why, "the catalogue", "AWAY", "This does not work right now")
}

/// As JavaScript writes a date: in UTC, to the thousandth of a second.
pub const AT: &str = "'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'";

/// One column of JSON texts, as a list.
async fn list(tx: &Transaction<'_>, of: &str) -> Result<Vec<Value>, Failed> {
    Ok(tx.query(of, &[]).await?.iter().map(|r| serde_json::from_str(r.get(0))).collect::<Result<_, _>>()?)
}

/// The platform's units and the shop's own.
pub async fn units(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    reading!(parts, parts.api.member(COST, &headers), |_who, tx| {
        let of = format!("SELECT jsonb_build_object('id', id, 'orgId', org_id, 'code', code, 'name', name, 'nameTa', name_ta, 'decimals', decimals, 'createdAt', to_char(created_at AT TIME ZONE 'UTC', {AT}))::text FROM catalogue.unit ORDER BY code");
        Json(list(&tx, &of).await?).into_response()
    })
}

/// Tax classes with the history of their rates, and the rate in force today.
pub async fn tax_classes(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    reading!(parts, parts.api.member(COST, &headers), |_who, tx| {
        let of = format!(
            "SELECT jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'nameTa', c.name_ta, 'platform', c.org_id IS NULL, 'ratePercent', {RATE},
                'rates', coalesce((SELECT jsonb_agg(jsonb_build_object('ratePercent', r.rate_percent, 'cessPercent', r.cess_percent, 'effectiveFrom', r.effective_from, 'effectiveTo', r.effective_to, 'source', r.source) ORDER BY r.effective_from, r.id) FROM tax.tax_rate r WHERE r.tax_class_id = c.id), '[]'::jsonb))::text
             FROM tax.tax_class c ORDER BY c.code"
        );
        Json(list(&tx, &of).await?).into_response()
    })
}

/// The rate of class `c` in force today: of two that cover the day, the one that began later.
const RATE: &str = "(SELECT r.rate_percent FROM tax.tax_rate r WHERE r.tax_class_id = c.id AND r.effective_from <= (now() AT TIME ZONE 'UTC')::date AND (r.effective_to IS NULL OR r.effective_to >= (now() AT TIME ZONE 'UTC')::date) ORDER BY r.effective_from DESC LIMIT 1)";

pub async fn categories(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    reading!(parts, parts.api.member(COST, &headers), |_who, tx| {
        let of = format!(
            "SELECT jsonb_build_object('id', id, 'orgId', org_id, 'parentId', parent_id, 'name', name, 'nameTa', name_ta, 'sort', sort, 'createdAt', to_char(created_at AT TIME ZONE 'UTC', {AT}), 'updatedAt', to_char(updated_at AT TIME ZONE 'UTC', {AT}), 'deletedAt', NULL)::text
             FROM catalogue.category WHERE deleted_at IS NULL ORDER BY sort, name"
        );
        Json(list(&tx, &of).await?).into_response()
    })
}

/// Items with their one variant (`ProductView` in the API): those that `which` picks, by name, and no more than `most`. Picked
/// first and told of afterwards, so that a shop's other items and barcodes are not gone through for each one shown.
/// `$1`: whether the caller sees what it cost.
pub fn items(which: &str, most: &str) -> String {
    format!(
        "WITH picked AS MATERIALIZED (
            SELECT p.id, v.id AS variant_id FROM catalogue.product p JOIN catalogue.variant v ON v.product_id = p.id
            WHERE p.deleted_at IS NULL AND v.deleted_at IS NULL AND {which} ORDER BY p.name, p.id LIMIT {most}
         ), code AS MATERIALIZED (
            SELECT b.variant_id, jsonb_agg(b.code ORDER BY b.is_primary DESC, b.created_at, b.code) AS codes FROM catalogue.barcode b WHERE b.variant_id IN (SELECT variant_id FROM picked) GROUP BY b.variant_id
         )
         SELECT jsonb_build_object('id', p.id, 'name', p.name, 'nameTa', p.name_ta, 'description', p.description, 'type', p.type, 'categoryId', p.category_id, 'categoryName', g.name, 'hsnCode', p.hsn_code, 'isLoose', p.is_loose, 'trackBatches', p.track_batches,
            'unit', jsonb_build_object('id', u.id, 'code', u.code, 'name', u.name, 'nameTa', u.name_ta, 'decimals', u.decimals),
            'taxClass', jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'nameTa', c.name_ta, 'ratePercent', {RATE}),
            'variant', jsonb_build_object('id', v.id, 'sku', v.sku, 'mrp', v.mrp, 'sellingPrice', v.selling_price, 'costPrice', CASE WHEN $1 THEN v.cost_price END, 'reorderLevel', v.reorder_level, 'scaleCode', v.scale_code),
            'barcodes', coalesce(code.codes, '[]'::jsonb),
            'updatedAt', to_char(p.updated_at AT TIME ZONE 'UTC', {AT}))::text
         FROM picked JOIN catalogue.product p ON p.id = picked.id JOIN catalogue.variant v ON v.id = picked.variant_id JOIN catalogue.unit u ON u.id = p.base_unit_id JOIN tax.tax_class c ON c.id = p.tax_class_id LEFT JOIN catalogue.category g ON g.id = p.category_id LEFT JOIN code ON code.variant_id = v.id
         ORDER BY p.name, p.id"
    )
}

/// What was typed, looked for in each place by itself: `$2` a whole barcode, `$3` a part of a name or the beginning of an SKU,
/// `$4` a scale code, `$5` what a label names.
const TYPED: &str = "p.id IN (
    SELECT n.id FROM catalogue.product n WHERE n.name ILIKE '%' || $3 || '%' OR n.name_ta ILIKE '%' || $3 || '%'
    UNION ALL SELECT k.product_id FROM catalogue.variant k WHERE k.sku ILIKE $3 || '%' OR k.scale_code = $4 OR upper(k.sku) = upper($5)
    UNION ALL SELECT k.product_id FROM catalogue.variant k WHERE k.id IN (SELECT b.variant_id FROM catalogue.barcode b WHERE b.code IN ($2, $5)))";

const ITEMS_MOST: f64 = 200.0;

/// How many rows were asked for: 50 when none were, and never more than `cap`.
pub fn most(asked: Option<&String>, cap: f64) -> i64 {
    asked.and_then(|l| l.trim().parse::<f64>().ok()).filter(|l| l.is_finite() && *l != 0.0).unwrap_or(50.0).clamp(1.0, cap) as i64
}

/// What was typed, without the blanks around it.
pub fn typed(q: Option<&String>) -> &str {
    q.map_or("", |q| q.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}'))
}

/// By a part of the name in either language, the beginning of the SKU or a whole barcode; nothing typed lists by name. One of
/// the shop's own codes that carry a weight, a price or a label's facts finds the item it was printed for.
pub async fn products(State(parts): State<Parts>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Response {
    let typed = typed(query.get("q")).to_owned();
    let words: String = typed.chars().filter(|c| !matches!(c, '%' | '_')).collect();
    let most = most(query.get("limit"), ITEMS_MOST);
    // Only codes that could be the shop's own are asked about: what they mean is the API's to say.
    let own = (words.len() == 13 && words.bytes().all(|b| b.is_ascii_digit())).then_some(&words).or_else(|| typed.starts_with("W1*").then_some(&typed));
    let named = match own {
        None => api::Named::default(),
        Some(code) => match parts.api.named(code, &headers).await {
            Ok(named) => named,
            Err(why) => return away(why),
        },
    };
    reading!(parts, parts.api.member(COST, &headers), |who, tx| {
        let rows = if words.is_empty() {
            tx.query(&items("true", "$2"), &[&who.also, &most]).await?
        } else {
            let like = words.replace('\\', "\\\\");
            tx.query(&items(TYPED, "$6"), &[&who.also, &words, &like, &named.scale_code, &named.item, &most]).await?
        };
        let found = rows.iter().map(|r| serde_json::from_str::<Value>(r.get(0))).collect::<Result<Vec<_>, _>>()?;
        Json(found).into_response()
    })
}

pub fn no_uuid(what: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "message": format!("{what} must be a UUID"), "error": "Bad Request", "statusCode": 400 }))).into_response()
}

pub async fn one(State(parts): State<Parts>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    reading!(parts, parts.api.member(COST, &headers), |who, tx| {
        if !is_uuid(&id) {
            return Ok(no_uuid("product id"));
        }
        match tx.query_opt(&items("p.id = $2::text::uuid", "1"), &[&who.also, &id]).await? {
            Some(r) => Json(serde_json::from_str::<Value>(r.get(0))?).into_response(),
            None => refused(StatusCode::NOT_FOUND, "PRODUCT_NOT_FOUND", "Product not found"),
        }
    })
}
