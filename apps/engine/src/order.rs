//! A visitor orders, looks how it stands, and cancels (ADR-055).

use crate::order_page::{self, Person, Priced, Standing, problem};
use crate::page::{self, Lang};
use crate::web::{Parts, away, html};
use crate::{Failed, db, text};
use axum::extract::{Form, Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

/// Waiting for one shop, and from one number: beyond it somebody plays, or the shop does not look.
const WAITING_MOST: i64 = 100;
const OF_ONE_NUMBER: i64 = 3;

fn hash(token: &str) -> String {
    Sha256::digest(token).iter().map(|b| format!("{b:02x}")).collect()
}

fn is_token(t: &str) -> bool {
    t.len() == 32 && t.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn missing() -> Response {
    html(StatusCode::NOT_FOUND, page::missing())
}

fn host(headers: &HeaderMap) -> HeaderValue {
    headers.get(header::HOST).cloned().unwrap_or(HeaderValue::from_static(""))
}

/// The form with everything that can be ordered.
pub async fn choose(State(parts): State<Parts>, Path(lang): Path<String>, headers: HeaderMap) -> Response {
    again(&parts, &lang, &headers, &HashMap::new(), "").await
}

async fn again(parts: &Parts, code: &str, headers: &HeaderMap, wanted: &HashMap<String, String>, wrong: &str) -> Response {
    let Some(lang) = Lang::of(code) else { return missing() };
    match parts.api.goods(&host(headers), code).await {
        Ok(Some(goods)) => html(if wrong.is_empty() { StatusCode::OK } else { StatusCode::BAD_REQUEST }, order_page::choose(&goods, lang, wanted, problem(lang, wrong))),
        Ok(None) => missing(),
        Err(why) => away(why),
    }
}

/// Every step is a form that carries all of it: nothing of an order is kept before it is sent.
pub async fn take(State(parts): State<Parts>, Path(code): Path<String>, headers: HeaderMap, Form(sent): Form<Vec<(String, String)>>) -> Response {
    let Some(lang) = Lang::of(&code) else { return missing() };
    let field = |name: &str| sent.iter().find(|(k, _)| k == name).map_or("", |(_, v)| v.as_str());
    let wanted: HashMap<String, String> = sent.iter().filter_map(|(k, v)| Some((k.strip_prefix("q.")?.to_owned(), v.trim().to_owned()))).filter(|(_, v)| !v.is_empty()).collect();
    let step = field("step");
    if step == "change" {
        return again(&parts, &code, &headers, &wanted, "").await;
    }
    let lines: Vec<(String, String)> = wanted.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    let priced = match parts.api.price(&host(&headers), &code, &lines).await {
        Ok(Some(p)) => p,
        Ok(None) => return missing(),
        Err(why) => return away(why),
    };
    if let Some(wrong) = &priced.problem {
        return again(&parts, &code, &headers, &wanted, wrong).await;
    }
    if step != "send" {
        let once = match fresh(&parts).await {
            Ok(once) => once,
            Err(why) => return away(why),
        };
        return html(StatusCode::OK, order_page::look(&priced, lang, &once, &Person::default(), ""));
    }
    let once = field("once");
    if !is_token(once) {
        return again(&parts, &code, &headers, &wanted, "").await;
    }
    let person = Person { name: field("name"), phone: field("phone"), note: field("note") };
    let wrong = |code: &str| html(StatusCode::BAD_REQUEST, order_page::look(&priced, lang, once, &person, problem(lang, code)));
    let Some(name) = text::words(person.name, 80, false).filter(|n| !n.is_empty()) else { return wrong("NAME") };
    let Some(phone) = text::mobile(person.phone) else { return wrong("PHONE") };
    let Some(note) = text::words(person.note, 300, false) else { return wrong("NOTE") };
    let there = || (StatusCode::SEE_OTHER, [(header::LOCATION, format!("/{code}/order/{once}"))]).into_response();
    // A program that fills in everything is led on, to a page that is not there.
    if !field("website").is_empty() {
        return there();
    }
    match keep(&parts, &headers, lang, once, &priced, &name, &phone, &note).await {
        Ok(Kept::Yes) => there(),
        Ok(Kept::Busy) => wrong("BUSY"),
        Ok(Kept::NoShop) => missing(),
        Err(why) => away(why),
    }
}

/// From the database, whose random numbers are made for secrets.
async fn fresh(parts: &Parts) -> Result<String, Failed> {
    Ok(parts.pool.get().await?.query_one("SELECT replace(gen_random_uuid()::text, '-', '')", &[]).await?.get(0))
}

enum Kept {
    Yes,
    Busy,
    NoShop,
}

#[allow(clippy::too_many_arguments)]
async fn keep(parts: &Parts, headers: &HeaderMap, lang: Lang, once: &str, priced: &Priced, name: &str, phone: &str, note: &str) -> Result<Kept, Failed> {
    let mut client = parts.pool.get().await?;
    let Some(site) = site(parts, headers, &mut client).await? else { return Ok(Kept::NoShop) };
    let tx = db::begin(&mut client, &site.org, "").await?;
    tx.execute("SELECT pg_advisory_xact_lock(hashtextextended('site-order:' || $1, 0))", &[&site.org]).await?;
    let token = hash(once);
    if tx.query_opt("SELECT 1 FROM sites.shop_order WHERE token_hash = $1", &[&token]).await?.is_some() {
        return Ok(Kept::Yes);
    }
    let count = tx.query_one("SELECT count(*) FILTER (WHERE status = 'new'), count(*) FILTER (WHERE phone = $1) FROM sites.shop_order WHERE closed_at IS NULL", &[&phone]).await?;
    if count.get::<_, i64>(0) >= WAITING_MOST || count.get::<_, i64>(1) >= OF_ONE_NUMBER {
        return Ok(Kept::Busy);
    }
    let order: String = tx
        .query_one(
            "INSERT INTO sites.shop_order (org_id, number, token_hash, lang, name, phone, note, total)
             VALUES ($1::text::uuid, (SELECT coalesce(max(number), 0) + 1 FROM sites.shop_order), $2, $3, $4, $5, nullif($6, ''), $7::text::numeric) RETURNING id::text",
            &[&site.org, &token, &lang.code(), &name, &phone, &note, &priced.total],
        )
        .await?
        .get(0);
    for (n, l) in priced.lines.iter().enumerate() {
        tx.execute(
            "INSERT INTO sites.shop_order_line (org_id, order_id, line_no, variant_id, name, name_ta, unit, unit_ta, qty, price, total)
             VALUES ($1::text::uuid, $2::text::uuid, $3::int::smallint, $4::text::uuid, $5, $6, $7, $8, $9::text::numeric, $10::text::numeric, $11::text::numeric)",
            &[&site.org, &order, &(n as i32 + 1), &l.id, &l.name, &l.name_ta, &l.unit, &l.unit_ta, &l.qty, &l.price, &l.total],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Kept::Yes)
}

async fn site(parts: &Parts, headers: &HeaderMap, client: &mut deadpool_postgres::Object) -> Result<Option<db::Site>, Failed> {
    let name = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    let Some(slug) = text::slug_of_host(name, parts.zone.as_deref()) else { return Ok(None) };
    Ok(db::site(client, &slug).await?)
}

/// How an order stands, for whoever has its address; also when the shop takes no new ones.
pub async fn standing(State(parts): State<Parts>, Path((code, token)): Path<(String, String)>, headers: HeaderMap) -> Response {
    let (Some(lang), true) = (Lang::of(&code), is_token(&token)) else { return missing() };
    let asked = async {
        let mut client = parts.pool.get().await?;
        let Some(site) = site(&parts, &headers, &mut client).await? else { return Ok(None) };
        let tx = db::begin(&mut client, &site.org, "").await?;
        let Some(o) = tx.query_opt("SELECT o.id::text, o.number, o.status, o.total::text, (s.published->>'showPrices')::boolean FROM sites.shop_order o JOIN sites.site s ON s.org_id = o.org_id WHERE o.token_hash = $1", &[&hash(&token)]).await? else { return Ok(None) };
        let (ta, prices) = (lang == Lang::Ta, o.get::<_, Option<bool>>(4).unwrap_or(false));
        let rows = tx.query("SELECT CASE WHEN $2 THEN coalesce(name_ta, name) ELSE name END, trim_scale(qty)::text || ' ' || CASE WHEN $2 THEN coalesce(unit_ta, unit) ELSE unit END, total::text FROM sites.shop_order_line WHERE order_id = $1::text::uuid ORDER BY line_no", &[&o.get::<_, String>(0), &ta]).await?;
        let money = |t: String| prices.then(|| text::rupees(&t));
        let shop = if ta { site.name_ta.unwrap_or(site.name) } else { site.name };
        Ok::<_, Failed>(Some(Standing { shop, number: o.get(1), status: o.get(2), total: money(o.get(3)), lines: rows.iter().map(|r| (r.get(0), r.get(1), money(r.get(2)))).collect() }))
    };
    match asked.await {
        Ok(Some(s)) => html(StatusCode::OK, order_page::standing(&s, lang, &token)),
        Ok(None) => missing(),
        Err(why) => away(why),
    }
}

/// Cancelled by the shopper, as long as the shop has not taken it.
pub async fn cancel(State(parts): State<Parts>, Path((code, token)): Path<(String, String)>, headers: HeaderMap) -> Response {
    if Lang::of(&code).is_none() || !is_token(&token) {
        return missing();
    }
    let done = async {
        let mut client = parts.pool.get().await?;
        let Some(site) = site(&parts, &headers, &mut client).await? else { return Ok(false) };
        let tx = db::begin(&mut client, &site.org, "").await?;
        tx.execute("UPDATE sites.shop_order SET status = 'cancelled', changed_at = now(), closed_at = now() WHERE token_hash = $1 AND status = 'new'", &[&hash(&token)]).await?;
        tx.commit().await?;
        Ok::<_, Failed>(true)
    };
    match done.await {
        // Whether it was still to be cancelled, the page says.
        Ok(true) => (StatusCode::SEE_OTHER, [(header::LOCATION, format!("/{code}/order/{token}"))]).into_response(),
        Ok(false) => missing(),
        Err(why) => away(why),
    }
}
