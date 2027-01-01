//! The pictures of one item: added, taken away, put first (ADR-054). The first is the one on the shop's list.

use crate::pictures::{Made, Refused};
use crate::web::{Parts, log};
use crate::{Failed, api, db};
use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use base64::{Engine, prelude::BASE64_STANDARD};
use deadpool_postgres::Transaction;

const MANAGE: &str = "sites.site.manage";
/// Pictures of one item, and items with a picture in one shop; the contracts hold the same numbers for the screens.
const PICTURES_MOST: i64 = 5;
const ITEMS_MOST: i64 = 300;

/// In the shape of the API's errors, so that the screens say them in the reader's language.
pub fn refused(status: StatusCode, code: &str, message: &str) -> Response {
    (status, Json(serde_json::json!({ "statusCode": status.as_u16(), "message": message, "code": code }))).into_response()
}

fn away(why: Failed) -> Response {
    away_as(why, "pictures of an item", "PICTURES_AWAY", "Pictures cannot be changed right now")
}

pub fn away_as(why: Failed, of: &str, code: &str, message: &str) -> Response {
    log(serde_json::json!({ "level": "error", "message": of, "why": why.to_string() }));
    refused(StatusCode::SERVICE_UNAVAILABLE, code, message)
}

pub fn gone() -> Response {
    refused(StatusCode::NOT_FOUND, "PRODUCT_NOT_FOUND", "Product not found")
}

pub fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

pub async fn who(parts: &Parts, method: Method, permission: &str, headers: &HeaderMap) -> Result<api::Who, Response> {
    match parts.api.may(method, permission, headers).await {
        Ok(Ok(who)) => Ok(who),
        Ok(Err(no)) => Err((no.status, [(header::CONTENT_TYPE, "application/json; charset=utf-8")], no.body).into_response()),
        Err(why) => Err(away_as(why, "who somebody is", "AWAY", "This does not work right now")),
    }
}

/// What happens to the pictures of an item, in one transaction with its note in the history.
enum Change {
    Look,
    Add(Vec<Made>),
    Drop(String),
    First(String),
}

async fn carried(tx: &Transaction<'_>, product: &str) -> Result<Response, Failed> {
    let rows = tx.query("SELECT key, tiny FROM sites.picture WHERE product_id = $1::text::uuid ORDER BY position", &[&product]).await?;
    let pictures: Vec<_> = rows.iter().map(|r| serde_json::json!({ "key": r.get::<_, String>(0), "picture": format!("data:image/webp;base64,{}", BASE64_STANDARD.encode(r.get::<_, &[u8]>(1))) })).collect();
    Ok(Json(serde_json::json!({ "pictures": pictures })).into_response())
}

