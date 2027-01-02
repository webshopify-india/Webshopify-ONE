//! A shop's items, written (ADR-059): groups, items one by one, and whole files of them. The shop's own barcodes, what a
//! number on the scale stands for and what is scanned stay with the API, by whose rules the counter reads codes too.

use crate::catalogue::{AT, COST, items, no_uuid};
use crate::gallery::{away_as, is_uuid, refused};
use crate::rows::{self, Fault, Known, Refs, Row, Sent, find, kind, length, money, trim};
use crate::web::Parts;
use crate::{Failed, api, db};
use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use deadpool_postgres::Transaction;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use tokio_postgres::error::SqlState;

const MANAGE: &str = "catalogue.product.manage";
/// Rows in one request; a longer file is sent in parts.
const ROWS_MOST: usize = 2000;

/// Something that was refused on the way ends the work, and with it all that was written.
enum Stop {
    Told(Response),
    Failed(Failed),
}

impl<E: Into<Failed>> From<E> for Stop {
    fn from(why: E) -> Self {
        Self::Failed(why.into())
    }
}

type Done<T> = Result<T, Stop>;

fn conflict(code: &str, message: &str) -> Response {
    refused(StatusCode::CONFLICT, code, message)
}

fn told(stop: Stop) -> Response {
    let why = match stop {
        Stop::Told(answer) => return answer,
        Stop::Failed(why) => why,
    };
    // Two at once, or a code somebody else has: the database keeps them apart, and it is said what it was about.
    let held = why.downcast_ref::<tokio_postgres::Error>().and_then(|e| e.as_db_error()).filter(|e| *e.code() == SqlState::UNIQUE_VIOLATION).and_then(|e| e.constraint());
    match held {
        Some("variant_org_sku_uq") => conflict("SKU_IN_USE", "Another item has this SKU"),
        Some("barcode_org_id_code_key") => conflict("BARCODE_IN_USE", "Another item has this barcode"),
        Some("category_org_id_name_key") => conflict("ALREADY_EXISTS", "Category exists"),
        _ => away_as(why, "writing items", "AWAY", "This does not work right now"),
    }
}

fn wrong(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": message, "error": "Bad Request" }))).into_response()
}

fn invalid(faults: &[Fault]) -> Response {
    let errors: Vec<Value> = faults
        .iter()
        .map(|f| match f.code {
            Some(code) => json!({ "field": f.field, "message": f.message, "code": code }),
            None => json!({ "field": f.field, "message": f.message }),
        })
        .collect();
    (StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": "Validation failed", "errors": errors }))).into_response()
}

/// Who writes, and whether they see what an item cost.
async fn writer(parts: &Parts, headers: &HeaderMap) -> Result<api::Who, Response> {
    match parts.api.may_also(Method::POST, MANAGE, COST, headers).await {
        Ok(Ok(who)) => Ok(who),
        Ok(Err(no)) => Err((no.status, [(header::CONTENT_TYPE, "application/json; charset=utf-8")], no.body).into_response()),
        Err(why) => Err(told(Stop::Failed(why))),
    }
}

/// What was sent as JSON; nothing at all is an empty object.
fn read<T: serde::de::DeserializeOwned + Default>(headers: &HeaderMap, body: &Bytes) -> Result<T, Response> {
    if body.is_empty() {
        return Ok(T::default());
    }
    if !headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| v.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json")) {
        return Err(refused(StatusCode::UNSUPPORTED_MEDIA_TYPE, "NOT_JSON", "Send this as application/json"));
    }
    serde_json::from_slice(body).map_err(|_| wrong("This is not what is expected here"))
}

/// A note in the history of the shop, in the same transaction as what it tells of.
pub async fn note(tx: &Transaction<'_>, who: &api::Who, entity: &str, id: &str, action: &str, before: Option<Value>, after: Value) -> Result<(), Failed> {
    tx.execute(
        "INSERT INTO core.audit_log (org_id, actor_user_id, entity, entity_id, action, before, after) VALUES ($1::text::uuid, $2::text::uuid, $3, $4, $5, $6::text::jsonb, $7::text::jsonb)",
        &[&who.org, &who.user, &entity, &id, &action, &before.map(|b| b.to_string()), &after.to_string()],
    )
    .await?;
    Ok(())
}

