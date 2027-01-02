//! A shop's website (ADR-049, ADR-056): what the owner writes and chooses, and what a visitor is sent.

use crate::details::{self, Details, Hours, shortened, slug_from};
use crate::gallery::{away_as, is_uuid, refused, who};
use crate::kept_off::kept_off;
use crate::order_page::{Goods, Line, Priced, Shown};
use crate::page::{Item, Lang, Picture};
use crate::pictures::Refused;
use crate::site_page::{self, Input, PageItem, Photo, goods, item_page, site_page};
use crate::text::{self, money, rupees_of};
use crate::web::{Parts, away};
use crate::{Failed, api, db};
use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use base64::{Engine, prelude::BASE64_STANDARD};
use deadpool_postgres::Transaction;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::time::SystemTime;
use tokio_postgres::Row;

const MANAGE: &str = "sites.site.manage";
/// More than this is not put on one page, and not in one order.
const ITEMS_MOST: usize = 500;
const LINES_MOST: usize = 50;
/// Items whose picture the preview carries: some 3 kB each.
const PREVIEW_PICTURES: usize = 60;

// ---- what is kept ---------------------------------------------------------------------

struct Kept {
    id: String,
    draft: Details,
    published: Option<Details>,
    published_at: Option<String>,
    changed: bool,
    blocked: Option<String>,
    orders_open: bool,
}

async fn kept(tx: &Transaction<'_>, lock: bool) -> Result<Option<Kept>, Failed> {
    let of = format!(
        "SELECT id::text, draft::text, published::text, to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), published IS NOT NULL AND published <> draft, blocked_reason, orders_open FROM sites.site{}",
        if lock { " FOR UPDATE" } else { "" }
    );
    let Some(r) = tx.query_opt(&of, &[]).await? else { return Ok(None) };
    let published: Option<&str> = r.get(2);
    Ok(Some(Kept { id: r.get(0), draft: serde_json::from_str(r.get(1))?, published: published.map(serde_json::from_str).transpose()?, published_at: r.get(3), changed: r.get(4), blocked: r.get(5), orders_open: r.get(6) }))
}

async fn slug(tx: &Transaction<'_>) -> Result<Option<String>, Failed> {
    Ok(tx.query_opt("SELECT slug FROM sites.address WHERE org_id = current_setting('app.org_id')::uuid", &[]).await?.map(|r| r.get(0)))
}

pub struct Account {
    demo: bool,
    /// Its website may stand.
    open: bool,
    can_write: bool,
}

/// A demo's site closes with the demo. A paid shop's stays up while its account is read-only: its customers are not made to
/// pay for a late payment. The dates are read as `accountAccess` in the contracts reads them.
async fn account(tx: &Transaction<'_>, org: &str) -> Result<Account, Failed> {
    let row = tx
        .query_opt(
            "SELECT o.status::text, s.kind::text, coalesce(now() <= greatest(s.period_end, s.access_until), false) FROM core.organisation o
             LEFT JOIN LATERAL (SELECT kind, period_end, access_until FROM core.subscription WHERE org_id = o.id ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1) s ON true
             WHERE o.id = $1::text::uuid",
            &[&org],
        )
        .await?;
    let Some(r) = row else { return Ok(Account { demo: true, open: false, can_write: false }) };
    let (status, demo, can_write) = (r.get::<_, &str>(0), r.get::<_, Option<&str>>(1) != Some("paid"), r.get::<_, bool>(2));
    Ok(Account { demo, open: matches!(status, "active" | "read_only") && (!demo || can_write), can_write })
}

