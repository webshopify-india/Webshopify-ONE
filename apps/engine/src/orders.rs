//! The shop's side of its website's orders (ADR-055): read, take, say when it is ready, and finish.

use crate::details::Details;
use crate::gallery::{gone, is_uuid, refused, who};
use crate::web::Parts;
use crate::{Failed, api, db};
use axum::Json;
use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};

const ORDERS: &str = "sites.order.manage";
const SITE: &str = "sites.site.manage";

fn away(why: Failed) -> Response {
    crate::gallery::away_as(why, "orders", "ORDERS_AWAY", "Orders cannot be read right now")
}

/// Who ordered is forgotten 30 days after it is over, and a complaint 180 days after its answer, in every shop (migrations
/// 0035 and 0036). Once an hour; what fails is tried again.
pub async fn forget(pool: deadpool_postgres::Pool) {
    loop {
        let asked = async { Ok::<i64, Failed>(pool.get().await?.query_one("SELECT sites.forget_shoppers() + sites.forget_complaints()", &[]).await?.get(0)) };
        match asked.await {
            Ok(0) => {}
            Ok(n) => crate::web::log(serde_json::json!({ "event": "shoppers-forgotten", "records": n })),
            Err(why) => crate::web::log(serde_json::json!({ "level": "error", "message": "shoppers could not be forgotten", "why": why.to_string() })),
        }
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
    }
}

/// From which state an order may come into this one.
fn before(status: &str) -> Option<&'static [&'static str]> {
    Some(match status {
        "accepted" => &["new"],
        "ready" => &["accepted"],
        "done" => &["accepted", "ready"],
        "declined" => &["new", "accepted", "ready"],
        _ => return None,
    })
}

/// `?closed=1`: those that are finished, the last hundred; otherwise those that are not, the oldest first.
pub async fn list(State(parts): State<Parts>, RawQuery(query): RawQuery, headers: HeaderMap) -> Response {
    let who = match who(&parts, Method::GET, ORDERS, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    let closed = query.as_deref() == Some("closed=1");
    read(&parts, &who, closed).await.unwrap_or_else(away)
}

async fn read(parts: &Parts, who: &api::Who, closed: bool) -> Result<Response, Failed> {
    let mut client = parts.pool.get().await?;
    let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
    let site = tx.query_opt("SELECT orders_open, published::text FROM sites.site", &[]).await?;
    let open = site.as_ref().is_some_and(|r| r.get(0));
    // What the published site does not say yet and has to before it takes orders (ADR-061); none where nothing is published.
    let owed = site.as_ref().and_then(|r| r.get::<_, Option<&str>>(1)).map(serde_json::from_str::<Details>).transpose()?.map(|d| d.owed());
    let orders = tx
        .query(
            "SELECT jsonb_build_object('id', o.id, 'number', o.number, 'status', o.status, 'name', o.name, 'phone', o.phone, 'note', o.note, 'total', o.total, 'createdAt', to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                'lines', (SELECT jsonb_agg(jsonb_build_object('name', l.name, 'nameTa', l.name_ta, 'unit', l.unit, 'unitTa', l.unit_ta, 'qty', l.qty, 'price', l.price, 'total', l.total) ORDER BY l.line_no) FROM sites.shop_order_line l WHERE l.order_id = o.id))::text
             FROM sites.shop_order o WHERE (o.closed_at IS NOT NULL) = $1 ORDER BY CASE WHEN $1 THEN -o.number ELSE o.number END LIMIT CASE WHEN $1 THEN 100 ELSE 500 END",
            &[&closed],
        )
        .await?
        .iter()
        .map(|r| serde_json::from_str::<serde_json::Value>(r.get(0)))
        .collect::<Result<Vec<_>, _>>()?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({ "open": open, "owed": owed, "orders": orders })).into_response())
}

pub async fn change(State(parts): State<Parts>, Path((id, status)): Path<(String, String)>, headers: HeaderMap) -> Response {
    let who = match who(&parts, Method::POST, ORDERS, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    let Some(from) = before(&status).filter(|_| is_uuid(&id)) else { return gone() };
    let work = async {
        let mut client = parts.pool.get().await?;
        let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
        let Some(now) = tx.query_opt("SELECT status FROM sites.shop_order WHERE id = $1::text::uuid FOR UPDATE", &[&id]).await? else { return Ok(refused(StatusCode::NOT_FOUND, "ORDER_NOT_FOUND", "Order not found")) };
        // Somebody else was faster, or the shopper cancelled: the screen shows how it stands.
        if !from.contains(&now.get::<_, &str>(0)) {
            return Ok(refused(StatusCode::CONFLICT, "ORDER_MOVED_ON", "This order is not in that state any more"));
        }
        tx.execute("UPDATE sites.shop_order SET status = $2, changed_at = now(), closed_at = CASE WHEN $2 IN ('done', 'declined') THEN now() END WHERE id = $1::text::uuid", &[&id, &status]).await?;
        tx.execute("INSERT INTO core.audit_log (org_id, actor_user_id, entity, entity_id, action) VALUES ($1::text::uuid, $2::text::uuid, 'site_order', $3, $4)", &[&who.org, &who.user, &id, &status]).await?;
        tx.commit().await?;
        read(&parts, &who, false).await
    };
    work.await.unwrap_or_else(away)
}

#[derive(serde::Deserialize)]
pub struct Open {
    open: bool,
}

/// Whether the website takes orders: for whoever looks after the website.
pub async fn open(State(parts): State<Parts>, headers: HeaderMap, body: Json<Open>) -> Response {
    let who = match who(&parts, Method::POST, SITE, &headers).await {
        Ok(who) => who,
        Err(no) => return no,
    };
    let work = async {
        let mut client = parts.pool.get().await?;
        let tx = db::begin_as(&mut client, &who.org, who.user.as_deref().unwrap_or("")).await?;
        // Opened only with all of it said, and published: a shopper has to be able to read it.
        let published: Option<String> = tx.query_opt("SELECT published::text FROM sites.site FOR UPDATE", &[]).await?.and_then(|r| r.get(0));
        let owed = match published.as_deref().map(serde_json::from_str::<Details>).transpose()? {
            Some(site) => !site.owed().is_empty(),
            None => true,
        };
        if body.open && owed {
            return Ok(refused(StatusCode::CONFLICT, "SITE_ABOUT_MISSING", "Write about the shop and publish it first"));
        }
        let Some(site) = tx.query_opt("UPDATE sites.site SET orders_open = $1 RETURNING id::text", &[&body.open]).await? else { return Ok(refused(StatusCode::CONFLICT, "SITE_NOT_READY", "Save the website first")) };
        let did = if body.open { "orders_opened" } else { "orders_closed" };
        tx.execute("INSERT INTO core.audit_log (org_id, actor_user_id, entity, entity_id, action) VALUES ($1::text::uuid, $2::text::uuid, 'site', $3, $4)", &[&who.org, &who.user, &site.get::<_, String>(0), &did]).await?;
        tx.commit().await?;
        read(&parts, &who, false).await
    };
    work.await.unwrap_or_else(away)
}