/// Leaves out what is not said, as it was never there.
fn said(mut all: Value) -> Value {
    if let Some(all) = all.as_object_mut() {
        all.retain(|_, v| !v.is_null());
    }
    all
}

fn rupees(paise: i64) -> f64 {
    paise as f64 / 100.0
}

fn milli(all: i64) -> String {
    format!("{}.{:03}", all / 1000, all % 1000)
}

async fn refs(tx: &Transaction<'_>) -> Result<Refs, Failed> {
    let known = |rows: Vec<tokio_postgres::Row>| rows.iter().map(|r| Known { code: r.get::<_, &str>(0).to_uppercase(), id: r.get(1), decimals: r.get(2) }).collect();
    Ok(Refs {
        units: known(tx.query("SELECT code, id::text, decimals FROM catalogue.unit ORDER BY org_id NULLS FIRST, created_at, id", &[]).await?),
        classes: known(tx.query("SELECT code, id::text, 0 FROM tax.tax_class ORDER BY org_id NULLS FIRST, id", &[]).await?),
    })
}

/// The item as the one who asks may see it. Its cost is always read, to compare it; `shown` takes it out.
async fn item(tx: &Transaction<'_>, id: &str) -> Done<Value> {
    match tx.query_opt(&items("p.id = $2::text::uuid", "1"), &[&true, &id]).await? {
        Some(r) => Ok(serde_json::from_str(r.get(0))?),
        None => Err(Stop::Told(refused(StatusCode::NOT_FOUND, "PRODUCT_NOT_FOUND", "Product not found"))),
    }
}

fn shown(mut item: Value, who: &api::Who) -> Json<Value> {
    if !who.also {
        item["variant"]["costPrice"] = Value::Null;
    }
    Json(item)
}

async fn free(tx: &Transaction<'_>, code: Option<&str>) -> Done<()> {
    let Some(code) = code else { return Ok(()) };
    match tx.query_opt("SELECT v.sku FROM catalogue.barcode b JOIN catalogue.variant v ON v.id = b.variant_id WHERE b.code = $1", &[&code]).await? {
        None => Ok(()),
        Some(r) => {
            let sku: &str = r.get(0);
            Err(Stop::Told((StatusCode::CONFLICT, Json(json!({ "statusCode": 409, "message": format!("Barcode already on item {sku}"), "code": "BARCODE_IN_USE", "sku": sku }))).into_response()))
        }
    }
}

/// The group of this name, made if there is none.
async fn group(tx: &Transaction<'_>, who: &api::Who, name: Option<&str>) -> Result<Option<String>, Failed> {
    let Some(name) = name else { return Ok(None) };
    if let Some(r) = tx.query_opt("SELECT id::text FROM catalogue.category WHERE name = $1", &[&name]).await? {
        return Ok(Some(r.get(0)));
    }
    Ok(Some(tx.query_one("INSERT INTO catalogue.category (org_id, name) VALUES ($1::text::uuid, $2) RETURNING id::text", &[&who.org, &name]).await?.get(0)))
}

/// Readable SKUs of our own (I and seven characters that are not taken for one another) that no item has.
async fn skus(tx: &Transaction<'_>, count: usize) -> Done<Vec<String>> {
    if count == 0 {
        return Ok(vec![]);
    }
    let made = tx
        .query(
            "SELECT m.sku FROM (SELECT DISTINCT 'I' || (SELECT string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') FROM generate_series(1, 7) g WHERE g + n > 0) AS sku FROM generate_series(1, $1::int8) n) m
             WHERE NOT EXISTS (SELECT 1 FROM catalogue.variant v WHERE v.sku = m.sku AND v.deleted_at IS NULL) LIMIT $2",
            &[&(count as i64 + 50), &(count as i64)],
        )
        .await?;
    if made.len() < count { Err(Stop::Told(conflict("SKU_NOT_MADE", "Could not allocate a SKU; retry"))) } else { Ok(made.iter().map(|r| r.get(0)).collect()) }
}