/// A first draft out of what the shop has told already. Phone numbers are not among it: making one public is the owner's own act.
async fn known(tx: &Transaction<'_>, org: &str) -> Result<Details, Failed> {
    let o = tx
        .query_one(
            "SELECT o.trade_name, o.trade_name_ta, o.default_language, coalesce((SELECT b.address FROM core.branch b WHERE b.org_id = o.id AND b.status = 'open' ORDER BY b.created_at, b.id LIMIT 1), '{}'::jsonb)::text, o.legal_name,
                (SELECT string_agg(concat_ws(', ', b.name, nullif(b.address->>'line1', ''), nullif(b.address->>'line2', ''), nullif(b.address->>'city', ''), nullif(b.address->>'pincode', '')), E'\\n' ORDER BY b.created_at, b.id)
                 FROM (SELECT * FROM core.branch WHERE org_id = o.id AND status = 'open' ORDER BY created_at, id OFFSET 1) b),
                (SELECT b.fssai_number FROM core.branch b WHERE b.org_id = o.id AND b.status = 'open' ORDER BY b.created_at, b.id LIMIT 1)
             FROM core.organisation o WHERE o.id = $1::text::uuid",
            &[&org],
        )
        .await?;
    let a: Value = serde_json::from_str(o.get(3))?;
    let part = |of: &str| a.get(of).and_then(Value::as_str).filter(|t| !t.is_empty());
    let joined = |parts: &[Option<&str>], by: &str| parts.iter().flatten().copied().collect::<Vec<_>>().join(by);
    let place = joined(&[part("city"), part("pincode")], " ");
    let address = joined(&[part("line1"), part("line2"), Some(&*place).filter(|p| !p.is_empty())], "\n");
    Ok(Details {
        lang: if o.get::<_, &str>(2) == "en" { "en" } else { "ta" }.into(),
        name: shortened(o.get(0), 80),
        name_ta: o.get::<_, Option<&str>>(1).map(|n| shortened(n, 80)),
        about: None,
        about_ta: None,
        address: Some(shortened(&address, 300)).filter(|a| !a.is_empty()),
        address_ta: None,
        phone: None,
        whatsapp: None,
        hours: vec![Some(Hours { open: "09:00".into(), close: "21:00".into() }); 7],
        hours_note: None,
        hours_note_ta: None,
        show_prices: true,
        legal_name: Some(shortened(o.get(4), 120)),
        email: None,
        branches: o.get::<_, Option<&str>>(5).map(|b| shortened(b, 1000)),
        fssai: o.get(6),
        officer_name: None,
        officer_role: None,
        officer_phone: None,
        returns: None,
        returns_ta: None,
    })
}

fn carried(file: Option<&[u8]>) -> Option<String> {
    file.map(|f| format!("data:image/webp;base64,{}", BASE64_STANDARD.encode(f)))
}

/// Name, Tamil name and HSN code of an item, in these places of the row.
fn why_off(r: &Row, name: usize) -> Option<&'static str> {
    kept_off(r.get(name), r.get(name + 1), r.get(name + 2))
}

/// What a visitor may know of an item, and nothing more: no cost price, no stock, no code. Looked at each time for what may not
/// be shown, as an item can get another name or code after it was chosen.
async fn shown(tx: &Transaction<'_>, preview: bool) -> Result<Vec<PageItem>, Failed> {
    let of = format!(
        "SELECT p.name, p.name_ta, p.hsn_code, v.id::text, c.name, c.name_ta, u.name, u.name_ta, u.decimals, (v.selling_price * 100)::bigint, (v.mrp * 100)::bigint, i.key, {} AS tiny
         FROM catalogue.product p
         JOIN catalogue.variant v ON v.org_id = p.org_id AND v.product_id = p.id AND v.deleted_at IS NULL
         JOIN catalogue.unit u ON u.id = coalesce(v.unit_id, p.base_unit_id)
         LEFT JOIN catalogue.category c ON c.org_id = p.org_id AND c.id = p.category_id AND c.deleted_at IS NULL
         LEFT JOIN sites.picture i ON i.org_id = p.org_id AND i.product_id = p.id AND i.position = 0
         WHERE p.online_visible AND p.deleted_at IS NULL
         ORDER BY c.id IS NULL, c.sort, c.name, p.name, v.id",
        if preview { "i.tiny" } else { "NULL::bytea" }
    );
    let rows = tx.query(&of, &[]).await?;
    let mut pictures = 0;
    Ok(rows
        .iter()
        .filter(|r| why_off(r, 0).is_none())
        .take(ITEMS_MOST)
        .map(|r| {
            let key: Option<String> = r.get(11);
            pictures += usize::from(key.is_some());
            PageItem {
                id: r.get(3),
                name: r.get(0),
                name_ta: r.get(1),
                group: r.get(4),
                group_ta: r.get(5),
                unit: r.get(6),
                unit_ta: r.get(7),
                decimals: r.get(8),
                price: r.get(9),
                mrp: r.get(10),
                // The preview is shut in and can fetch nothing: it carries its pictures, the first of them.
                carried: carried(r.get::<_, Option<&[u8]>>(12).filter(|_| pictures <= PREVIEW_PICTURES)),
                key,
            }
        })
        .collect())
}

async fn photo(tx: &Transaction<'_>, preview: bool) -> Result<Option<Photo>, Failed> {
    let Some(r) = tx.query_opt("SELECT key, width, height, CASE WHEN $1 THEN small END FROM sites.picture WHERE product_id IS NULL", &[&preview]).await? else { return Ok(None) };
    let at = |size: char| format!("/p/{}-{size}.webp", r.get::<_, &str>(0));
    Ok(Some(Photo { small: carried(r.get(3)).unwrap_or_else(|| at('s')), large: (!preview).then(|| at('l')), width: r.get(1), height: r.get(2) }))
}