async fn run(parts: &Parts, who: &api::Who, product: &str, change: Change) -> Result<Response, Failed> {
    let mut client = parts.pool.get().await?;
    let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
    tx.execute("SELECT pg_advisory_xact_lock(hashtextextended('pictures:' || $1, 0))", &[&who.org]).await?;
    // Row-level security leaves only this shop's items to be found.
    if tx.query_opt("SELECT 1 FROM catalogue.product WHERE id = $1::text::uuid AND deleted_at IS NULL", &[&product]).await?.is_none() {
        return Ok(gone());
    }
    let count: i64 = tx.query_one("SELECT count(*) FROM sites.picture WHERE product_id = $1::text::uuid", &[&product]).await?.get(0);
    let did = match change {
        Change::Look => "",
        Change::Add(made) => {
            if count >= PICTURES_MOST {
                return Ok(refused(StatusCode::CONFLICT, "SITE_ITEM_PICTURES_FULL", "No more pictures for this item"));
            }
            let items: i64 = tx.query_one("SELECT count(*) FROM sites.picture WHERE product_id IS NOT NULL AND position = 0", &[]).await?.get(0);
            if count == 0 && items >= ITEMS_MOST {
                return Ok(refused(StatusCode::CONFLICT, "SITE_PICTURES_FULL", "No more items with a picture"));
            }
            let [tiny, small, large] = made.as_slice() else { return Err("three sizes were asked for".into()) };
            tx.execute(
                "INSERT INTO sites.picture (org_id, product_id, position, key, width, height, tiny, small, large, created_by)
                 VALUES ($1::text::uuid, $2::text::uuid, $3::bigint::smallint, replace(gen_random_uuid()::text, '-', ''), $4, $5, $6, $7, $8, $9::text::uuid)",
                &[&who.org, &product, &count, &large.width, &large.height, &tiny.file, &small.file, &large.file, &who.user],
            )
            .await?;
            "picture_added"
        }
        Change::Drop(key) => {
            let Some(row) = tx.query_opt("DELETE FROM sites.picture WHERE product_id = $1::text::uuid AND key = $2 RETURNING position", &[&product, &key]).await? else { return Ok(gone()) };
            tx.execute("UPDATE sites.picture SET position = position - 1 WHERE product_id = $1::text::uuid AND position > $2", &[&product, &row.get::<_, i16>(0)]).await?;
            "picture_removed"
        }
        Change::First(key) => {
            let Some(row) = tx.query_opt("SELECT position FROM sites.picture WHERE product_id = $1::text::uuid AND key = $2", &[&product, &key]).await? else { return Ok(gone()) };
            tx.execute("UPDATE sites.picture SET position = CASE WHEN key = $2 THEN 0 ELSE position + 1 END WHERE product_id = $1::text::uuid AND position <= $3", &[&product, &key, &row.get::<_, i16>(0)]).await?;
            "picture_first"
        }
    };
    if !did.is_empty() {
        tx.execute("INSERT INTO core.audit_log (org_id, actor_user_id, entity, entity_id, action) VALUES ($1::text::uuid, $2::text::uuid, 'site', $3, $4)", &[&who.org, &who.user, &product, &did]).await?;
    }
    let answer = carried(&tx, product).await?;
    tx.commit().await?;
    Ok(answer)
}

async fn changed(parts: &Parts, who: &api::Who, product: &str, change: Change) -> Response {
    run(parts, who, product, change).await.unwrap_or_else(away)
}

pub async fn look(State(parts): State<Parts>, Path(product): Path<String>, headers: HeaderMap) -> Response {
    match who(&parts, Method::GET, MANAGE, &headers).await {
        Ok(_) if !is_uuid(&product) => gone(),
        Ok(who) => changed(&parts, &who, &product, Change::Look).await,
        Err(no) => no,
    }
}

/// The body is the picture itself. Who sends it is asked before anything is made of it.
pub async fn add(State(parts): State<Parts>, Path(product): Path<String>, headers: HeaderMap, file: Bytes) -> Response {
    let who = match who(&parts, Method::POST, MANAGE, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    if !is_uuid(&product) {
        return gone();
    }
    match parts.pictures.make(&file, &["96x96", "320", "1280"]).await {
        Ok(made) => changed(&parts, &who, &product, Change::Add(made)).await,
        Err(Refused::Unknown) => refused(StatusCode::BAD_REQUEST, "PICTURE_UNKNOWN", "Not a picture that can be read: JPEG, PNG or WebP"),
        Err(Refused::TooLarge) => refused(StatusCode::BAD_REQUEST, "PICTURE_TOO_LARGE", "The picture is too large"),
        Err(Refused::Away(why)) => away(why),
    }
}

pub async fn drop_one(State(parts): State<Parts>, Path((product, key)): Path<(String, String)>, headers: HeaderMap) -> Response {
    match who(&parts, Method::POST, MANAGE, &headers).await {
        Ok(_) if !is_uuid(&product) => gone(),
        Ok(who) => changed(&parts, &who, &product, Change::Drop(key)).await,
        Err(no) => no,
    }
}

pub async fn first(State(parts): State<Parts>, Path((product, key)): Path<(String, String)>, headers: HeaderMap) -> Response {
    match who(&parts, Method::POST, MANAGE, &headers).await {
        Ok(_) if !is_uuid(&product) => gone(),
        Ok(who) => changed(&parts, &who, &product, Change::First(key)).await,
        Err(no) => no,
    }
}