pub async fn add_group(State(parts): State<Parts>, headers: HeaderMap, body: Bytes) -> Response {
    let who = match writer(&parts, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    let sent: Sent = match read(&headers, &body) {
        Ok(sent) => sent,
        Err(no) => return no,
    };
    let typed = |name: &str| sent.get(name).and_then(Value::as_str).map(trim).filter(|s| !s.is_empty());
    let (Some(name), name_ta) = (typed("name").filter(|n| length(n) <= 80), typed("nameTa")) else {
        return invalid(&[Fault { row: 1, field: "name", message: "Required, up to 80 characters".into(), code: None }]);
    };
    let work = async {
        let mut client = parts.pool.get().await?;
        let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
        let of = format!(
            "INSERT INTO catalogue.category (org_id, name, name_ta) VALUES ($1::text::uuid, $2, $3) RETURNING id::text, jsonb_build_object('id', id, 'orgId', org_id, 'parentId', parent_id, 'name', name, 'nameTa', name_ta, 'sort', sort,
                'createdAt', to_char(created_at AT TIME ZONE 'UTC', {AT}), 'updatedAt', to_char(updated_at AT TIME ZONE 'UTC', {AT}), 'deletedAt', deleted_at)::text"
        );
        let made = tx.query_one(&of, &[&who.org, &name, &name_ta]).await?;
        note(&tx, &who, "category", made.get(0), "create", None, said(json!({ "name": name, "nameTa": name_ta }))).await?;
        tx.commit().await?;
        Done::Ok((StatusCode::CREATED, Json(serde_json::from_str::<Value>(made.get(1))?)).into_response())
    };
    work.await.unwrap_or_else(told)
}

/// The one row that was sent, or what is wrong with it.
fn single(words: rows::Words, refs: &Refs) -> Done<Row> {
    let (mut rows, faults) = rows::read(&[words], refs);
    rows.pop().ok_or_else(|| Stop::Told(invalid(&faults)))
}