async fn counts(tx: &Transaction<'_>) -> Result<Value, Failed> {
    let rows = tx.query("SELECT name, name_ta, hsn_code, online_visible FROM catalogue.product WHERE org_id = current_setting('app.org_id')::uuid AND deleted_at IS NULL", &[]).await?;
    let free: Vec<_> = rows.iter().filter(|r| why_off(r, 0).is_none()).collect();
    Ok(json!({ "shown": free.iter().filter(|r| r.get(3)).count(), "all": rows.len(), "keptOff": rows.len() - free.len() }))
}

// ---- a visitor --------------------------------------------------------------------------

pub struct Visit {
    pub org: String,
    slug: String,
    pub site: Details,
    account: Account,
    orders_open: bool,
}

impl Visit {
    /// Opened by the shop, in an account that may still write, and with everything said that the law asks (ADR-061).
    fn takes_orders(&self) -> bool {
        self.orders_open && self.account.can_write && self.site.owed().is_empty()
    }
}

/// The shop this host names, while its website stands.
pub async fn visit(parts: &Parts, headers: &HeaderMap, client: &mut deadpool_postgres::Object) -> Result<Option<Visit>, Failed> {
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    let Some(slug) = text::slug_of_host(host, parts.zone.as_deref()) else { return Ok(None) };
    let Some(org) = db::shop_at(client, &slug).await? else { return Ok(None) };
    let tx = db::begin(client, &org, "").await?;
    let Some(kept) = kept(&tx, false).await?.filter(|k| k.blocked.is_none()) else { return Ok(None) };
    let account = account(&tx, &org).await?;
    tx.commit().await?;
    let Some(site) = kept.published.filter(|_| account.open) else { return Ok(None) };
    Ok(Some(Visit { org, slug, site, account, orders_open: kept.orders_open }))
}

fn sent(status: StatusCode, kind: &'static str, cache: &'static str, body: impl IntoResponse) -> Response {
    let mut r = (status, body).into_response();
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_str(&site_page::POLICY).expect("the policy is plain text"));
    r
}

/// A price or an item changed by the shop is seen within a minute (AC-STORE-001).
const A_MINUTE: &str = "public, max-age=60";
const HTML: &str = "text/html; charset=utf-8";

/// For every address without a site, and every one a site does not have.
pub fn missing() -> Response {
    sent(StatusCode::NOT_FOUND, HTML, "no-store", site_page::missing())
}

pub async fn root(state: State<Parts>, headers: HeaderMap) -> Response {
    page(state, headers, None).await
}

pub async fn ta(state: State<Parts>, headers: HeaderMap) -> Response {
    page(state, headers, Some(Lang::Ta)).await
}

pub async fn en(state: State<Parts>, headers: HeaderMap) -> Response {
    page(state, headers, Some(Lang::En)).await
}

async fn page(State(parts): State<Parts>, headers: HeaderMap, asked: Option<Lang>) -> Response {
    let work = async {
        let mut client = parts.pool.get().await?;
        let Some(v) = visit(&parts, &headers, &mut client).await? else { return Ok(missing()) };
        let first = Lang::of(&v.site.lang).unwrap_or(Lang::Ta);
        // The site's first language has one address, the root.
        if asked == Some(first) {
            return Ok(missing());
        }
        let tx = db::begin(&mut client, &v.org, "").await?;
        let (items, photo) = (shown(&tx, false).await?, photo(&tx, false).await?);
        tx.commit().await?;
        let origin = origin(&parts, &v);
        let html = site_page(&Input { site: &v.site, items: &items, orders: v.takes_orders(), photo, lang: asked.unwrap_or(first), origin: Some(&origin), listed: !v.account.demo, today: site_page::day_in_india(SystemTime::now()) });
        Ok::<_, Failed>(sent(StatusCode::OK, HTML, A_MINUTE, html))
    };
    work.await.unwrap_or_else(away)
}

fn origin(parts: &Parts, v: &Visit) -> String {
    format!("https://{}.{}", v.slug, parts.zone.as_deref().unwrap_or(""))
}

pub async fn robots(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    file(&parts, &headers, "text/plain; charset=utf-8", |origin, v| site_page::robots(origin, !v.account.demo)).await
}

pub async fn sitemap(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    file(&parts, &headers, "application/xml; charset=utf-8", |origin, v| site_page::sitemap(origin, &v.site)).await
}