/// An item with its one variant and, if it has one, its barcode. What is sent is named as the columns of a file.
pub async fn add(State(parts): State<Parts>, headers: HeaderMap, body: Bytes) -> Response {
    let who = match writer(&parts, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    let sent: Sent = match read(&headers, &body) {
        Ok(sent) => sent,
        Err(no) => return no,
    };
    let work = async {
        let mut client = parts.pool.get().await?;
        let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
        let refs = refs(&tx).await?;
        let row = single(sent.words(), &refs)?;
        free(&tx, row.barcode.as_deref()).await?;
        let group = group(&tx, &who, row.category.as_deref()).await?;
        let id: String = tx
            .query_one(
                "INSERT INTO catalogue.product (org_id, category_id, name, name_ta, tax_class_id, hsn_code, base_unit_id, is_loose, track_batches) VALUES ($1::text::uuid, $2::text::uuid, $3, $4, $5::text::uuid, $6, $7::text::uuid, $8, $9) RETURNING id::text",
                &[&who.org, &group, &row.name, &row.name_ta, &find(&refs.classes, &row.class).map(|c| &c.id), &row.hsn, &find(&refs.units, &row.unit).map(|u| &u.id), &row.loose, &row.batches.unwrap_or(false)],
            )
            .await?
            .get(0);
        let sku = match &row.sku {
            Some(sku) => sku.clone(),
            None => skus(&tx, 1).await?.remove(0),
        };
        let variant: String = tx
            .query_one(
                "INSERT INTO catalogue.variant (org_id, product_id, sku, mrp, selling_price, cost_price, reorder_level) VALUES ($1::text::uuid, $2::text::uuid, $3, $4::text::numeric, $5::text::numeric, $6::text::numeric, $7::text::numeric) RETURNING id::text",
                &[&who.org, &id, &sku, &row.mrp.map(money), &money(row.price), &row.cost.map(money), &row.reorder.map(milli)],
            )
            .await?
            .get(0);
        if let Some(code) = &row.barcode {
            label(&tx, &who, &variant, code).await?;
        }
        let after = json!({ "name": row.name, "nameTa": row.name_ta, "sku": sku, "sellingPrice": rupees(row.price), "mrp": row.mrp.map(rupees), "taxClass": row.class, "unit": row.unit, "barcode": row.barcode });
        note(&tx, &who, "product", &id, "create", None, said(after)).await?;
        let made = item(&tx, &id).await?;
        tx.commit().await?;
        Done::Ok((StatusCode::CREATED, shown(made, &who)).into_response())
    };
    work.await.unwrap_or_else(told)
}

async fn label(tx: &Transaction<'_>, who: &api::Who, variant: &str, code: &str) -> Result<(), Failed> {
    tx.execute("INSERT INTO catalogue.barcode (org_id, variant_id, code, kind, is_primary) VALUES ($1::text::uuid, $2::text::uuid, $3, $4::text::catalogue.barcode_kind, true)", &[&who.org, &variant, &code, &kind(code)]).await?;
    Ok(())
}

/// What the history tells of an item that was changed: its name there, and where it stands in the item.
const TOLD: [(&str, &str); 14] = [
    ("name", "/name"),
    ("nameTa", "/nameTa"),
    ("categoryName", "/categoryName"),
    ("hsnCode", "/hsnCode"),
    ("taxClass", "/taxClass/code"),
    ("unit", "/unit/code"),
    ("isLoose", "/isLoose"),
    ("trackBatches", "/trackBatches"),
    ("sku", "/variant/sku"),
    ("barcodes", "/barcodes"),
    ("sellingPrice", "/variant/sellingPrice"),
    ("mrp", "/variant/mrp"),
    ("costPrice", "/variant/costPrice"),
    ("reorderLevel", "/variant/reorderLevel"),
];

/// Changes what is said of an item and leaves the rest. A new barcode becomes the one on the label.
pub async fn change(State(parts): State<Parts>, Path(id): Path<String>, headers: HeaderMap, body: Bytes) -> Response {
    let who = match writer(&parts, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    if !is_uuid(&id) {
        return no_uuid("product id");
    }
    let sent: Sent = match read(&headers, &body) {
        Ok(sent) => sent,
        Err(no) => return no,
    };
    let work = async {
        let mut client = parts.pool.get().await?;
        let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
        // Held from before it is read: of two who change it at once, the second sees what the first has done.
        tx.execute("SELECT 1 FROM catalogue.product WHERE id = $1::text::uuid FOR UPDATE", &[&id]).await?;
        let now = item(&tx, &id).await?;
        let refs = refs(&tx).await?;
        let held = |at: &str| now.pointer(at).map(rows::said).unwrap_or_default();
        let mut words: rows::Words = [
            ("sku", "/variant/sku"),
            ("name", "/name"),
            ("name_ta", "/nameTa"),
            ("category", "/categoryName"),
            ("unit", "/unit/code"),
            ("hsn", "/hsnCode"),
            ("tax_class", "/taxClass/code"),
            ("mrp", "/variant/mrp"),
            ("selling_price", "/variant/sellingPrice"),
            ("cost_price", "/variant/costPrice"),
            ("barcode", ""),
            ("is_loose", "/isLoose"),
            ("reorder_level", "/variant/reorderLevel"),
            ("track_batches", "/trackBatches"),
        ]
        .map(|(name, at)| (name.to_owned(), if at.is_empty() { String::new() } else { held(at) }))
        .into();
        for (name, value) in sent.words() {
            match words.iter_mut().find(|(n, _)| *n == name) {
                Some(known) => known.1 = value,
                None => words.push((name, value)),
            }
        }
        let row = single(words, &refs)?;
        let code = row.barcode.as_deref().filter(|code| !now["barcodes"].as_array().is_some_and(|all| all.iter().any(|c| c == code)));
        free(&tx, code).await?;
        let group = group(&tx, &who, row.category.as_deref()).await?;
        tx.execute(
            "UPDATE catalogue.product SET category_id = $2::text::uuid, name = $3, name_ta = $4, tax_class_id = $5::text::uuid, hsn_code = $6, base_unit_id = $7::text::uuid, is_loose = $8, track_batches = coalesce($9, track_batches), updated_at = now() WHERE id = $1::text::uuid",
            &[&id, &group, &row.name, &row.name_ta, &find(&refs.classes, &row.class).map(|c| &c.id), &row.hsn, &find(&refs.units, &row.unit).map(|u| &u.id), &row.loose, &row.batches],
        )
        .await?;
        let variant = now["variant"]["id"].as_str().unwrap_or_default();
        tx.execute(
            "UPDATE catalogue.variant SET sku = coalesce($2, sku), mrp = $3::text::numeric, selling_price = $4::text::numeric, cost_price = $5::text::numeric, reorder_level = $6::text::numeric, updated_at = now() WHERE id = $1::text::uuid",
            &[&variant, &row.sku, &row.mrp.map(money), &money(row.price), &row.cost.map(money), &row.reorder.map(milli)],
        )
        .await?;
        if let Some(code) = code {
            tx.execute("UPDATE catalogue.barcode SET is_primary = false WHERE variant_id = $1::text::uuid", &[&variant]).await?;
            label(&tx, &who, variant, code).await?;
        }
        let after = item(&tx, &id).await?;
        let (mut was, mut is) = (json!({}), json!({}));
        for (name, at) in TOLD {
            let (a, b) = (now.pointer(at).unwrap_or(&Value::Null), after.pointer(at).unwrap_or(&Value::Null));
            if a != b {
                let told = |v: &Value| if v.is_array() { rows::said(v).into() } else { v.clone() };
                was[name] = told(a);
                is[name] = told(b);
            }
        }
        if is.as_object().is_some_and(|is| !is.is_empty()) {
            note(&tx, &who, "product", &id, "update", Some(was), is.clone()).await?;
        }
        if ["sellingPrice", "mrp", "costPrice"].iter().any(|price| is.get(price).is_some()) {
            let prices = |of: &Value| json!({ "sellingPrice": of["variant"]["sellingPrice"], "mrp": of["variant"]["mrp"], "costPrice": of["variant"]["costPrice"] });
            note(&tx, &who, "variant", variant, "price", Some(prices(&now)), prices(&after)).await?;
        }
        tx.commit().await?;
        Done::Ok(shown(after, &who).into_response())
    };
    work.await.unwrap_or_else(told)
}

#[derive(serde::Deserialize, Default)]
pub struct File {
    #[serde(default)]
    mode: Value,
    #[serde(default)]
    rows: Rows,
}

/// The rows, or none where something else was sent in their place.
#[derive(Default)]
struct Rows(Option<Vec<Sent>>);

impl<'de> serde::Deserialize<'de> for Rows {
    fn deserialize<D: serde::Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        #[derive(serde::Deserialize)]
        #[serde(untagged)]
        enum Either {
            Rows(Vec<Sent>),
            Other(serde::de::IgnoredAny),
        }
        Ok(Self(match Either::deserialize(from)? {
            Either::Rows(rows) => Some(rows),
            Either::Other(_) => None,
        }))
    }
}

/// An item while a file is gone through: as the database has it, then as the rows leave it.
#[derive(Default)]
struct Item {
    product: String,
    variant: String,
    fresh: bool,
    sku: String,
    name: String,
    name_ta: Option<String>,
    group: Option<String>,
    hsn: Option<String>,
    class: String,
    unit: String,
    loose: bool,
    batches: bool,
    mrp: Option<i64>,
    price: i64,
    cost: Option<i64>,
    reorder: Option<i64>,
    barcodes: HashSet<String>,
}

/// A file of items: `validate` tells what is wrong with it, `commit` writes all of it, or nothing when any row is wrong. A row
/// is for the item that has its SKU, or else its barcode; without either it makes a new one.
pub async fn import(State(parts): State<Parts>, headers: HeaderMap, body: Bytes) -> Response {
    let who = match writer(&parts, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    let file: File = match read(&headers, &body) {
        Ok(file) => file,
        Err(no) => return no,
    };
    let commit = match file.mode.as_str() {
        Some("commit") => true,
        Some("validate") => false,
        _ => return wrong("mode must be validate or commit"),
    };
    let sent: Vec<rows::Words> = match file.rows.0 {
        None => return wrong("rows must be a list of objects"),
        Some(rows) if rows.is_empty() => return wrong("rows is empty"),
        Some(rows) if rows.len() > ROWS_MOST => return wrong(&format!("At most {ROWS_MOST} rows per request; send the file in batches")),
        Some(rows) => rows.into_iter().map(Sent::words).collect(),
    };
    let work = async {
        let mut client = parts.pool.get().await?;
        let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
        let refs = refs(&tx).await?;
        let (rows, mut faults) = rows::read(&sent, &refs);
        let (mut items, by_sku, by_code) = known(&tx, &rows).await?;
        for row in &rows {
            let (of_sku, of_code) = (row.sku.as_ref().and_then(|s| by_sku.get(&s.to_uppercase())), row.barcode.as_ref().and_then(|c| by_code.get(c)));
            // A barcode that is on another item already is a fault of the row, not of the whole file when it is written.
            if let (Some(sku), Some(&on)) = (&row.sku, of_code)
                && items[on].sku.to_uppercase() != sku.to_uppercase()
            {
                faults.push(Fault { row: row.row, field: "barcode", message: format!("Already on item {}", items[on].sku), code: None });
            }
            // A row without an MRP leaves the item's as it is, so its price is held against that one.
            if let (None, Some(&on)) = (row.mrp, of_sku.or(of_code))
                && let Some(mrp) = items[on].mrp.filter(|mrp| row.price > *mrp)
            {
                faults.push(Fault::above_mrp(row.row, mrp));
            }
        }
        faults.sort_by_key(|f| f.row);
        let wrong: HashSet<usize> = faults.iter().map(|f| f.row).collect();
        let valid = rows.iter().filter(|r| !wrong.contains(&r.row)).count();
        let (mut created, mut updated) = (0, 0);
        if commit && faults.is_empty() {
            (created, updated) = write(&tx, &who, &rows, &refs, (&mut items, by_sku, by_code)).await?;
            note(&tx, &who, "catalogue", &who.org, "import", None, json!({ "total": sent.len(), "created": created, "updated": updated })).await?;
            tx.commit().await?;
        }
        Done::Ok(Json(json!({ "mode": if commit { "commit" } else { "validate" }, "total": sent.len(), "valid": valid, "errors": faults, "created": created, "updated": updated })).into_response())
    };
    work.await.unwrap_or_else(told)
}

type Found = HashMap<String, usize>;

/// The items the rows are for, by SKU and by barcode.
async fn known(tx: &Transaction<'_>, rows: &[Row]) -> Result<(Vec<Item>, Found, Found), Failed> {
    let skus: Vec<String> = rows.iter().filter_map(|r| r.sku.as_ref().map(|s| s.to_uppercase())).collect();
    let codes: Vec<&str> = rows.iter().filter_map(|r| r.barcode.as_deref()).collect();
    let found = tx
        .query(
            "SELECT p.id::text, v.id::text, v.sku, p.name, p.name_ta, p.category_id::text, p.hsn_code, p.tax_class_id::text, p.base_unit_id::text, p.is_loose, p.track_batches, (v.mrp * 100)::int8, (v.selling_price * 100)::int8, (v.cost_price * 100)::int8, (v.reorder_level * 1000)::int8,
                ARRAY(SELECT b.code FROM catalogue.barcode b WHERE b.variant_id = v.id)
             FROM catalogue.variant v JOIN catalogue.product p ON p.id = v.product_id
             WHERE v.deleted_at IS NULL AND (upper(v.sku) = ANY($1) OR v.id IN (SELECT b.variant_id FROM catalogue.barcode b WHERE b.code = ANY($2))) ORDER BY v.id",
            &[&skus, &codes],
        )
        .await?;
    let (mut items, mut by_sku, mut by_code) = (vec![], Found::new(), Found::new());
    for (i, r) in found.iter().enumerate() {
        let barcodes: Vec<String> = r.get(15);
        by_sku.entry(r.get::<_, &str>(2).to_uppercase()).or_insert(i);
        by_code.extend(barcodes.iter().map(|c| (c.clone(), i)));
        items.push(Item {
            product: r.get(0),
            variant: r.get(1),
            fresh: false,
            sku: r.get(2),
            name: r.get(3),
            name_ta: r.get(4),
            group: r.get(5),
            hsn: r.get(6),
            class: r.get(7),
            unit: r.get(8),
            loose: r.get(9),
            batches: r.get(10),
            mrp: r.get(11),
            price: r.get(12),
            cost: r.get(13),
            reorder: r.get(14),
            barcodes: barcodes.into_iter().collect(),
        });
    }
    Ok((items, by_sku, by_code))
}

/// Writes the rows. They are gone through one after another in memory, as a later row may change what an earlier one made; the
/// database is asked once before and told once after, so that a file of 2,000 rows is no 20,000 questions.
async fn write(tx: &Transaction<'_>, who: &api::Who, rows: &[Row], refs: &Refs, (items, mut by_sku, mut by_code): (&mut Vec<Item>, Found, Found)) -> Done<(usize, usize)> {
    let mut named: Vec<&str> = rows.iter().filter_map(|r| r.category.as_deref()).collect();
    named.sort_unstable();
    named.dedup();
    tx.execute("INSERT INTO catalogue.category (org_id, name) SELECT $1::text::uuid, n FROM unnest($2::text[]) n ON CONFLICT (org_id, name) DO NOTHING", &[&who.org, &named]).await?;
    let groups: HashMap<String, String> = tx.query("SELECT name, id::text FROM catalogue.category WHERE name = ANY($1)", &[&named]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    let mut ids = tx.query("SELECT uuidv7()::text FROM generate_series(1, $1::int8)", &[&(rows.len() as i64 * 2)]).await?.into_iter().map(|r| r.get::<_, String>(0));
    let mut free = skus(tx, rows.iter().filter(|r| r.sku.is_none()).count()).await?;

    let (mut touched, mut prices) = (HashSet::new(), vec![]);
    // New barcodes in the order they came: the last one of an item is the one on its label.
    let mut codes: Vec<(usize, &str)> = vec![];
    let (mut created, mut updated) = (0, 0);
    for row in rows {
        let found = row.sku.as_ref().and_then(|s| by_sku.get(&s.to_uppercase())).or_else(|| row.barcode.as_ref().and_then(|c| by_code.get(c))).copied();
        let at = match found {
            Some(at) => {
                let item = &items[at];
                let mrp = row.mrp.or(item.mrp);
                // Looked at once more on the item as it now is: an earlier row of the same file may have lowered its MRP.
                if let Some(mrp) = mrp.filter(|mrp| row.price > *mrp) {
                    return Err(Stop::Told((StatusCode::BAD_REQUEST, Json(json!({ "statusCode": 400, "message": "Validation failed", "errors": [Fault::above_mrp(row.row, mrp)] }))).into_response()));
                }
                updated += 1;
                if item.price != row.price || item.mrp != mrp {
                    let told = |price: i64, mrp: Option<i64>| json!({ "sellingPrice": rupees(price), "mrp": mrp.map(rupees) });
                    prices.push(json!({ "id": item.variant, "before": told(item.price, item.mrp), "after": told(row.price, mrp) }));
                }
                at
            }
            None => {
                created += 1;
                let (Some(product), Some(variant)) = (ids.next(), ids.next()) else { return Err(Stop::Failed("too few ids".into())) };
                let sku = match &row.sku {
                    Some(sku) => sku.clone(),
                    None => free.pop().ok_or("too few SKUs")?,
                };
                items.push(Item { product, variant, sku, fresh: true, ..Item::default() });
                items.len() - 1
            }
        };
        // What a row does not say stays as it is.
        let item = &mut items[at];
        item.name = row.name.clone();
        item.name_ta = row.name_ta.clone().or(item.name_ta.take());
        item.group = row.category.as_ref().and_then(|c| groups.get(c).cloned()).or(item.group.take());
        item.hsn = row.hsn.clone().or(item.hsn.take());
        item.class = find(&refs.classes, &row.class).ok_or("a tax class went away")?.id.clone();
        item.unit = find(&refs.units, &row.unit).ok_or("a unit went away")?.id.clone();
        item.loose = row.loose;
        item.batches = row.batches.unwrap_or(item.batches);
        item.mrp = row.mrp.or(item.mrp);
        item.price = row.price;
        item.cost = row.cost.or(item.cost);
        item.reorder = row.reorder.or(item.reorder);
        if let Some(code) = &row.barcode
            && item.barcodes.insert(code.clone())
        {
            codes.push((at, code));
            by_code.insert(code.clone(), at);
        }
        by_sku.insert(item.sku.to_uppercase(), at);
        touched.insert(at);
    }

    let sheet = |fresh: bool| {
        let of = touched.iter().map(|&i| &items[i]).filter(|i| i.fresh == fresh).map(|i| {
            json!({ "product": i.product, "variant": i.variant, "sku": i.sku, "name": i.name, "name_ta": i.name_ta, "grp": i.group, "hsn": i.hsn, "class": i.class, "unit": i.unit, "loose": i.loose, "batches": i.batches, "mrp": i.mrp.map(money), "price": money(i.price), "cost": i.cost.map(money), "reorder": i.reorder.map(milli) })
        });
        Value::Array(of.collect()).to_string()
    };
    const SHEET: &str = "jsonb_to_recordset($1::text::jsonb) AS x(product uuid, variant uuid, sku text, name text, name_ta text, grp uuid, hsn text, class uuid, unit uuid, loose boolean, batches boolean, mrp numeric, price numeric, cost numeric, reorder numeric)";
    if created > 0 {
        let fresh = sheet(true);
        tx.execute(&format!("INSERT INTO catalogue.product (id, org_id, category_id, name, name_ta, tax_class_id, hsn_code, base_unit_id, is_loose, track_batches) SELECT x.product, $2::text::uuid, x.grp, x.name, x.name_ta, x.class, x.hsn, x.unit, x.loose, x.batches FROM {SHEET}"), &[&fresh, &who.org]).await?;
        tx.execute(&format!("INSERT INTO catalogue.variant (id, org_id, product_id, sku, mrp, selling_price, cost_price, reorder_level) SELECT x.variant, $2::text::uuid, x.product, x.sku, x.mrp, x.price, x.cost, x.reorder FROM {SHEET}"), &[&fresh, &who.org]).await?;
    }
    if updated > 0 {
        let old = sheet(false);
        tx.execute(&format!("UPDATE catalogue.product p SET name = x.name, name_ta = x.name_ta, category_id = x.grp, hsn_code = x.hsn, tax_class_id = x.class, base_unit_id = x.unit, is_loose = x.loose, track_batches = x.batches, updated_at = now() FROM {SHEET} WHERE p.id = x.product"), &[&old]).await?;
        tx.execute(&format!("UPDATE catalogue.variant v SET mrp = x.mrp, selling_price = x.price, cost_price = x.cost, reorder_level = x.reorder, updated_at = now() FROM {SHEET} WHERE v.id = x.variant"), &[&old]).await?;
    }
    if !codes.is_empty() {
        let last: HashMap<usize, &str> = codes.iter().copied().collect();
        let of: Vec<Value> = codes.iter().map(|(at, code)| json!({ "variant": items[*at].variant, "code": code, "kind": kind(code), "first": last[at] == *code })).collect();
        let of = Value::Array(of).to_string();
        tx.execute("UPDATE catalogue.barcode SET is_primary = false WHERE is_primary AND variant_id IN (SELECT x.variant FROM jsonb_to_recordset($1::text::jsonb) AS x(variant uuid))", &[&of]).await?;
        tx.execute("INSERT INTO catalogue.barcode (org_id, variant_id, code, kind, is_primary) SELECT $2::text::uuid, x.variant, x.code, x.kind::catalogue.barcode_kind, x.first FROM jsonb_to_recordset($1::text::jsonb) AS x(variant uuid, code text, kind text, first boolean)", &[&of, &who.org]).await?;
    }
    if !prices.is_empty() {
        tx.execute(
            "INSERT INTO core.audit_log (org_id, actor_user_id, entity, entity_id, action, reason, before, after) SELECT $2::text::uuid, $3::text::uuid, 'variant', x.id, 'price', 'import', x.before, x.after FROM jsonb_to_recordset($1::text::jsonb) AS x(id text, before jsonb, after jsonb)",
            &[&Value::Array(prices).to_string(), &who.org, &who.user],
        )
        .await?;
    }
    Ok((created, updated))
}