async fn file(parts: &Parts, headers: &HeaderMap, kind: &'static str, write: impl Fn(&str, &Visit) -> String) -> Response {
    let work = async {
        let mut client = parts.pool.get().await?;
        Ok::<_, Failed>(visit(parts, headers, &mut client).await?.map_or_else(missing, |v| sent(StatusCode::OK, kind, A_MINUTE, write(&origin(parts, &v), &v))))
    };
    work.await.unwrap_or_else(away)
}

fn is_key(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `<key>-s.webp` or `-l.webp`. Only what stands on the page: a hidden item's picture is not handed out. Browsers keep it for a
/// day: the name belongs to one picture for ever, and one taken down should be gone before long.
pub async fn picture(State(parts): State<Parts>, Path(name): Path<String>, headers: HeaderMap) -> Response {
    let none = || sent(StatusCode::NOT_FOUND, "text/plain; charset=utf-8", "no-store", "Not found");
    let Some((key, size)) = name.strip_suffix(".webp").and_then(|n| n.split_once('-')).filter(|(k, s)| is_key(k) && matches!(*s, "s" | "l")) else { return none() };
    let work = async {
        let mut client = parts.pool.get().await?;
        let Some(v) = visit(&parts, &headers, &mut client).await? else { return Ok(None) };
        let tx = db::begin(&mut client, &v.org, "").await?;
        let row = tx
            .query_opt(
                "SELECT coalesce(p.name, ''), p.name_ta, p.hsn_code, CASE WHEN $2 = 's' THEN c.small ELSE c.large END, c.product_id IS NULL, coalesce(p.online_visible AND p.deleted_at IS NULL, false)
                 FROM sites.picture c LEFT JOIN catalogue.product p ON p.org_id = c.org_id AND p.id = c.product_id WHERE c.key = $1",
                &[&key, &size],
            )
            .await?;
        tx.commit().await?;
        Ok::<_, Failed>(row.filter(|r| r.get(4) || (r.get(5) && why_off(r, 0).is_none())).and_then(|r| r.get::<_, Option<Vec<u8>>>(3)))
    };
    match work.await {
        Ok(Some(file)) => sent(StatusCode::OK, "image/webp", "public, max-age=86400, immutable", file),
        Ok(None) => none(),
        Err(why) => away(why),
    }
}

/// One item with all its pictures, named by any of them; none for whatever does not stand on the page.
pub async fn item(parts: &Parts, headers: &HeaderMap, lang: Lang, key: &str) -> Result<Option<Item>, Failed> {
    if !is_key(key) {
        return Ok(None);
    }
    let mut client = parts.pool.get().await?;
    let Some(v) = visit(parts, headers, &mut client).await? else { return Ok(None) };
    let tx = db::begin(&mut client, &v.org, "").await?;
    let rows = tx
        .query(
            "SELECT p.name, p.name_ta, p.hsn_code, v.id::text, u.name, u.name_ta, u.decimals, (v.selling_price * 100)::bigint, (v.mrp * 100)::bigint, i.key, i.width, i.height, i.large IS NOT NULL
             FROM sites.picture this JOIN catalogue.product p ON p.org_id = this.org_id AND p.id = this.product_id AND p.online_visible AND p.deleted_at IS NULL
             JOIN LATERAL (SELECT * FROM catalogue.variant v WHERE v.org_id = p.org_id AND v.product_id = p.id AND v.deleted_at IS NULL ORDER BY v.id LIMIT 1) v ON true
             JOIN catalogue.unit u ON u.id = coalesce(v.unit_id, p.base_unit_id) JOIN sites.picture i ON i.org_id = p.org_id AND i.product_id = p.id
             WHERE this.key = $1 ORDER BY i.position",
            &[&key],
        )
        .await?;
    tx.commit().await?;
    let Some(r) = rows.first().filter(|r| why_off(r, 0).is_none()) else { return Ok(None) };
    let found = PageItem { id: r.get(3), name: r.get(0), name_ta: r.get(1), group: None, group_ta: None, unit: r.get(4), unit_ta: r.get(5), decimals: r.get(6), price: r.get(7), mrp: r.get(8), key: None, carried: None };
    let pictures = rows
        .iter()
        .map(|p| {
            let at = |size: char| format!("/p/{}-{size}.webp", p.get::<_, &str>(9));
            Picture { small: at('s'), large: p.get::<_, bool>(12).then(|| at('l')), width: p.get(10), height: p.get(11) }
        })
        .collect();
    Ok(Some(item_page(&v.site, &found, lang, pictures)))
}

// ---- what an order needs ------------------------------------------------------------------

/// The items, where orders are taken now.
async fn orderable(parts: &Parts, headers: &HeaderMap) -> Result<Option<(Details, Vec<PageItem>)>, Failed> {
    let mut client = parts.pool.get().await?;
    let Some(v) = visit(parts, headers, &mut client).await?.filter(Visit::takes_orders) else { return Ok(None) };
    let tx = db::begin(&mut client, &v.org, "").await?;
    let items = shown(&tx, false).await?;
    tx.commit().await?;
    Ok(Some((v.site, items)))
}

pub async fn can_order(parts: &Parts, headers: &HeaderMap, lang: Lang) -> Result<Option<Goods>, Failed> {
    Ok(orderable(parts, headers).await?.map(|(site, items)| goods(&site, &items, lang)))
}

/// Thousandths of the unit, from what somebody typed: up to 999, and no finer than the unit allows.
fn quantity(typed: &str, decimals: i32) -> Option<i64> {
    let (whole, part) = typed.split_once('.').unwrap_or((typed, "0"));
    let digits = |t: &str| (1..=3).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || !digits(part) {
        return None;
    }
    let milli = whole.parse::<i64>().ok()? * 1000 + format!("{part:0<3}").parse::<i64>().ok()?;
    (milli % 10_i64.pow(3 - u32::try_from(decimals.clamp(0, 3)).ok()?) == 0 && milli <= 999_000).then_some(milli)
}

fn is_nothing(typed: &str) -> bool {
    let (whole, part) = typed.split_once('.').unwrap_or((typed, ""));
    whole.bytes().chain(part.bytes()).all(|b| b == b'0')
}

/// Quantities as a visitor wrote them, priced as the counter would: the arithmetic is asked of the API, where the one for bills is.
pub async fn price(parts: &Parts, headers: &HeaderMap, lang: Lang, asked: &[(String, String)]) -> Result<Option<Priced>, Failed> {
    let Some((site, items)) = orderable(parts, headers).await? else { return Ok(None) };
    let by_id: HashMap<&str, &PageItem> = items.iter().map(|i| (&*i.id, i)).collect();
    let mut wanted: HashMap<&str, i64> = HashMap::new();
    let mut problem = None;
    for (id, typed) in asked {
        let typed = typed.trim().replacen(',', ".", 1);
        if is_nothing(&typed) {
            continue;
        }
        match by_id.get(&**id).map(|i| (i, quantity(&typed, i.decimals))) {
            // Sold out of the list, or hidden, since the page was opened.
            None => problem = problem.or(Some("GONE")),
            Some((_, None)) => problem = problem.or(Some("QTY")),
            Some((i, Some(milli))) => {
                wanted.insert(&i.id, milli);
            }
        }
    }
    if wanted.len() > LINES_MOST {
        problem = problem.or(Some("MANY"));
    }
    if wanted.is_empty() {
        problem = problem.or(Some("EMPTY"));
    }
    let chosen: Vec<(&PageItem, i64)> = items.iter().filter_map(|i| wanted.get(&*i.id).map(|q| (i, *q))).take(LINES_MOST).collect();
    let sums = parts.api.sums(&chosen.iter().map(|(i, q)| (*q, i.price)).collect::<Vec<_>>()).await?;
    let ta = lang == Lang::Ta;
    let show = |paise: i64| site.show_prices.then(|| rupees_of(paise));
    let in_lang = |en: &str, other: &Option<String>| other.as_ref().filter(|_| ta).map_or(en, |t| t).to_owned();
    Ok(Some(Priced {
        shop: in_lang(&site.name, &site.name_ta),
        problem,
        lines: chosen
            .iter()
            .zip(&sums.lines)
            .map(|((i, milli), total)| {
                let qty = format!("{}.{:03}", milli / 1000, milli % 1000).trim_end_matches('0').trim_end_matches('.').to_owned();
                Line {
                    shown: Shown { name: in_lang(&i.name, &i.name_ta), qty: format!("{qty} {}", in_lang(&i.unit, &i.unit_ta)), total: show(*total) },
                    id: i.id.clone(),
                    name: i.name.clone(),
                    name_ta: i.name_ta.clone(),
                    unit: i.unit.clone(),
                    unit_ta: i.unit_ta.clone(),
                    qty,
                    price: money(i.price),
                    total: money(*total),
                }
            })
            .collect(),
        total: money(sums.total),
        shown_total: show(sums.total),
    }))
}

// ---- the owner ------------------------------------------------------------------------------

fn sorry(why: Failed) -> Response {
    away_as(why, "the website's owner", "AWAY", "This does not work right now")
}

fn conflict(code: &str, message: &str) -> Response {
    refused(StatusCode::CONFLICT, code, message)
}

async fn note(tx: &Transaction<'_>, who: &api::Who, id: &str, action: &str, before: Option<Value>, after: Option<Value>) -> Result<(), Failed> {
    let text = |v: Option<Value>| v.map(|v| v.to_string());
    tx.execute(
        "INSERT INTO core.audit_log (org_id, actor_user_id, entity, entity_id, action, before, after) VALUES ($1::text::uuid, $2::text::uuid, 'site', $3, $4, $5::text::jsonb, $6::text::jsonb)",
        &[&who.org, &who.user, &id, &action, &text(before), &text(after)],
    )
    .await?;
    Ok(())
}

fn with_slug(details: &Details, slug: Option<&str>) -> Value {
    let mut v = serde_json::to_value(details).unwrap_or_default();
    v["slug"] = slug.into();
    v
}

async fn view_in(tx: &Transaction<'_>, parts: &Parts, org: &str) -> Result<Response, Failed> {
    let kept = kept(tx, false).await?;
    let details = match &kept {
        Some(k) => k.draft.clone(),
        None => known(tx, org).await?,
    };
    let picture = tx.query_opt("SELECT small FROM sites.picture WHERE product_id IS NULL", &[]).await?;
    let (slug, demo, items) = (slug(tx).await?, account(tx, org).await?.demo, counts(tx).await?);
    Ok(Json(json!({
        "zone": parts.zone,
        "slug": slug.or_else(|| if kept.is_some() { None } else { slug_from(&details.name) }),
        "saved": kept.is_some(),
        "details": details,
        "publishedAt": kept.as_ref().and_then(|k| k.published_at.clone()),
        "changed": kept.as_ref().is_some_and(|k| k.changed),
        "blocked": kept.as_ref().and_then(|k| k.blocked.clone()),
        "demo": demo,
        "items": items,
        "picture": picture.and_then(|r| carried(r.get(0))),
    }))
    .into_response())
}

/// Each change of the owner: who it is, a transaction as that person, and the answer; kept only when it is a good one.
macro_rules! owner {
    ($parts:ident, $headers:ident, $method:expr, |$who:ident, $tx:ident| $work:block) => {{
        let $who = match who(&$parts, $method, MANAGE, &$headers).await {
            Ok(who) => who,
            Err(no) => return no,
        };
        let work = async {
            let mut client = $parts.pool.get().await?;
            let $tx = db::begin_as(&mut client, &$who.org, $who.user.as_deref().unwrap_or("")).await?;
            let answer: Response = $work;
            if answer.status().is_success() {
                $tx.commit().await?;
            }
            Ok::<_, Failed>(answer)
        };
        work.await.unwrap_or_else(sorry)
    }};
}

pub async fn view(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    owner!(parts, headers, Method::GET, |who, tx| { view_in(&tx, &parts, &who.org).await? })
}

pub async fn save(State(parts): State<Parts>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    owner!(parts, headers, Method::POST, |who, tx| {
        let (value, mut errors) = details::parse(body.get("details"));
        let asked = match body.get("slug").filter(|s| !s.is_null() && *s != "").map(details::parse_slug).transpose() {
            Ok(slug) => slug,
            Err(wrong) => {
                errors.push(wrong);
                None
            }
        };
        if !errors.is_empty() {
            return Ok((StatusCode::BAD_REQUEST, Json(json!({ "message": "Validation failed", "errors": errors }))).into_response());
        }
        let before = kept(&tx, true).await?;
        let had = slug(&tx).await?;
        let draft = serde_json::to_string(&value)?;
        let id: String = tx
            .query_one("INSERT INTO sites.site (org_id, draft) VALUES ($1::text::uuid, $2::text::jsonb) ON CONFLICT (org_id) DO UPDATE SET draft = excluded.draft, updated_at = now() RETURNING id::text", &[&who.org, &draft])
            .await?
            .get(0);
        if let Some(new) = asked.as_ref().filter(|s| had.as_ref() != Some(s)) {
            let put = tx.execute("INSERT INTO sites.address (slug, org_id) VALUES ($1, $2::text::uuid) ON CONFLICT (org_id) DO UPDATE SET slug = excluded.slug", &[new, &who.org]).await;
            if let Err(why) = put {
                return match why.as_db_error().and_then(|e| e.constraint()) {
                    Some("address_pkey") => Ok(conflict("SITE_ADDRESS_TAKEN", "Another shop has this address")),
                    Some("address_stays") => Ok(conflict("SITE_ADDRESS_STAYS", "The address of a published website stays")),
                    _ => Err(why.into()),
                };
            }
        }
        let was = before.as_ref().map(|k| with_slug(&k.draft, had.as_deref()));
        note(&tx, &who, &id, if before.is_some() { "update" } else { "create" }, was, Some(with_slug(&value, asked.as_deref().or(had.as_deref())))).await?;
        view_in(&tx, &parts, &who.org).await?
    })
}

/// The page as it would be with what is saved now: { html }.
pub async fn preview(State(parts): State<Parts>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Response {
    owner!(parts, headers, Method::GET, |who, tx| {
        let site = match kept(&tx, false).await? {
            Some(k) => k.draft,
            None => known(&tx, &who.org).await?,
        };
        let lang = query.get("lang").and_then(|l| Lang::of(l)).or(Lang::of(&site.lang)).unwrap_or(Lang::Ta);
        let (items, photo) = (shown(&tx, true).await?, photo(&tx, true).await?);
        let html = site_page(&Input { site: &site, items: &items, orders: false, photo, lang, origin: None, listed: false, today: site_page::day_in_india(SystemTime::now()) });
        Json(json!({ "html": html })).into_response()
    })
}

pub async fn items(State(parts): State<Parts>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Response {
    owner!(parts, headers, Method::GET, |who, tx| {
        let _ = &who;
        let mut like = String::from("%");
        for c in query.get("q").map_or("", |q| q.trim()).chars() {
            if matches!(c, '\\' | '%' | '_') {
                like.push('\\');
            }
            like.push(c);
        }
        like.push('%');
        let rows = tx
            .query(
                "SELECT p.name, p.name_ta, p.hsn_code, p.id::text, p.online_visible, (SELECT (min(v.selling_price) * 100)::bigint FROM catalogue.variant v WHERE v.org_id = p.org_id AND v.product_id = p.id AND v.deleted_at IS NULL), c.tiny
                 FROM catalogue.product p LEFT JOIN sites.picture c ON c.org_id = p.org_id AND c.product_id = p.id AND c.position = 0
                 WHERE p.deleted_at IS NULL AND (p.name ILIKE $1 OR p.name_ta ILIKE $1) ORDER BY p.name, p.id LIMIT 200",
                &[&like],
            )
            .await?;
        let mut answer = counts(&tx).await?;
        answer["items"] = rows
            .iter()
            .map(|r| {
                let off = why_off(r, 0);
                let price: Option<i64> = r.get(5);
                json!({ "id": r.get::<_, &str>(3), "name": r.get::<_, &str>(0), "nameTa": r.get::<_, Option<&str>>(1), "price": price.unwrap_or(0) as f64 / 100.0, "shown": r.get::<_, bool>(4) && off.is_none(), "keptOff": off, "picture": carried(r.get(6)) })
            })
            .collect();
        Json(answer).into_response()
    })
}

/// Body: { shown: boolean, ids: [...] } or { shown: boolean, all: true }.
pub async fn show(State(parts): State<Parts>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    owner!(parts, headers, Method::POST, |who, tx| {
        let bad = |message: &str| Ok((StatusCode::BAD_REQUEST, Json(json!({ "message": message }))).into_response());
        let Some(on) = body.get("shown").and_then(Value::as_bool) else { return bad("shown must be true or false") };
        let all = body.get("all") == Some(&Value::Bool(true));
        let ids: Vec<&str> = body.get("ids").and_then(Value::as_array).map_or(vec![], |a| a.iter().filter_map(Value::as_str).filter(|id| is_uuid(id)).collect());
        let sent = body.get("ids").and_then(Value::as_array).map_or(0, Vec::len);
        if !all && (ids.is_empty() || ids.len() != sent || sent > 500) {
            return bad("ids must be 1 to 500 product ids");
        }
        let asked = tx
            .query("SELECT name, name_ta, hsn_code, id::text FROM catalogue.product WHERE deleted_at IS NULL AND online_visible <> $1 AND ($2 OR id = ANY($3::text[]::uuid[])) FOR UPDATE", &[&on, &all, &ids])
            .await?;
        // All at once leaves them out; one named by itself is refused with the reason.
        let off = asked.iter().find_map(|r| why_off(r, 0)).filter(|_| on);
        if let Some(reason) = off.filter(|_| !all) {
            return Ok((StatusCode::CONFLICT, Json(json!({ "statusCode": 409, "message": "Goods of this kind may not stand on a website", "code": "SITE_ITEM_KEPT_OFF", "reason": reason }))).into_response());
        }
        let allowed: Vec<&str> = asked.iter().filter(|r| !on || why_off(r, 0).is_none()).map(|r| r.get(3)).collect();
        // Counters are not told: what they keep of an item does not change by this (migration 0016).
        let n = tx.execute("UPDATE catalogue.product SET online_visible = $1, updated_at = now() WHERE id = ANY($2::text[]::uuid[])", &[&on, &allowed]).await?;
        if n > 0 {
            note(&tx, &who, &who.org, if on { "items_shown" } else { "items_hidden" }, None, Some(json!({ "count": n, "ids": allowed.iter().take(500).collect::<Vec<_>>() }))).await?;
        }
        Json(counts(&tx).await?).into_response()
    })
}

/// The shop's own picture, seen at once as items are. The body is the picture itself.
pub async fn set_picture(State(parts): State<Parts>, headers: HeaderMap, file: Bytes) -> Response {
    // Who sends it is asked before anything is made of it, and again in the same words below.
    if let Err(no) = who(&parts, Method::POST, MANAGE, &headers).await {
        return no;
    }
    let made = match parts.pictures.make(&file, &["96x96", "640", "1280"]).await {
        Ok(made) => made,
        Err(Refused::Unknown) => return refused(StatusCode::BAD_REQUEST, "PICTURE_UNKNOWN", "Not a picture that can be read: JPEG, PNG or WebP"),
        Err(Refused::TooLarge) => return refused(StatusCode::BAD_REQUEST, "PICTURE_TOO_LARGE", "The picture is too large"),
        Err(Refused::Away(why)) => return away_as(why, "the shop's picture", "PICTURES_AWAY", "Pictures cannot be changed right now"),
    };
    owner!(parts, headers, Method::POST, |who, tx| {
        let [tiny, small, large] = made.as_slice() else { return Err("three sizes were asked for".into()) };
        tx.execute("SELECT pg_advisory_xact_lock(hashtextextended('pictures:' || $1, 0))", &[&who.org]).await?;
        let replaced = tx.execute("DELETE FROM sites.picture WHERE product_id IS NULL", &[]).await?;
        tx.execute(
            "INSERT INTO sites.picture (org_id, key, width, height, tiny, small, large, created_by) VALUES ($1::text::uuid, replace(gen_random_uuid()::text, '-', ''), $2, $3, $4, $5, $6, $7::text::uuid)",
            &[&who.org, &large.width, &large.height, &tiny.file, &small.file, &large.file, &who.user],
        )
        .await?;
        note(&tx, &who, &who.org, if replaced > 0 { "picture_replaced" } else { "picture_added" }, None, None).await?;
        Json(json!({ "picture": carried(Some(&small.file)) })).into_response()
    })
}

pub async fn drop_picture(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    owner!(parts, headers, Method::POST, |who, tx| {
        if tx.execute("DELETE FROM sites.picture WHERE product_id IS NULL", &[]).await? > 0 {
            note(&tx, &who, &who.org, "picture_removed", None, None).await?;
        }
        Json(json!({ "picture": null })).into_response()
    })
}

pub async fn publish(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    owner!(parts, headers, Method::POST, |who, tx| {
        if parts.zone.is_none() {
            return Ok(conflict("SITES_NOT_OPEN", "Shop websites have no address yet"));
        }
        let (Some(site), Some(slug)) = (kept(&tx, true).await?, slug(&tx).await?) else { return Ok(conflict("SITE_NOT_READY", "Save the website and its address first")) };
        if site.blocked.is_some() {
            return Ok(conflict("SITE_BLOCKED", "The platform has taken this website down"));
        }
        if site.draft.address.is_none() && site.draft.phone.is_none() && site.draft.whatsapp.is_none() {
            return Ok(conflict("SITE_NO_CONTACT", "Visitors need an address or a phone number"));
        }
        tx.execute("UPDATE sites.site SET published = draft, published_at = now(), published_by = $1::text::uuid", &[&who.user]).await?;
        note(&tx, &who, &site.id, "published", None, Some(with_slug(&site.draft, Some(&slug)))).await?;
        view_in(&tx, &parts, &who.org).await?
    })
}

/// Taking the site down works in a read-only account as well: asked as somebody who only looks.
pub async fn unpublish(State(parts): State<Parts>, headers: HeaderMap) -> Response {
    owner!(parts, headers, Method::GET, |who, tx| {
        if let Some(r) = tx.query_opt("UPDATE sites.site SET published = NULL, published_at = NULL, published_by = NULL WHERE published IS NOT NULL RETURNING id::text", &[]).await? {
            note(&tx, &who, r.get(0), "unpublished", None, None).await?;
        }
        view_in(&tx, &parts, &who.org).await?
    })
}
