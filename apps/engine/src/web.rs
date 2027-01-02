//! What is asked from outside, through the gateway.

use crate::page::{self, Filled, Lang, POLICY, REASONS, Wrong};
use crate::{Failed, about, api, catalogue, db, gallery, goods, gst_report, order, orders, pictures, reports, site, stock, text};
use axum::extract::{DefaultBodyLimit, Form, Path, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use deadpool_postgres::Pool;
use serde::Deserialize;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone)]
pub struct Parts {
    pub pool: Pool,
    pub zone: Option<String>,
    pub api: api::Api,
    pub pictures: pictures::Pictures,
}

/// One line of JSON, like the API's. Never what somebody wrote.
pub fn log(mut line: serde_json::Value) {
    line["service"] = "engine".into();
    line["version"] = std::env::var("APP_VERSION").unwrap_or_else(|_| "dev".into()).into();
    line["time"] = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64).into();
    println!("{line}");
}

pub fn router(parts: Parts) -> Router {
    Router::new()
        .route("/health", get(|| async { Json(serde_json::json!({ "status": "ok", "service": "engine", "version": std::env::var("APP_VERSION").unwrap_or_else(|_| "dev".into()) })) }))
        .route("/health/ready", get(ready))
        .route("/{lang}/report", get(show).post(take))
        .route("/{lang}/report/sent", get(thanks))
        .route("/{lang}/item/{key}", get(item))
        // Five hundred items with their quantities.
        .route("/{lang}/order", get(order::choose).post(order::take).layer(DefaultBodyLimit::max(64 * 1024)))
        .route("/{lang}/order/{token}", get(order::standing).post(order::cancel))
        .route("/{lang}/about", get(about::show))
        .route("/{lang}/complaint", get(about::ask).post(about::take))
        .route("/{lang}/complaint/{token}", get(about::standing))
        .route("/api/v1/site/complaints", get(about::list))
        .route("/api/v1/site/complaints/{id}/seen", post(about::seen))
        .route("/api/v1/site/complaints/{id}/answer", post(about::answer))
        .route("/api/v1/site/orders", get(orders::list))
        .route("/api/v1/site/orders/open", post(orders::open))
        .route("/api/v1/site/orders/{id}/{status}", post(orders::change))
        .route("/api/v1/site/gallery/{product}", get(gallery::look).post(gallery::add).layer(DefaultBodyLimit::max(2 * 1024 * 1024)))
        .route("/api/v1/site/gallery/{product}/{key}", axum::routing::delete(gallery::drop_one))
        .route("/api/v1/site/gallery/{product}/{key}/first", post(gallery::first))
        .route("/", get(site::root))
        .route("/ta", get(site::ta))
        .route("/en", get(site::en))
        .route("/robots.txt", get(site::robots))
        .route("/sitemap.xml", get(site::sitemap))
        .route("/p/{name}", get(site::picture))
        .route("/api/v1/catalogue/units", get(catalogue::units))
        .route("/api/v1/catalogue/tax-classes", get(catalogue::tax_classes))
        .route("/api/v1/catalogue/categories", get(catalogue::categories).post(goods::add_group))
        .route("/api/v1/catalogue/products", get(catalogue::products).post(goods::add))
        .route("/api/v1/catalogue/products/import", post(goods::import).layer(DefaultBodyLimit::max(2 * 1024 * 1024)))
        .route("/api/v1/catalogue/products/{id}", get(catalogue::one).patch(goods::change))
        .route("/api/v1/dashboard", get(reports::dashboard))
        .route("/api/v1/ledger/day-book", get(reports::day_book))
        .route("/api/v1/ledger/day-book/excel", post(reports::day_book_file))
        .route("/api/v1/ledger/profit", get(reports::profit))
        .route("/api/v1/ledger/profit/excel", post(reports::profit_file))
        .route("/api/v1/reports/gst", get(gst_report::show))
        .route("/api/v1/reports/gst/excel", post(gst_report::take))
        .route("/api/v1/inventory/levels", get(stock::levels))
        .route("/api/v1/inventory/low-stock", get(stock::low))
        .route("/api/v1/inventory/exceptions", get(stock::below_zero))
        .route("/api/v1/inventory/movements", get(stock::movements))
        .route("/api/v1/inventory/batches", get(stock::batches))
        .route("/api/v1/inventory/expiry", get(stock::expiry))
        .route("/api/v1/site", get(site::view).put(site::save).layer(DefaultBodyLimit::max(64 * 1024)))
        .route("/api/v1/site/preview", get(site::preview))
        .route("/api/v1/site/items", get(site::items).put(site::show).layer(DefaultBodyLimit::max(64 * 1024)))
        .route("/api/v1/site/picture", axum::routing::put(site::set_picture).delete(site::drop_picture).layer(DefaultBodyLimit::max(2 * 1024 * 1024)))
        .route("/api/v1/site/publish", post(site::publish))
        .route("/api/v1/site/unpublish", post(site::unpublish))
        .fallback(|| async { site::missing() })
        // A thousand letters of Tamil take nine bytes each in a form.
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(middleware::from_fn_with_state(parts.clone(), fenced))
        .layer(middleware::from_fn(each))
        .with_state(parts)
}

/// Under a shop's own host there is its website and nothing of the application: neither its API nor its health.
async fn fenced(State(parts): State<Parts>, request: Request, next: Next) -> Response {
    let host = request.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    let host = host.split(':').next().unwrap_or("").trim_end_matches('.');
    let of_shops = parts.zone.as_deref().is_some_and(|z| host.strip_suffix(z).is_some_and(|rest| rest.is_empty() || rest.ends_with('.')));
    let path = request.uri().path();
    if of_shops && (path.starts_with("/api") || path.starts_with("/health")) {
        return site::missing();
    }
    next.run(request).await
}

/// The address of an order or a complaint is the secret of whoever sent it: it stands in no log.
fn quiet(path: &str) -> String {
    for of in ["/order/", "/complaint/"] {
        if let Some((before, _)) = path.split_once(of).filter(|(before, _)| !before.starts_with("/api")) {
            return format!("{before}{of}…");
        }
    }
    path.to_owned()
}

/// Around every answer: a limit in time, the headers that hold for all, and a line in the log.
async fn each(request: Request, next: Next) -> Response {
    let began = Instant::now();
    let id = request.headers().get("x-request-id").and_then(|v| v.to_str().ok()).filter(|v| (8..=128).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))).unwrap_or("-").to_owned();
    let (method, path) = (request.method().clone(), request.uri().path().to_owned());
    let mut response = match tokio::time::timeout(Duration::from_secs(15), next.run(request)).await {
        Ok(r) => r,
        Err(_) => html(StatusCode::SERVICE_UNAVAILABLE, page::away()),
    };
    let status = response.status().as_u16();
    let headers = response.headers_mut();
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(header::REFERRER_POLICY, HeaderValue::from_static("strict-origin-when-cross-origin"));
    headers.insert("cross-origin-resource-policy", HeaderValue::from_static("same-origin"));
    headers.insert("cross-origin-opener-policy", HeaderValue::from_static("same-origin"));
    headers.insert(header::STRICT_TRANSPORT_SECURITY, HeaderValue::from_static("max-age=31536000"));
    headers.entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
    if !path.starts_with("/health") || status >= 500 {
        log(serde_json::json!({ "requestId": id, "method": method.as_str(), "path": quiet(&path), "status": status, "ms": began.elapsed().as_millis() as u64 }));
    }
    response
}

pub fn html(status: StatusCode, body: String) -> Response {
    let policy = HeaderValue::from_str(&POLICY).expect("the policy is plain text");
    (status, [(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8")), (header::CONTENT_SECURITY_POLICY, policy)], body).into_response()
}

pub fn away(why: Failed) -> Response {
    log(serde_json::json!({ "level": "error", "message": "something behind this service did not answer", "why": why.to_string() }));
    html(StatusCode::SERVICE_UNAVAILABLE, page::away())
}

async fn ready(State(parts): State<Parts>) -> Response {
    let asked = async {
        parts.pool.get().await?.query_one("SELECT 1", &[]).await?;
        Ok::<_, Failed>(())
    };
    match asked.await {
        Ok(()) => Json(serde_json::json!({ "status": "ready" })).into_response(),
        Err(_) => (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({ "status": "database away" }))).into_response(),
    }
}

/// The language of the address and the shop of the host; an answer of its own where either is not there.
async fn shop(parts: &Parts, lang: &str, headers: &HeaderMap) -> Result<Option<(Lang, String, db::Site)>, Failed> {
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    let (Some(lang), Some(slug)) = (Lang::of(lang), text::slug_of_host(host, parts.zone.as_deref())) else { return Ok(None) };
    let mut client = parts.pool.get().await?;
    Ok(db::site(&mut client, &slug).await?.map(|site| (lang, slug, site)))
}

/// An item on a page of its own, with all its pictures.
async fn item(State(parts): State<Parts>, Path((lang, key)): Path<(String, String)>, headers: HeaderMap) -> Response {
    let Some(lang) = Lang::of(&lang) else { return html(StatusCode::NOT_FOUND, page::missing()) };
    match site::item(&parts, &headers, lang, &key).await {
        Ok(Some(item)) => {
            let mut answer = html(StatusCode::OK, page::item(&item));
            // As long as the list itself (ADR-049).
            answer.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=60"));
            answer
        }
        Ok(None) => html(StatusCode::NOT_FOUND, page::missing()),
        Err(why) => away(why),
    }
}

async fn show(State(parts): State<Parts>, Path(lang): Path<String>, headers: HeaderMap) -> Response {
    match shop(&parts, &lang, &headers).await {
        Ok(Some((lang, _, site))) => html(StatusCode::OK, page::form(&site, lang, &Filled::default())),
        Ok(None) => html(StatusCode::NOT_FOUND, page::missing()),
        Err(why) => away(why),
    }
}

async fn thanks(State(parts): State<Parts>, Path(lang): Path<String>, headers: HeaderMap) -> Response {
    match shop(&parts, &lang, &headers).await {
        Ok(Some((lang, ..))) => html(StatusCode::OK, page::sent(lang)),
        Ok(None) => html(StatusCode::NOT_FOUND, page::missing()),
        Err(why) => away(why),
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Sent {
    reason: String,
    message: String,
    contact: String,
    /// Nobody sees this field. A program that fills in everything does.
    website: String,
}

async fn take(State(parts): State<Parts>, Path(lang): Path<String>, headers: HeaderMap, Form(sent): Form<Sent>) -> Response {
    let (lang, slug, site) = match shop(&parts, &lang, &headers).await {
        Ok(Some(found)) => found,
        Ok(None) => return html(StatusCode::NOT_FOUND, page::missing()),
        Err(why) => return away(why),
    };
    let arrived = || (StatusCode::SEE_OTHER, [(header::LOCATION, format!("/{}/report/sent", lang.code()))]).into_response();
    if !sent.website.is_empty() {
        return arrived();
    }
    let (message, contact) = (text::words(&sent.message, 1000, true), text::words(&sent.contact, 100, false));
    let wrong = match (&message, &contact) {
        (None, _) | (_, None) => Some(Wrong::TooLong),
        _ if !REASONS.iter().any(|(code, ..)| *code == sent.reason) => Some(Wrong::Reason),
        (Some(m), _) if sent.reason == "other" && m.is_empty() => Some(Wrong::Message),
        _ => None,
    };
    if wrong.is_some() {
        return html(StatusCode::BAD_REQUEST, page::form(&site, lang, &Filled { reason: &sent.reason, message: &sent.message, contact: &sent.contact, wrong }));
    }
    let (message, contact) = (message.unwrap_or_default(), contact.unwrap_or_default());
    let kept = async {
        let mut client = parts.pool.get().await?;
        Ok::<_, Failed>(db::report(&mut client, &site, &slug, lang.code(), &sent.reason, &message, &contact).await?)
    };
    match kept.await {
        // With enough waiting for this shop, one more is not kept; a person looks at it all the same.
        Ok(_) => arrived(),
        Err(why) => away(why),
    }
}

/// Against the real database, with its rules (DATABASE_URL and DATABASE_OWNER_URL); left out where there is none.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::operator;
    use axum::body::Body;
    use base64::{Engine, prelude::BASE64_STANDARD};
    use http_body_util::BodyExt;
    use tokio_postgres::{Client, NoTls};
    use tower::ServiceExt;

    struct Shop {
        org: String,
        slug: String,
    }

    async fn owner() -> Option<Client> {
        let (Ok(_), Ok(url)) = (std::env::var("DATABASE_URL"), std::env::var("DATABASE_OWNER_URL")) else {
            assert!(std::env::var("CI").is_err(), "the tests of the engine need a database in CI");
            return None;
        };
        let (client, line) = tokio_postgres::connect(&url, NoTls).await.unwrap();
        tokio::spawn(line);
        Some(client)
    }

    async fn made(db: &Client, name: &str, published: bool) -> Shop {
        let org: String = db.query_one("INSERT INTO core.organisation (legal_name, trade_name) VALUES ($1, $1) RETURNING id::text", &[&name]).await.unwrap().get(0);
        let slug = format!("engine-{}", &org.replace('-', "")[12..32]);
        let day = serde_json::json!({ "open": "06:00", "close": "22:00" });
        let draft = serde_json::json!({ "lang": "en", "name": name, "nameTa": "<b>முருகன்</b>", "phone": "0452 234 5678", "whatsapp": "9876543210", "hours": [day, day, day, day, day, day, null], "showPrices": true, "address": "1, Main Road", "legalName": "Legal <i>", "email": "shop@example.in", "fssai": "10012345678901", "officerName": "Anbu", "officerRole": "Owner", "officerPhone": "9876500000", "returns": "Within 3 days." }).to_string();
        account(db, &org, "demo", 3).await;
        db.execute("INSERT INTO sites.site (org_id, draft, published, published_at) VALUES ($1::text::uuid, $2::text::jsonb, CASE WHEN $3 THEN $2::text::jsonb END, CASE WHEN $3 THEN now() END)", &[&org, &draft, &published]).await.unwrap();
        db.execute("INSERT INTO sites.address (slug, org_id) VALUES ($1, $2::text::uuid)", &[&slug, &org]).await.unwrap();
        Shop { org, slug }
    }

    /// An account of this kind that runs out in so many days; before today: it has.
    async fn account(db: &Client, org: &str, kind: &str, days: i32) {
        db.execute("DELETE FROM core.subscription WHERE org_id = $1::text::uuid", &[&org]).await.unwrap();
        db.execute("INSERT INTO core.subscription (org_id, plan_code, kind, period_start, period_end, access_until) VALUES ($1::text::uuid, 'DEMO', $2::text::core.plan_kind, now() - interval '40 days', now() + make_interval(days => $3), now() + make_interval(days => $3))", &[&org, &kind, &days]).await.unwrap();
    }

    async fn gone(db: &Client, shop: &Shop) {
        for of in ["inventory.stock_movement", "inventory.batch_stock", "inventory.stock_snapshot", "inventory.batch", "inventory.location", "core.branch", "sites.complaint", "sites.shop_order_line", "sites.shop_order", "sites.picture", "catalogue.barcode", "catalogue.variant", "catalogue.product", "catalogue.category", "core.subscription", "sites.report", "sites.address", "sites.site", "core.audit_log"] {
            db.execute(&format!("DELETE FROM {of} WHERE org_id = $1::text::uuid"), &[&shop.org]).await.unwrap();
        }
        db.execute("DELETE FROM core.organisation WHERE id = $1::text::uuid", &[&shop.org]).await.unwrap();
    }

    fn parts(api: &str) -> Parts {
        let program = std::env::var("PICTURES_BIN").unwrap_or_else(|_| format!("{}/../../dist/apps/pictures/pictures", env!("CARGO_MANIFEST_DIR")));
        Parts { pool: db::pool(&std::env::var("DATABASE_URL").unwrap()).unwrap(), zone: Some("sites.test".into()), api: api::Api::new(api.into()), pictures: pictures::Pictures::new(program) }
    }

    fn app() -> Router {
        router(parts("http://127.0.0.1:1"))
    }

    /// The API as far as the engine asks it: `x-org-id` names who somebody is, and a shop that has run out may only look.
    async fn api_of(read_only: String) -> String {
        async fn who(method: axum::http::Method, headers: HeaderMap, State(read_only): State<String>, axum::extract::RawQuery(q): axum::extract::RawQuery) -> Response {
            let Some(org) = headers.get("x-org-id").and_then(|v| v.to_str().ok()) else { return (StatusCode::UNAUTHORIZED, Json(serde_json::json!({ "message": "Sign in required" }))).into_response() };
            let q = q.unwrap_or_default();
            assert!(matches!(&*q, "do=sites.site.manage" | "do=sites.order.manage" | "do=catalogue.product.manage&also=catalogue.cost.view" | "also=catalogue.cost.view") || q.starts_with("also=catalogue.cost.view&at=") || ["can=sales.bill.view,", "do=ledger."].iter().any(|of| q.starts_with(of)), "{q}");
            assert!(!headers.contains_key("content-type"), "only credentials are passed on");
            if method == "POST" && org == read_only {
                return (StatusCode::FORBIDDEN, Json(serde_json::json!({ "code": "ACCOUNT_READ_ONLY" }))).into_response();
            }
            let mut answer = serde_json::json!({ "orgId": org, "userId": null, "also": headers.get("authorization").is_some_and(|v| v == "Bearer sees costs") });
            // Kept by branch: everywhere, at the one that is named, or nowhere; one the caller does not work at is refused.
            if let Some(at) = q.split("&at=").nth(1).map(|at| at.split('&').next().unwrap()) {
                if at == "00000000-0000-4000-8000-000000000000" {
                    return (StatusCode::FORBIDDEN, Json(serde_json::json!({ "code": "BRANCH_NOT_ALLOWED" }))).into_response();
                }
                answer["branches"] = if headers.contains_key("cookie") { serde_json::json!([]) } else if at.is_empty() { serde_json::Value::Null } else { serde_json::json!([at]) };
                answer["setting"] = 30.into();
                answer["everywhere"] = (!headers.contains_key("cookie")).into();
                if headers.get("authorization").is_some_and(|v| v == "Bearer sees all") {
                    answer["can"] = q.trim_start_matches("can=").split('&').next().unwrap().split(',').collect::<Vec<_>>().into();
                }
            }
            Json(answer).into_response()
        }
        // What the shop's own codes name: scale code 7, or the item a label was printed for.
        async fn reading(axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>) -> Json<serde_json::Value> {
            Json(match &*q["code"] {
                "2100007012509" => serde_json::json!({ "scaleCode": 7, "item": null }),
                "W1*sku-toor dal*Q1" => serde_json::json!({ "scaleCode": null, "item": "sku-toor dal" }),
                _ => serde_json::json!({ "scaleCode": null, "item": null }),
            })
        }
        // The arithmetic of a bill, as far as these tests need it.
        async fn sums(Json(body): Json<serde_json::Value>) -> Json<serde_json::Value> {
            let lines: Vec<i64> = body["lines"].as_array().unwrap().iter().map(|l| (l["qtyMilli"].as_i64().unwrap() * l["pricePaise"].as_i64().unwrap() + 500) / 1000).collect();
            Json(serde_json::json!({ "lines": lines, "total": lines.iter().sum::<i64>() }))
        }
        let stand_in = Router::new().route("/api/v1/may", get(who).post(who)).route("/api/v1/sums", post(sums)).route("/api/v1/catalogue/barcode-scheme/reading", get(reading)).with_state(read_only);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, stand_in).await.unwrap() });
        at
    }

    async fn product(db: &Client, org: &str, name: &str) -> String {
        let id: String = db.query_one("INSERT INTO catalogue.product (org_id, name, tax_class_id, base_unit_id) VALUES ($1::text::uuid, $2, (SELECT id FROM tax.tax_class WHERE code = 'NIL' AND org_id IS NULL), (SELECT id FROM catalogue.unit WHERE code = 'KG' AND org_id IS NULL)) RETURNING id::text", &[&org, &name]).await.unwrap().get(0);
        db.execute("INSERT INTO catalogue.variant (org_id, product_id, sku, selling_price, cost_price) VALUES ($1::text::uuid, $2::text::uuid, $3, 60, 41.37)", &[&org, &id, &format!("SKU-{name}")]).await.unwrap();
        id
    }

    /// As a person of the shop, with JSON.
    async fn own(app: &Router, method: &str, path: &str, org: Option<&str>, body: serde_json::Value) -> (u16, serde_json::Value) {
        let mut request = Request::builder().method(method).uri(format!("/api/v1/site{path}")).header("host", "one.webshopify.in").header("content-type", "application/json");
        if let Some(org) = org {
            request = request.header("x-org-id", org);
        }
        let (head, body) = app.clone().oneshot(request.body(Body::from(body.to_string())).unwrap()).await.unwrap().into_parts();
        (head.status.as_u16(), serde_json::from_slice(&body.collect().await.unwrap().to_bytes()).unwrap_or_default())
    }

    async fn send(app: &Router, method: &str, path: &str, org: Option<&str>, body: Vec<u8>) -> (u16, serde_json::Value) {
        let mut request = Request::builder().method(method).uri(format!("/api/v1/site/gallery/{path}")).header("host", "one.webshopify.in").header("content-type", "image/png");
        if let Some(org) = org {
            request = request.header("x-org-id", org);
        }
        let answer = app.clone().oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();
        let (head, body) = answer.into_parts();
        let body = body.collect().await.unwrap().to_bytes();
        (head.status.as_u16(), serde_json::from_slice(&body).unwrap_or_default())
    }

    #[tokio::test]
    async fn a_member_reads_the_items_of_their_own_shop_and_costs_only_where_they_may() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "Items One", false).await, made(&db, "Items Two", false).await);
        let (dal, slash) = (product(&db, &shop.org, "Toor Dal").await, product(&db, &shop.org, "Back\\slash 50%_").await);
        let theirs = product(&db, &other.org, "Toor Dal").await;
        db.execute("UPDATE catalogue.variant SET scale_code = 7 WHERE product_id = $1::text::uuid", &[&dal]).await.unwrap();
        let app = router(parts(&api_of(String::new()).await));
        let read = async |path: String, org: Option<&str>, costs: bool| {
            let mut request = Request::builder().uri(format!("/api/v1/catalogue/{path}")).header("host", "one.webshopify.in");
            if let Some(org) = org {
                request = request.header("x-org-id", org);
            }
            if costs {
                request = request.header("authorization", "Bearer sees costs");
            }
            let (head, body) = app.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap().into_parts();
            (head.status.as_u16(), serde_json::from_slice::<serde_json::Value>(&body.collect().await.unwrap().to_bytes()).unwrap_or_default())
        };
        let me = Some(&*shop.org);
        let found = async |q: &str| {
            let (status, items) = read(format!("products?q={}", crate::site_page::in_address(q)), me, false).await;
            assert_eq!(status, 200, "{q}");
            items.as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
        };

        for path in ["units", "tax-classes", "categories", "products", &format!("products/{dal}")] {
            assert_eq!(read(path.to_owned(), None, true).await.0, 401, "{path}");
            assert_eq!(read(path.to_owned(), me, true).await.0, 200, "{path}");
        }
        // A cost is there for who may see it, and null for who may not, in the list as on its own.
        for (path, at) in [("products?q=toor".to_owned(), "/0/variant/costPrice"), (format!("products/{dal}"), "/variant/costPrice")] {
            assert_eq!(read(path.clone(), me, true).await.1.pointer(at), Some(&serde_json::json!(41.37)));
            assert_eq!(read(path, me, false).await.1.pointer(at), Some(&serde_json::Value::Null));
        }
        // Another shop's item is not there.
        assert_eq!(read(format!("products/{theirs}"), me, true).await.1["code"], "PRODUCT_NOT_FOUND");
        assert_eq!(read("products/none".into(), me, true).await.0, 400);
        assert_eq!(found("").await.len(), 2);
        assert_eq!(found(" TOOR ").await, [&*dal]);
        // What is typed is looked for as it is typed: no sign of it means anything to the database.
        for q in ["\\", "Back\\s", "50%"] {
            assert_eq!(found(q).await, [&*slash], "{q}");
        }
        assert!(found("'; DROP").await.is_empty());
        assert_eq!(found("2100007012509").await, [&*dal]);
        assert_eq!(found("W1*sku-toor dal*Q1").await, [&*dal]);
        assert!(found("2100009012509").await.is_empty());
        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[tokio::test]
    async fn items_are_written_one_by_one_and_as_a_file_whole_or_not_at_all() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "Goods One", false).await, made(&db, "Goods Two", false).await);
        let app = router(parts(&api_of(other.org.clone()).await));
        let send = async |method: &str, path: String, org: Option<&str>, costs: bool, body: &str| {
            let mut request = Request::builder().method(method).uri(format!("/api/v1/catalogue/{path}")).header("host", "one.webshopify.in").header("content-type", "application/json");
            for (name, value) in org.map(|org| ("x-org-id", org)).into_iter().chain(costs.then_some(("authorization", "Bearer sees costs"))) {
                request = request.header(name, value);
            }
            let (head, body) = app.clone().oneshot(request.body(Body::from(body.to_owned())).unwrap()).await.unwrap().into_parts();
            (head.status.as_u16(), serde_json::from_slice::<serde_json::Value>(&body.collect().await.unwrap().to_bytes()).unwrap_or_default())
        };
        let me = Some(&*shop.org);
        let notes = async || db.query("SELECT entity || ' ' || action FROM core.audit_log WHERE org_id = $1::text::uuid ORDER BY id", &[&shop.org]).await.unwrap().iter().map(|r| r.get::<_, String>(0)).collect::<Vec<_>>();
        let rice = r#"{"name":" Rice ","unit":"kg","tax_class":"5%","price":62.5,"cost_price":"41.37","category":"Grains","barcode":"8901030895470","sku":"R1"}"#;

        // Nobody, and a shop that has run out.
        for (method, path) in [("POST", "products"), ("POST", "categories"), ("POST", "products/import"), ("PATCH", "products/00000000-0000-4000-8000-000000000000")] {
            assert_eq!(send(method, path.into(), None, true, rice).await.0, 401, "{path}");
            assert_eq!(send(method, path.into(), Some(&other.org), true, rice).await.1["code"], "ACCOUNT_READ_ONLY", "{path}");
        }
        let (status, item) = send("POST", "products".into(), me, true, rice).await;
        assert_eq!((status, &item["name"], &item["unit"]["code"], &item["taxClass"]["code"], &item["categoryName"]), (201, &"Rice".into(), &"KG".into(), &"GST5".into(), &"Grains".into()));
        assert_eq!((item["variant"]["sellingPrice"].as_f64(), item["variant"]["costPrice"].as_f64(), &item["barcodes"][0]), (Some(62.5), Some(41.37), &"8901030895470".into()));
        let id = item["id"].as_str().unwrap();
        // A code of somebody else's item is refused, and nothing is left behind.
        assert_eq!(send("POST", "products".into(), me, true, rice).await.1["code"], "BARCODE_IN_USE");
        assert_eq!(send("POST", "products".into(), me, true, r#"{"name":"Other","tax_class":"NIL","price":1,"sku":"R1","category":"Never"}"#).await.1["code"], "SKU_IN_USE");
        let (status, wrong) = send("POST", "products".into(), me, true, r#"{"name":"","tax_class":"NIL","price":"x"}"#).await;
        assert_eq!((status, wrong["errors"].as_array().unwrap().len()), (400, 2));
        assert_eq!([send("POST", "products".into(), me, true, "{").await.0, send("POST", "products".into(), me, true, "[1]").await.0], [400, 400]);

        // What is not said stays; who does not see costs is told none and takes none away.
        let (status, item) = send("PATCH", format!("products/{id}"), me, false, r#"{"selling_price":64,"barcode":"PACK-1"}"#).await;
        assert_eq!((status, &item["name"], item["variant"]["sellingPrice"].as_f64(), &item["variant"]["costPrice"], &item["barcodes"]), (200, &"Rice".into(), Some(64.0), &serde_json::Value::Null, &serde_json::json!(["PACK-1", "8901030895470"])));
        let cost: f64 = db.query_one("SELECT cost_price::float8 FROM catalogue.variant WHERE product_id = $1::text::uuid", &[&id]).await.unwrap().get(0);
        assert_eq!(cost, 41.37);
        assert_eq!(notes().await, ["product create", "product update", "variant price"]);
        // Another shop's item is not there to be changed.
        let theirs = product(&db, &other.org, "Theirs").await;
        assert_eq!(send("PATCH", format!("products/{theirs}"), me, true, r#"{"selling_price":1}"#).await.1["code"], "PRODUCT_NOT_FOUND");

        // A file: looked at, refused whole for one wrong row, and written.
        let file = |mode: &str, rows: &str| format!(r#"{{"mode":"{mode}","rows":[{rows}]}}"#);
        let good = r#"{"sku":"r1","name":"Rice","tax":"5","price":"65"},{"name":"Soap","tax":"18","price":"30","mrp":"35","barcode":"12345678","group":"Wash"},{"name":"Soap","tax":"18","price":"31","barcode":"12345679","group":"Wash"}"#;
        let count = async || db.query_one("SELECT count(id) FROM catalogue.product WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap().get::<_, i64>(0);
        let (_, report) = send("POST", "products/import".into(), me, true, &file("validate", good)).await;
        assert_eq!((&report["valid"], &report["created"], count().await), (&3.into(), &0.into(), 1));
        let (_, report) = send("POST", "products/import".into(), me, true, &file("commit", &format!(r#"{good},{{"sku":"NEW","name":"Bad","tax":"5","price":"1","barcode":"PACK-1"}}"#))).await;
        assert_eq!((&report["errors"][0]["message"], &report["created"], count().await), (&"Already on item R1".into(), &0.into(), 1));
        let (_, report) = send("POST", "products/import".into(), me, true, &file("commit", good)).await;
        assert_eq!((&report["created"], &report["updated"], count().await), (&2.into(), &1.into(), 3));
        // A price is held against the MRP the item has, which the file does not say.
        let (_, report) = send("POST", "products/import".into(), me, true, &file("commit", r#"{"name":"Soap","gst":"18","rate":"36","ean":"12345678"}"#)).await;
        assert_eq!(report["errors"][0]["code"], "ABOVE_MRP");
        for (body, says) in [(r#"{"mode":"x"}"#, "mode must be validate or commit"), (r#"{"mode":"commit"}"#, "rows must be a list of objects"), (r#"{"mode":"commit","rows":[]}"#, "rows is empty")] {
            assert_eq!(send("POST", "products/import".into(), me, true, body).await.1["message"], says);
        }

        let (status, group) = send("POST", "categories".into(), me, true, r#"{"name":" Snacks ","nameTa":"நொறுக்கு"}"#).await;
        assert_eq!((status, &group["name"], &group["nameTa"]), (201, &"Snacks".into(), &"நொறுக்கு".into()));
        assert_eq!(send("POST", "categories".into(), me, true, r#"{"name":"Snacks"}"#).await.1["code"], "ALREADY_EXISTS");
        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[tokio::test]
    async fn reports_are_told_to_who_may_see_them_and_of_their_own_shop() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "Reports One", false).await, made(&db, "Reports Two", false).await);
        let branch: String = db.query_one("INSERT INTO core.branch (org_id, code, name, state_code, place_of_supply, invoice_prefix) VALUES ($1::text::uuid, 'AA', 'AA', '33', '33', 'AA') RETURNING id::text", &[&shop.org]).await.unwrap().get(0);
        for (amount, cancelled) in [("40.10", false), ("9.90", false), ("500", true)] {
            db.execute("INSERT INTO ledger.expense (org_id, id, branch_id, spent_on, category, amount, mode, cancelled_at, cancel_reason) VALUES ($1::text::uuid, uuidv7(), $2::text::uuid, (now() AT TIME ZONE 'Asia/Kolkata')::date, 'tea', $3::text::numeric, 'cash', CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN 'Twice' END)", &[&shop.org, &branch, &amount, &cancelled]).await.unwrap();
        }
        let app = router(parts(&api_of(shop.org.clone()).await));
        let send = async |method: &str, path: &str, org: Option<&str>, with: &[(&'static str, &'static str)]| {
            let mut request = Request::builder().method(method).uri(format!("/api/v1/{path}")).header("host", "one.webshopify.in");
            for (name, value) in org.map(|org| ("x-org-id", org)).into_iter().chain(with.iter().copied()) {
                request = request.header(name, value);
            }
            let (head, body) = app.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap().into_parts();
            (head.status.as_u16(), serde_json::from_slice::<serde_json::Value>(&body.collect().await.unwrap().to_bytes()).unwrap_or_default())
        };
        let (me, all, nowhere) = (Some(&*shop.org), &[("authorization", "Bearer sees all")][..], &[("cookie", "nowhere")][..]);
        for (method, path) in [("GET", "dashboard"), ("GET", "ledger/day-book"), ("GET", "ledger/profit"), ("POST", "ledger/profit/excel"), ("POST", "ledger/day-book/excel"), ("GET", "reports/gst"), ("POST", "reports/gst/excel")] {
            assert_eq!(send(method, path, None, all).await.0, 401, "{path}");
            // A shop that has run out may still read, and take its figures with it: the stand-in refuses it only what changes something.
            assert_eq!(send(method, path, me, all).await.0, 200, "{path}");
            if path.starts_with("reports") {
                assert_eq!(send(method, &format!("{path}?month=2099-01"), me, all).await.0, 400, "{path}");
                continue; // Of the whole shop, or of all branches somebody works at.
            }
            assert_eq!(send(method, &format!("{path}?branchId=x"), me, all).await.0, 400, "{path}");
            assert_eq!(send(method, &format!("{path}?branchId=00000000-0000-4000-8000-000000000000"), me, all).await.1["code"], "BRANCH_NOT_ALLOWED", "{path}");
        }
        // Each part of the first page only to who may see it.
        let parts_of = |page: &serde_json::Value| ["sales", "stock", "kadan", "orders", "complaints"].map(|part| !page[part].is_null());
        assert_eq!(parts_of(&send("GET", "dashboard", me, all).await.1), [true; 5]);
        assert_eq!(parts_of(&send("GET", "dashboard", me, &[]).await.1), [false; 5]);
        // What was cancelled is listed and not counted; another shop and another branch have none of it.
        let book = async |org, with| send("GET", "ledger/day-book", org, with).await.1;
        let mine = book(me, &[]).await;
        assert_eq!((mine["entries"].as_array().unwrap().len(), mine["byMode"][0]["out"].as_f64(), mine["month"][0]["amount"].as_f64()), (3, Some(50.0), Some(50.0)));
        for (org, with) in [(Some(&*other.org), &[][..]), (me, nowhere)] {
            let theirs = book(org, with).await;
            assert_eq!((theirs["entries"].as_array().unwrap().len(), theirs["month"].as_array().unwrap().len()), (0, 0));
        }
        assert_eq!(send("GET", "ledger/profit", me, &[]).await.1["now"]["profit"].as_f64(), Some(-50.0));
        assert_eq!(send("GET", "ledger/day-book?day=2099-01-01", me, &[]).await.0, 400);
        assert_eq!(send("GET", "ledger/profit?month=2026-13", me, &[]).await.0, 400);
        let taken: i64 = db.query_one("SELECT count(id) FROM core.audit_log WHERE org_id = $1::text::uuid AND action = 'exported'", &[&shop.org]).await.unwrap().get(0);
        assert_eq!(taken, 3);
        db.execute("DELETE FROM ledger.expense WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[tokio::test]
    async fn a_shop_that_takes_orders_says_who_it_is_and_hears_complaints() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "About One", true).await, made(&db, "About Two", true).await);
        let app = router(parts(&api_of(other.org.clone()).await));
        let (host, elsewhere) = (format!("{}.sites.test", shop.slug), format!("{}.sites.test", other.slug));
        let rice = product(&db, &shop.org, "Rice").await;
        db.execute("UPDATE catalogue.product SET online_visible = true WHERE id = $1::text::uuid", &[&rice]).await.unwrap();

        // What the owner wrote stays words, and is a link away from the site and from the order.
        let (status, _, page) = ask(&app, "GET", &host, "/en/about", "").await;
        assert!(status == 200 && !page.contains("<i>") && !page.contains("<script"));
        for told in ["Legal &#60;i&#62;", "1, Main Road", "mailto:shop@example.in", "10012345678901", "Anbu, Owner", "tel:9876500000", "Within 3 days.", "/en/complaint"] {
            assert!(page.contains(told), "{told}");
        }
        assert_eq!(office(&app, "POST", "/open", &shop.org, r#"{"open":true}"#).await.1["open"], true);
        assert!(ask(&app, "GET", &host, "/", "").await.2.contains("href=\"/en/about\""));
        assert!(ask(&app, "GET", &host, "/en/order", "").await.2.contains("href=\"/en/about\""));

        // With one of these gone no order is taken, whatever was opened before; and it cannot be opened again.
        for field in ["legalName", "address", "phone", "email", "officerName", "officerRole", "officerPhone", "returns"] {
            db.execute("UPDATE sites.site SET published = published - $2::text WHERE org_id = $1::text::uuid", &[&shop.org, &field]).await.unwrap();
            assert_eq!(ask(&app, "GET", &host, "/en/order", "").await.0, 404, "{field}");
            assert_eq!(office(&app, "GET", "", &shop.org, "").await.1["owed"], serde_json::json!([field]));
            assert_eq!(office(&app, "POST", "/open", &shop.org, r#"{"open":true}"#).await.1["code"], "SITE_ABOUT_MISSING", "{field}");
            db.execute("UPDATE sites.site SET published = draft WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        }
        assert_eq!(office(&app, "GET", "", &shop.org, "").await.1["owed"], serde_json::json!([]));

        // A complaint: what is missing is asked for, with what was written.
        let (status, _, page) = ask(&app, "GET", &host, "/en/complaint", "").await;
        assert_eq!(status, 200);
        let once = page.split("name=\"once\" value=\"").nth(1).unwrap()[..32].to_owned();
        let send = |more: &str| format!("once={once}&{more}");
        for (more, says) in [("message=&name=S&phone=9876543210", "Write what has happened"), ("message=Bad&order=x&name=S&phone=9876543210", "The number of the order"), ("message=Bad&name=&phone=9876543210", "Write your name"), ("message=Bad&name=S&phone=1", "ten digits")] {
            let (status, _, page) = ask(&app, "POST", &host, "/en/complaint", &send(more)).await;
            assert!(status == 400 && page.contains(says) && page.contains(&once), "{more}");
        }
        let kept = async || db.query_one("SELECT count(*) FROM sites.complaint WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap().get::<_, i64>(0);
        assert_eq!(ask(&app, "POST", &host, "/en/complaint", &send("message=Bad&name=S&phone=9876543210&website=x")).await.0, 303);
        assert_eq!(kept().await, 0);
        let whole = send("message=Rice+%3Cb%3E%0Awas+wet&order=7&name=Selvi&phone=98765+43210");
        let (a, b) = tokio::join!(ask(&app, "POST", &host, "/en/complaint", &whole), ask(&app, "POST", &host, "/en/complaint", &whole));
        assert_eq!((a.0, b.0, kept().await), (303, 303, 1));
        let at = a.1["location"].to_str().unwrap().to_owned();
        // Its number and a copy of it, for whoever has the address; not who wrote it, and not at another shop's.
        let (_, _, page) = ask(&app, "GET", &host, &at, "").await;
        assert!(page.contains("Complaint 1") && page.contains("Rice &#60;b&#62;\nwas wet") && page.contains("Order 7") && page.contains("Sent"));
        assert!(!page.contains("Selvi") && !page.contains("98765"));
        assert_eq!(ask(&app, "GET", &elsewhere, &at, "").await.0, 404);

        // The shop's side.
        let desk = async |method: &str, path: &str, org: &str, body: &str| {
            let request = Request::builder().method(method).uri(format!("/api/v1/site/complaints{path}")).header("host", "one.webshopify.in").header("x-org-id", org).header("content-type", "application/json");
            let (head, body) = app.clone().oneshot(request.body(Body::from(body.to_owned())).unwrap()).await.unwrap().into_parts();
            (head.status.as_u16(), serde_json::from_slice::<serde_json::Value>(&body.collect().await.unwrap().to_bytes()).unwrap_or_default())
        };
        let (_, all) = desk("GET", "", &shop.org, "").await;
        let c = &all["complaints"][0];
        assert_eq!((c["name"].as_str(), c["order"].as_i64(), c["late"].as_bool(), c["seenAt"].is_null()), (Some("Selvi"), Some(7), Some(false), true));
        let id = c["id"].as_str().unwrap().to_owned();
        assert_eq!(desk("GET", "", &other.org, "").await.1["complaints"].as_array().unwrap().len(), 0);
        assert_eq!(desk("POST", &format!("/{id}/seen"), &other.org, "").await.1["code"], "ACCOUNT_READ_ONLY");
        db.execute("UPDATE sites.complaint SET created_at = now() - interval '49 hours' WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        assert_eq!(desk("GET", "", &shop.org, "").await.1["complaints"][0]["late"], true);
        assert_eq!(desk("POST", &format!("/{id}/seen"), &shop.org, "").await.1["complaints"][0]["late"], false);
        assert!(ask(&app, "GET", &host, &at, "").await.2.contains("Seen by the shop"));
        assert_eq!(desk("POST", &format!("/{id}/answer"), &shop.org, r#"{"answer":" "}"#).await.0, 400);
        assert_eq!(desk("POST", &format!("/{id}/answer"), &shop.org, r#"{"answer":"New rice is waiting for you."}"#).await.1["complaints"].as_array().unwrap().len(), 0);
        assert_eq!(desk("POST", &format!("/{id}/answer"), &shop.org, r#"{"answer":"Again"}"#).await.1["code"], "COMPLAINT_ANSWERED");
        assert!(ask(&app, "GET", &host, &at, "").await.2.contains("New rice is waiting for you."));

        // Forgotten 180 days after the answer, and not before.
        let named = async || db.query_one("SELECT name IS NOT NULL AND message IS NOT NULL FROM sites.complaint WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap().get::<_, bool>(0);
        for (days, still) in [("179", true), ("181", false)] {
            db.execute("UPDATE sites.complaint SET closed_at = now() - make_interval(days => $2::text::int) WHERE org_id = $1::text::uuid", &[&shop.org, &days]).await.unwrap();
            db.query_one("SELECT sites.forget_complaints()", &[]).await.unwrap();
            assert_eq!(named().await, still, "{days}");
        }
        // Three open ones from one number, and no more.
        for n in 0..4 {
            let (_, _, page) = ask(&app, "GET", &host, "/en/complaint", "").await;
            let once = &page.split("name=\"once\" value=\"").nth(1).unwrap()[..32];
            assert_eq!(ask(&app, "POST", &host, "/en/complaint", &format!("once={once}&message=Bad&name=S&phone=9876543210")).await.0, if n < 3 { 303 } else { 400 }, "{n}");
        }
        // Who has named nobody to hear complaints, takes none.
        db.execute("UPDATE sites.site SET published = published - 'officerName' WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        assert_eq!((ask(&app, "GET", &host, "/en/complaint", "").await.0, ask(&app, "GET", &host, "/en/about", "").await.0), (404, 200));
        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    /// The functions of the database by which stock is written (migration 0037, ADR-062), as the application's role.
    #[tokio::test]
    async fn stock_is_written_by_one_function_and_only_in_the_shop_it_is_for() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "Post One", false).await, made(&db, "Post Two", false).await);
        let id = async |of: &str, with: &[&(dyn tokio_postgres::types::ToSql + Sync)]| db.query_one(of, with).await.unwrap().get::<_, String>(0);
        let mut places = vec![];
        for s in [&shop, &other] {
            let branch = id("INSERT INTO core.branch (org_id, code, name, state_code, place_of_supply, invoice_prefix) VALUES ($1::text::uuid, 'AA', 'AA', '33', '33', 'AA') RETURNING id::text", &[&s.org]).await;
            let place = id("INSERT INTO inventory.location (org_id, branch_id, name, type, is_default) VALUES ($1::text::uuid, $2::text::uuid, 'Floor', 'floor', true) RETURNING id::text", &[&s.org, &branch]).await;
            let item = id("SELECT id::text FROM catalogue.variant WHERE product_id = $1::text::uuid", &[&product(&db, &s.org, "Milk").await]).await;
            places.push((branch, place, item));
        }
        let (ours, theirs) = (places[0].clone(), places[1].clone());
        let batch = id("INSERT INTO inventory.batch (org_id, variant_id, batch_no, cost_price) VALUES ($1::text::uuid, $2::text::uuid, 'B1', 39.5) RETURNING id::text", &[&shop.org, &ours.2]).await;
        let pool = db::pool(&std::env::var("DATABASE_URL").unwrap()).unwrap();
        const POST: &str = "SELECT (p.on_hand * 1000)::int8, (p.batch_on_hand * 1000)::int8, p.movement_id::text
            FROM inventory.post($1::text::uuid, $2::text::uuid, $3::text::uuid, $4::text::uuid, $5::text::numeric, (SELECT id FROM catalogue.unit WHERE code = 'KG' AND org_id IS NULL), 'adjustment', 'manual', NULL, NULL, $6::text::numeric, NULL, NULL) p";
        let post = async |org: &str, at: (&str, &str, &str), batch: Option<&str>, delta: &str, cost: Option<&str>| {
            let mut client = pool.get().await.unwrap();
            let tx = db::begin(&mut client, org, "").await.unwrap();
            let told = tx.query_one(POST, &[&at.0, &at.1, &at.2, &batch, &delta, &cost]).await.map_err(|e| e.as_db_error().map_or(String::new(), |e| e.message().to_owned()))?;
            let cost = tx.query_one("SELECT (cost_price * 100)::int8 FROM inventory.stock_movement WHERE id = $1::text::uuid", &[&told.get::<_, String>(2)]).await.unwrap().get::<_, Option<i64>>(0);
            tx.commit().await.unwrap();
            Ok::<_, String>((told.get::<_, i64>(0), told.get::<_, Option<i64>>(1), cost))
        };
        let here = (&*ours.0, &*ours.1, &*ours.2);
        // What it cost: as said, or the batch's, or the item's.
        assert_eq!(post(&shop.org, here, None, "2.5", None).await, Ok((2_500, None, Some(4_137))));
        assert_eq!(post(&shop.org, here, Some(&batch), "4", None).await, Ok((6_500, Some(4_000), Some(3_950))));
        assert_eq!(post(&shop.org, here, Some(&batch), "-5.125", Some("40")).await, Ok((1_375, Some(-1_125), Some(4_000))));
        // A place or an item of another shop, or a place of another branch; and nobody's shop.
        for at in [(here.0, &*theirs.1, here.2), (&*theirs.0, &*theirs.1, here.2), (&*theirs.0, here.1, here.2)] {
            assert_eq!(post(&shop.org, at, None, "1", None).await, Err("no such place at this branch of this shop".into()));
        }
        assert_eq!(post(&shop.org, (here.0, here.1, &theirs.2), None, "1", None).await, Err("no such item in this shop".into()));
        assert_eq!(post("", here, None, "1", None).await, Err("no such place at this branch of this shop".into()));
        // Held: one that never moved is given a zero, and nothing of another shop is.
        let hold = async |items: Vec<&str>| {
            let mut client = pool.get().await.unwrap();
            let tx = db::begin(&mut client, &shop.org, "").await.unwrap();
            tx.query("SELECT (qty * 1000)::int8 FROM inventory.hold($1::text::uuid, $2::text[]::uuid[])", &[&ours.1, &items]).await.map(|rows| rows.iter().map(|r| r.get::<_, i64>(0)).collect::<Vec<_>>()).map_err(|_| ())
        };
        let fresh = id("SELECT id::text FROM catalogue.variant WHERE product_id = $1::text::uuid", &[&product(&db, &shop.org, "Tea").await]).await;
        let mut held = hold(vec![&ours.2, &fresh, &ours.2]).await.unwrap();
        held.sort_unstable();
        assert_eq!(held, [0, 1_375]);
        assert_eq!(hold(vec![&ours.2, &theirs.2]).await, Err(()));
        // The ledger and the figure agree, and the other shop has nothing.
        let ledger = async |org: &str| db.query_one("SELECT count(*), coalesce(sum(qty_delta) * 1000, 0)::int8 FROM inventory.stock_movement WHERE org_id = $1::text::uuid", &[&org]).await.map(|r| (r.get::<_, i64>(0), r.get::<_, i64>(1))).unwrap();
        assert_eq!((ledger(&shop.org).await, ledger(&other.org).await), ((3, 1_375), (0, 0)));
        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[tokio::test]
    async fn a_member_reads_the_stock_of_their_own_branches_and_its_cost_only_where_they_may() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "Stock One", false).await, made(&db, "Stock Two", false).await);
        let id = async |of: &str, with: &[&(dyn tokio_postgres::types::ToSql + Sync)]| db.query_one(of, with).await.unwrap().get::<_, String>(0);
        let product_id = product(&db, &shop.org, "Milk").await;
        let milk = id("UPDATE catalogue.variant SET reorder_level = 8 WHERE product_id = $1::text::uuid RETURNING id::text", &[&product_id]).await;
        let theirs = id("SELECT id::text FROM catalogue.variant WHERE product_id = $1::text::uuid", &[&product(&db, &other.org, "Milk").await]).await;
        // Two branches: 9 in the first, of which 4 are in a batch past its date and 3 in one near it; 2 too few in the second.
        let mut branches = vec![];
        for (prefix, on) in [("AA", "9"), ("BB", "-2")] {
            let branch = id("INSERT INTO core.branch (org_id, code, name, state_code, place_of_supply, invoice_prefix) VALUES ($1::text::uuid, $2, $2, '33', '33', $2) RETURNING id::text", &[&shop.org, &prefix]).await;
            let place = id("INSERT INTO inventory.location (org_id, branch_id, name, type, is_default) VALUES ($1::text::uuid, $2::text::uuid, 'Floor', 'floor', true) RETURNING id::text", &[&shop.org, &branch]).await;
            db.execute("INSERT INTO inventory.stock_snapshot (org_id, location_id, variant_id, qty_on_hand) VALUES ($1::text::uuid, $2::text::uuid, $3::text::uuid, $4::text::numeric)", &[&shop.org, &place, &milk, &on]).await.unwrap();
            branches.push((branch, place));
        }
        for (no, days, on) in [("OLD", -1, "4"), ("NEAR", 5, "3")] {
            let batch = id("INSERT INTO inventory.batch (org_id, variant_id, batch_no, expiry_date, cost_price) VALUES ($1::text::uuid, $2::text::uuid, $3, (now() AT TIME ZONE 'Asia/Kolkata')::date + $4::int, 37.43) RETURNING id::text", &[&shop.org, &milk, &no, &days]).await;
            db.execute("INSERT INTO inventory.batch_stock (org_id, location_id, variant_id, batch_id, qty_on_hand) VALUES ($1::text::uuid, $2::text::uuid, $3::text::uuid, $4::text::uuid, $5::text::numeric)", &[&shop.org, &branches[0].1, &milk, &batch, &on]).await.unwrap();
        }
        db.execute("INSERT INTO inventory.stock_movement (org_id, branch_id, location_id, variant_id, qty_delta, unit_id, reason) SELECT $1::text::uuid, $2::text::uuid, $3::text::uuid, $4::text::uuid, 9, id, 'opening' FROM catalogue.unit WHERE code = 'KG' AND org_id IS NULL", &[&shop.org, &branches[0].0, &branches[0].1, &milk]).await.unwrap();
        let app = router(parts(&api_of(String::new()).await));
        let read = async |path: String, org: Option<&str>, with: &[(&'static str, &'static str)]| {
            let mut request = Request::builder().uri(format!("/api/v1/inventory/{path}")).header("host", "one.webshopify.in");
            for (name, value) in org.map(|org| ("x-org-id", org)).into_iter().chain(with.iter().copied()) {
                request = request.header(name, value);
            }
            let (head, body) = app.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap().into_parts();
            (head.status.as_u16(), serde_json::from_slice::<serde_json::Value>(&body.collect().await.unwrap().to_bytes()).unwrap_or_default())
        };
        let (me, costs) = (Some(&*shop.org), &[("authorization", "Bearer sees costs")][..]);
        let (first, second) = (&branches[0].0, &branches[1].0);
        let roads = ["levels".to_owned(), "low-stock".into(), "exceptions".into(), format!("movements?variantId={milk}"), format!("batches?variantId={milk}"), "expiry".into()];
        for road in &roads {
            assert_eq!(read(road.clone(), None, costs).await.0, 401, "{road}");
            assert_eq!(read(road.clone(), me, costs).await.0, 200, "{road}");
            let at = |branch: &str| format!("{road}{}branchId={branch}", if road.contains('?') { "&" } else { "?" });
            assert_eq!(read(at("x"), me, costs).await.0, 400, "{road}");
            assert_eq!(read(at("00000000-0000-4000-8000-000000000000"), me, costs).await.1["code"], "BRANCH_NOT_ALLOWED", "{road}");
        }

        // By branch and altogether; somebody who works nowhere sees none of it.
        let on = async |path: String, with| read(path, me, with).await.1.pointer("/0/onHand").and_then(serde_json::Value::as_f64);
        assert_eq!([on("levels".into(), &[]).await, on(format!("levels?branchId={first}"), &[]).await, on(format!("levels?branchId={second}"), &[]).await], [Some(7.0), Some(9.0), Some(-2.0)]);
        let nowhere = &[("cookie", "nowhere")][..];
        assert_eq!(on("levels".into(), nowhere).await, Some(0.0));
        for path in [format!("movements?variantId={milk}"), "exceptions".into()] {
            assert_eq!(read(path, me, nowhere).await.1, serde_json::json!([]));
        }
        assert_eq!(read("expiry".into(), me, nowhere).await.1["rows"], serde_json::json!([]));
        assert_eq!(read(format!("batches?variantId={milk}"), me, nowhere).await.1["batches"], serde_json::json!([]));
        let level = read(format!("levels?q=milk&branchId={first}"), me, &[]).await.1[0].clone();
        assert_eq!([&level["expiredOnHand"], &level["expiringOnHand"], &level["batches"], &level["low"]].map(|v| v.to_string()), ["4.0", "3.0", "2", "false"]);
        for (path, rows) in [("low-stock".to_owned(), 1), (format!("low-stock?branchId={first}"), 0), ("exceptions".into(), 0), (format!("exceptions?branchId={second}"), 1), ("levels?q=%5C".into(), 0)] {
            assert_eq!(read(path.clone(), me, &[]).await.1.as_array().unwrap().len(), rows, "{path}");
        }
        assert_eq!(read(format!("movements?variantId={milk}"), me, &[]).await.1[0]["qtyText"], "+9");

        // What has expired is told of and never suggested; the rest comes from what has no batch, and then is short.
        let view = read(format!("batches?variantId={milk}&branchId={first}&qty=6"), me, costs).await.1;
        assert_eq!([&view["plan"]["take"][0]["batchNo"], &view["plan"]["expired"][0]["batchNo"], &view["batches"][0]["costPrice"]], [&serde_json::json!("NEAR"), &serde_json::json!("OLD"), &serde_json::json!(37.43)]);
        assert_eq!([&view["plan"]["fromWithoutBatch"], &view["plan"]["short"]].map(|v| v.as_f64()), [Some(2.0), Some(1.0)]);
        assert_eq!(read(format!("batches?variantId={milk}&qty=0"), me, costs).await.0, 400);
        let list = read("expiry".into(), me, costs).await.1;
        assert_eq!([&list["expired"]["value"], &list["expiring"]["value"]].map(|v| v.as_f64()), [Some(149.72), Some(112.29)]);
        // Who may not see a cost, sees none, nor what it could be worked back from.
        for path in ["expiry".to_owned(), format!("batches?variantId={milk}&qty=6")] {
            let bare = read(path, me, &[]).await.1.to_string();
            assert!(["37.43", "149.72", "112.29", "\"unvalued\":0"].iter().all(|told| !bare.contains(told)), "{bare}");
        }
        assert_eq!(read("expiry?withinDays=4".into(), me, &[]).await.1["rows"].as_array().unwrap().len(), 1);
        assert_eq!(read("expiry?withinDays=731".into(), me, &[]).await.0, 400);
        // Another shop's item is not there.
        assert_eq!(read(format!("batches?variantId={theirs}"), me, costs).await.1["code"], "PRODUCT_NOT_FOUND");
        assert_eq!(read(format!("movements?variantId={theirs}"), me, costs).await.1, serde_json::json!([]));
        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[tokio::test]
    async fn an_item_has_several_pictures_in_an_order() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "Gallery One", true).await, made(&db, "Gallery Two", false).await);
        let (rice, dal) = (product(&db, &shop.org, "Rice").await, product(&db, &shop.org, "Dal").await);
        let app = router(parts(&api_of(other.org.clone()).await));
        // One white pixel.
        let pixel = BASE64_STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==").unwrap();
        let me = Some(&*shop.org);
        let keys = |v: &serde_json::Value| v["pictures"].as_array().unwrap().iter().map(|p| p["key"].as_str().unwrap().to_owned()).collect::<Vec<_>>();

        // Who may not, hears it from the API; who asks for another shop's item, finds none.
        assert_eq!(send(&app, "GET", &rice, None, vec![]).await.0, 401);
        assert_eq!(send(&app, "POST", &rice, None, pixel.clone()).await.0, 401);
        assert_eq!(send(&app, "POST", &rice, Some(&other.org), pixel.clone()).await.1["code"], "ACCOUNT_READ_ONLY");
        assert_eq!(send(&app, "GET", &rice, Some(&other.org), vec![]).await.1["code"], "PRODUCT_NOT_FOUND");
        assert_eq!(send(&app, "GET", "nothing", me, vec![]).await.0, 404);
        assert_eq!(send(&app, "POST", &rice, me, b"<svg>".to_vec()).await.1["code"], "PICTURE_UNKNOWN");
        assert_eq!(send(&app, "POST", &rice, me, vec![0; 2 * 1024 * 1024 + 1]).await.0, 413);
        assert_eq!(send(&app, "GET", &rice, me, vec![]).await, (200, serde_json::json!({ "pictures": [] })));

        // Six at once: five are kept, each in a place of its own.
        let all = tokio::join!(send(&app, "POST", &rice, me, pixel.clone()), send(&app, "POST", &rice, me, pixel.clone()), send(&app, "POST", &rice, me, pixel.clone()), send(&app, "POST", &rice, me, pixel.clone()), send(&app, "POST", &rice, me, pixel.clone()), send(&app, "POST", &rice, me, pixel.clone()));
        let mut said = [all.0.0, all.1.0, all.2.0, all.3.0, all.4.0, all.5.0];
        said.sort_unstable();
        assert_eq!(said, [200, 200, 200, 200, 200, 409]);
        let (_, before) = send(&app, "GET", &rice, me, vec![]).await;
        let k = keys(&before);
        assert_eq!(k.len(), 5);
        assert!(before["pictures"][0]["picture"].as_str().unwrap().starts_with("data:image/webp;base64,"));

        // Put first, and taken away: the others keep their order and close the gap.
        let (_, now) = send(&app, "POST", &format!("{rice}/{}/first", k[3]), me, vec![]).await;
        assert_eq!(keys(&now), [&k[3], &k[0], &k[1], &k[2], &k[4]].map(String::clone));
        let (_, now) = send(&app, "DELETE", &format!("{rice}/{}", k[0]), me, vec![]).await;
        assert_eq!(keys(&now), [&k[3], &k[1], &k[2], &k[4]].map(String::clone));
        let places: Vec<i16> = db.query("SELECT position FROM sites.picture WHERE product_id = $1::text::uuid ORDER BY 1", &[&rice]).await.unwrap().iter().map(|r| r.get(0)).collect();
        assert_eq!(places, [0, 1, 2, 3]);
        // By the name of another item, or of a picture that is gone, nothing happens.
        assert_eq!(send(&app, "DELETE", &format!("{dal}/{}", k[1]), me, vec![]).await.0, 404);
        assert_eq!(send(&app, "POST", &format!("{rice}/{}/first", k[0]), me, vec![]).await.0, 404);
        assert_eq!(db.query_one("SELECT count(*) FROM core.audit_log WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap().get::<_, i64>(0), 7);

        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[tokio::test]
    async fn an_owner_writes_a_website_and_a_visitor_reads_it() {
        let Some(db) = owner().await else { return };
        let (shop, other, ended) = (made(&db, "Site One", false).await, made(&db, "Site Two", false).await, made(&db, "Site Three", true).await);
        let none = serde_json::Value::Null;
        db.execute("DELETE FROM sites.address WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        db.execute("DELETE FROM sites.site WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        let (rice, smoke) = (product(&db, &shop.org, "Rice").await, product(&db, &shop.org, "Beedi").await);
        let app = router(parts(&api_of(ended.org.clone()).await));
        let me = Some(&*shop.org);

        // Before anything is saved: what the shop has told already, and no number made public.
        assert_eq!(own(&app, "GET", "", None, none.clone()).await.0, 401);
        let (_, first) = own(&app, "GET", "", me, none.clone()).await;
        assert_eq!((&first["saved"], &first["slug"], &first["details"]["name"], &first["details"]["phone"], &first["items"]), (&false.into(), &"site-one".into(), &"Site One".into(), &none, &serde_json::json!({ "shown": 0, "all": 2, "keptOff": 1 })));
        assert_eq!(own(&app, "POST", "/publish", me, none.clone()).await.1["code"], "SITE_NOT_READY");

        // Items: one that the law keeps off is refused by itself, and left out of all; another shop's are not there.
        assert_eq!(own(&app, "PUT", "/items", me, serde_json::json!({ "shown": true, "ids": [rice, smoke] })).await.1["reason"], "tobacco");
        assert_eq!(own(&app, "PUT", "/items", Some(&other.org), serde_json::json!({ "shown": true, "ids": [rice] })).await.1["shown"], 0);
        assert_eq!(own(&app, "PUT", "/items", me, serde_json::json!({ "shown": true, "all": true })).await.1["shown"], 1);
        let (_, listed) = own(&app, "GET", "/items?q=b", me, none.clone()).await;
        assert_eq!((listed["items"].as_array().unwrap().len(), &listed["items"][0]["keptOff"]), (1, &"tobacco".into()));
        assert_eq!(own(&app, "GET", "/items?q=%25", me, none.clone()).await.1["items"].as_array().unwrap().len(), 0);

        // Each field that is wrong is named. Saved is not published.
        let mut details = first["details"].clone();
        details["name"] = " ".into();
        let (status, wrong) = own(&app, "PUT", "", me, serde_json::json!({ "slug": "www", "details": details })).await;
        assert_eq!((status, &wrong["errors"][0]["field"], &wrong["errors"][1]["field"]), (400, &"name".into(), &"slug".into()));
        let evil = "\"><script>alert(1)</script>";
        details = first["details"].clone();
        for field in ["name", "nameTa", "about", "addressTa", "hoursNote"] {
            details[field] = evil.into();
        }
        assert_eq!(own(&app, "PUT", "", me, serde_json::json!({ "slug": shop.slug, "details": details })).await.0, 200);
        // Nobody could reach the shop.
        assert_eq!(own(&app, "POST", "/publish", me, none.clone()).await.1["code"], "SITE_NO_CONTACT");
        details["phone"] = "0452 234 5678".into();
        own(&app, "PUT", "", me, serde_json::json!({ "slug": shop.slug, "details": details })).await;
        assert_eq!(own(&app, "POST", "/publish", me, none.clone()).await.0, 200);
        let host = format!("{}.sites.test", shop.slug);
        for path in ["/", "/en", "/ta"] {
            let (_, _, page) = ask(&app, "GET", &host, path, "").await;
            assert_eq!((path, page.matches("<script").count() <= 1, page.contains("<script>alert")), (path, true, false));
        }
        details["name"] = "Murugan".into();
        details["phone"] = "0452 234 5678".into();
        for field in ["nameTa", "about", "addressTa", "hoursNote"] {
            details[field] = none.clone();
        }
        let (_, saved) = own(&app, "PUT", "", me, serde_json::json!({ "slug": shop.slug, "details": details })).await;
        assert_eq!(saved["changed"], true);
        assert!(!ask(&app, "GET", &host, "/", "").await.2.contains("Murugan"));
        assert_eq!(own(&app, "PUT", "", Some(&other.org), serde_json::json!({ "slug": shop.slug, "details": details })).await.1["code"], "SITE_ADDRESS_TAKEN");
        assert_eq!(own(&app, "PUT", "", me, serde_json::json!({ "slug": "another-one-x", "details": details })).await.1["code"], "SITE_ADDRESS_STAYS");
        assert_eq!(own(&app, "POST", "/publish", me, none.clone()).await.1["changed"], false);

        // What a visitor gets, and what they do not.
        let (status, headers, page) = ask(&app, "GET", &host, "/", "").await;
        assert_eq!((status, headers["cache-control"].to_str().unwrap(), headers["content-type"].to_str().unwrap()), (200, "public, max-age=60", "text/html; charset=utf-8"));
        assert!(page.contains("<h1>Murugan</h1>") && page.contains("Rice") && page.contains("₹60 / ") && page.contains("noindex") && page.contains("canonical"));
        for hidden in ["Beedi", "41.37", "SKU-", &*shop.org, &*rice] {
            assert!(!page.contains(hidden), "{hidden}");
        }
        let style = page.split("<style>").nth(1).unwrap().split("</style>").next().unwrap();
        let named = BASE64_STANDARD.encode(<sha2::Sha256 as sha2::Digest>::digest(style));
        assert!(headers["content-security-policy"].to_str().unwrap().contains(&named) && !headers["content-security-policy"].to_str().unwrap().contains("unsafe"));
        assert!(ask(&app, "GET", &host, "/sitemap.xml", "").await.2.contains(&format!("https://{host}/")));
        // Under a shop's host there is nothing of the application, and under the application's nothing of a shop.
        for (h, p) in [(&*host, "/none"), (&*host, "/api/v1/site"), (&*host, "/api/v1/site/orders"), (&*host, "/health"), (&*host, "/health/ready"), ("sites.test", "/health"), ("nobody.sites.test", "/"), ("one.webshopify.in", "/"), ("localhost", "/robots.txt")] {
            let (status, _, body) = ask(&app, "GET", h, p, "").await;
            assert_eq!((h, p, status, body.contains("There is no website")), (h, p, 404, true));
        }

        // Pictures: made small, in the preview carried, on the page by address, and gone with what they belong to.
        let pixel = BASE64_STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==").unwrap();
        let (_, laid) = send(&app, "POST", &rice, me, pixel.clone()).await;
        let key = laid["pictures"][0]["key"].as_str().unwrap().to_owned();
        send(&app, "POST", &rice, me, pixel.clone()).await;
        let put = Request::builder().method("PUT").uri("/api/v1/site/picture").header("x-org-id", &shop.org).header("content-type", "image/png").body(Body::from(pixel)).unwrap();
        assert_eq!(app.clone().oneshot(put).await.unwrap().status(), 200);
        let (_, preview) = own(&app, "GET", "/preview?lang=ta", me, none.clone()).await;
        assert!(preview["html"].as_str().unwrap().matches("src=\"data:image/webp").count() == 2 && !preview["html"].as_str().unwrap().contains("/p/"));
        let (_, _, page) = ask(&app, "GET", &host, "/", "").await;
        assert!(page.contains(&format!("<a class=\"own\" href=\"/ta/item/{key}\">")) && page.contains("og:image"));
        let seen = app.clone().oneshot(Request::builder().uri(format!("/p/{key}-l.webp")).header("host", &host).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!((seen.status().as_u16(), seen.headers()["content-type"].to_str().unwrap(), seen.headers()["cache-control"].to_str().unwrap()), (200, "image/webp", "public, max-age=86400, immutable"));
        let (status, _, one) = ask(&app, "GET", &host, &format!("/ta/item/{key}"), "").await;
        assert!(status == 200 && one.matches("-s.webp\"").count() == 2 && one.contains("₹60 / கிலோ"));
        for p in [format!("/p/{key}-x.webp"), format!("/p/{}-s.webp", "0".repeat(32)), format!("/hi/item/{key}"), "/en/item/short".into()] {
            assert_eq!((&p, ask(&app, "GET", &host, &p, "").await.0), (&p, 404));
        }
        db.execute("UPDATE catalogue.product SET name = 'Cigars' WHERE id = $1::text::uuid", &[&rice]).await.unwrap();
        for p in [format!("/p/{key}-s.webp"), format!("/en/item/{key}")] {
            assert_eq!((&p, ask(&app, "GET", &host, &p, "").await.0), (&p, 404));
        }

        // A demo's site closes with it. A paid shop's stays, and may be listed. A read-only account can still take it down.
        let there = format!("{}.sites.test", ended.slug);
        assert_eq!(ask(&app, "GET", &there, "/", "").await.0, 200);
        account(&db, &ended.org, "demo", -1).await;
        assert_eq!(ask(&app, "GET", &there, "/", "").await.0, 404);
        account(&db, &ended.org, "paid", -1).await;
        let (status, _, page) = ask(&app, "GET", &there, "/", "").await;
        assert!(status == 200 && !page.contains("noindex"));
        assert_eq!(own(&app, "POST", "/publish", Some(&ended.org), none.clone()).await.1["code"], "ACCOUNT_READ_ONLY");
        assert_eq!(own(&app, "POST", "/unpublish", Some(&ended.org), none.clone()).await.1["publishedAt"], none);
        assert_eq!(ask(&app, "GET", &there, "/", "").await.0, 404);
        // Taken down by the platform: no way to publish around it.
        db.execute("UPDATE sites.site SET blocked_at = now(), blocked_reason = 'x' WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        assert_eq!((ask(&app, "GET", &host, "/", "").await.0, own(&app, "POST", "/publish", me, none.clone()).await.1["code"].as_str()), (404, Some("SITE_BLOCKED")));
        for s in [&shop, &other, &ended] {
            gone(&db, s).await;
        }
    }

    async fn ask(app: &Router, method: &str, host: &str, path: &str, body: &str) -> (u16, HeaderMap, String) {
        let request = Request::builder().method(method).uri(path).header("host", host).header("content-type", "application/x-www-form-urlencoded").body(Body::from(body.to_owned())).unwrap();
        let answer = app.clone().oneshot(request).await.unwrap();
        let (head, body) = answer.into_parts();
        (head.status.as_u16(), head.headers, String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap())
    }

    #[tokio::test]
    async fn a_visitor_reports_a_site_and_the_platform_closes_it() {
        let Some(mut db) = owner().await else { return };
        let (shop, quiet) = (made(&db, "Engine <One>", true).await, made(&db, "Engine Two", false).await);
        let app = app();
        let host = format!("{}.sites.test", shop.slug);

        // The page: of this shop, in both languages, what the shop wrote as words, nothing that runs.
        let (status, headers, page) = ask(&app, "GET", &host, "/en/report", "").await;
        assert_eq!(status, 200);
        assert!(page.contains("Engine &#60;One&#62;") && page.contains("<html lang=\"en\">") && !page.contains("<script"));
        let policy = headers["content-security-policy"].to_str().unwrap();
        assert!(policy.contains("default-src 'none'") && policy.contains("form-action 'self'") && !policy.contains("unsafe"));
        assert_eq!(headers["cache-control"], "no-store");
        assert!(ask(&app, "GET", &host, "/ta/report", "").await.2.contains("&#60;b&#62;முருகன்"));
        // No such shop, one that is not published, another host, another address: one answer.
        for (h, p) in [("nobody.sites.test", "/en/report"), (&*format!("{}.sites.test", quiet.slug), "/en/report"), ("one.webshopify.in", "/en/report"), (&*host, "/hi/report"), (&*host, "/en/reports")] {
            let (status, _, page) = ask(&app, "GET", h, p, "").await;
            assert_eq!((h, p, status, page.contains("There is no website")), (h, p, 404, true));
        }

        // What is missing is said, and what was written is not lost.
        let (status, _, page) = ask(&app, "POST", &host, "/en/report", "reason=other&contact=me%40example.in").await;
        assert!(status == 400 && page.contains("Please write what is wrong") && page.contains("value=\"me@example.in\"") && page.contains("value=\"other\" required checked"));
        assert!(ask(&app, "POST", &host, "/en/report", "reason=nothing&message=x").await.2.contains("Choose a reason"));
        assert!(ask(&app, "POST", &host, "/en/report", &format!("reason=false&message={}", "x".repeat(1001))).await.2.contains("Too long"));
        assert_eq!(ask(&app, "POST", &host, "/en/report", &"x".repeat(17_000)).await.0, 413);

        // One that is kept, with its marks made harmless, and one of a program that filled in the hidden field.
        let (status, headers, _) = ask(&app, "POST", &host, "/ta/report", "reason=picture&message=%E0%AE%8E%E0%AE%A9%E0%AF%8D%1B%5B2J%0D%0Ano&contact=98765+43210").await;
        assert_eq!((status, headers["location"].to_str().unwrap()), (303, "/ta/report/sent"));
        assert_eq!(ask(&app, "POST", &host, "/en/report", "reason=false&website=x").await.0, 303);
        assert_eq!(ask(&app, "GET", &host, "/ta/report/sent", "").await.0, 200);
        let rows = db.query("SELECT number, reason, message, contact, lang FROM sites.report WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].get::<_, &str>(1), rows[0].get::<_, &str>(2), rows[0].get::<_, &str>(3), rows[0].get::<_, &str>(4)), ("picture", "என் [2J\nno", "98765 43210", "ta"));

        // The application's role cannot read what was written, nor close or open a site.
        let pool = db::pool(&std::env::var("DATABASE_URL").unwrap()).unwrap();
        for forbidden in ["SELECT message FROM sites.report", "SELECT contact FROM sites.report", "DELETE FROM sites.report", "UPDATE sites.site SET blocked_at = now(), blocked_reason = 'x'", "INSERT INTO sites.site (org_id, draft, blocked_at) SELECT org_id, draft, now() FROM sites.site"] {
            let mut client = pool.get().await.unwrap();
            let tx = db::begin(&mut client, &shop.org, "").await.unwrap();
            assert_eq!((forbidden, tx.execute(forbidden, &[]).await.unwrap_err().code().unwrap().code()), (forbidden, "42501"));
        }
        // Nor does it see that another shop was reported.
        {
            let mut client = pool.get().await.unwrap();
            let tx = db::begin(&mut client, &quiet.org, "").await.unwrap();
            assert_eq!(tx.query_one("SELECT count(org_id) FROM sites.report", &[]).await.unwrap().get::<_, i64>(0), 0);
        }

        // Enough is enough, and the sender is not told.
        db.execute("INSERT INTO sites.report (org_id, slug, lang, reason) SELECT $1::text::uuid, $2, 'en', 'false' FROM generate_series(1, 60)", &[&shop.org, &shop.slug]).await.unwrap();
        assert_eq!(ask(&app, "POST", &host, "/en/report", "reason=false").await.0, 303);
        assert_eq!(db.query_one("SELECT count(*) FROM sites.report WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap().get::<_, i64>(0), 61);

        // Looked at, nothing to do: who reported is forgotten.
        let number: i64 = rows[0].get(0);
        operator::done(&db, number, "a picture of the shop itself").await.unwrap();
        assert!(operator::done(&db, number, "").await.is_err());
        assert!(db.query_one("SELECT contact IS NULL AND handled_at IS NOT NULL FROM sites.report WHERE number = $1", &[&number]).await.unwrap().get::<_, bool>(0));

        // Closed: nothing there any more, every report dealt with, and the shop can read why.
        assert!(operator::close(&mut db, &shop.slug, "no").await.is_err());
        assert!(operator::close(&mut db, "nobody-at-all", "a good reason").await.is_err());
        operator::close(&mut db, &shop.slug, "Pictures of other people").await.unwrap();
        assert!(operator::close(&mut db, &shop.slug, "Pictures of other people").await.is_err());
        assert_eq!(ask(&app, "GET", &host, "/en/report", "").await.0, 404);
        assert_eq!(db.query_one("SELECT count(*) FROM sites.report WHERE org_id = $1::text::uuid AND handled_at IS NULL", &[&shop.org]).await.unwrap().get::<_, i64>(0), 0);
        assert_eq!(db.query_one("SELECT reason FROM core.audit_log WHERE org_id = $1::text::uuid AND action = 'closed_by_platform'", &[&shop.org]).await.unwrap().get::<_, &str>(0), "Pictures of other people");
        operator::open(&mut db, &shop.slug).await.unwrap();
        assert_eq!(ask(&app, "GET", &host, "/en/report", "").await.0, 200);

        gone(&db, &shop).await;
        gone(&db, &quiet).await;
    }

    async fn office(app: &Router, method: &str, path: &str, org: &str, body: &str) -> (u16, serde_json::Value) {
        let request = Request::builder().method(method).uri(format!("/api/v1/site/orders{path}")).header("x-org-id", org).header("content-type", "application/json").body(Body::from(body.to_owned())).unwrap();
        let (head, body) = app.clone().oneshot(request).await.unwrap().into_parts();
        (head.status.as_u16(), serde_json::from_slice(&body.collect().await.unwrap().to_bytes()).unwrap_or_default())
    }

    #[tokio::test]
    async fn a_visitor_orders_and_the_shop_deals_with_it() {
        let Some(db) = owner().await else { return };
        let (shop, other) = (made(&db, "Orders One", true).await, made(&db, "Orders Two", true).await);
        let rice = product(&db, &shop.org, "Rice").await;
        let variant: String = db.query_one("SELECT id::text FROM catalogue.variant WHERE product_id = $1::text::uuid", &[&rice]).await.unwrap().get(0);
        db.execute("UPDATE catalogue.product SET online_visible = true, name = '<Rice>', name_ta = 'அரிசி' WHERE id = $1::text::uuid", &[&rice]).await.unwrap();
        db.execute("UPDATE catalogue.variant SET selling_price = 823 WHERE id = $1::text::uuid", &[&variant]).await.unwrap();
        let app = router(parts(&api_of(String::new()).await));
        let host = format!("{}.sites.test", shop.slug);
        let chosen = format!("q.{variant}=1.5");

        // Closed until the shop opens it, and where its account has run out.
        assert_eq!(ask(&app, "GET", &host, "/en/order", "").await.0, 404);
        db.execute("UPDATE sites.site SET orders_open = true WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        account(&db, &shop.org, "paid", -1).await;
        assert_eq!((ask(&app, "GET", &host, "/", "").await.0, ask(&app, "GET", &host, "/en/order", "").await.0), (200, 404));
        account(&db, &shop.org, "demo", 3).await;
        assert!(ask(&app, "GET", &host, "/", "").await.2.contains("href=\"/en/order\""));

        // What can be ordered; nothing chosen, and a quantity that is none, lead back with what was written.
        let (status, _, page) = ask(&app, "GET", &host, "/en/order", "").await;
        assert!(status == 200 && page.contains("&#60;Rice&#62;") && page.contains(&format!("name=\"q.{variant}\"")) && !page.contains("<script"));
        assert!(ask(&app, "POST", &host, "/en/order", "step=look").await.2.contains("Write a quantity"));
        let (status, _, page) = ask(&app, "POST", &host, "/en/order", &format!("step=look&q.{variant}=bad")).await;
        assert!(status == 400 && page.contains("A quantity is not right") && page.contains("value=\"bad\""));

        for (q, says) in [("-1", "A quantity is not right"), ("1e3", "A quantity is not right"), ("1.0005", "A quantity is not right"), ("1000", "A quantity is not right"), ("0", "Write a quantity")] {
            assert!(ask(&app, "POST", &host, "/en/order", &format!("step=look&q.{variant}={q}")).await.2.contains(says), "{q}");
        }
        assert!(ask(&app, "POST", &host, "/en/order", &format!("step=look&q.{}=1", shop.org)).await.2.contains("is not offered any more"));

        // A look at it, with a name for this order that is new each time.
        let once_of = |page: &str| page.split("name=\"once\" value=\"").nth(1).unwrap()[..32].to_owned();
        let (status, _, page) = ask(&app, "POST", &host, "/en/order", &format!("step=look&{chosen}")).await;
        assert!(status == 200 && page.contains("₹1,234.50") && page.contains(&format!("name=\"q.{variant}\" value=\"1.5\"")));
        let once = once_of(&page);
        assert_ne!(once, once_of(&ask(&app, "POST", &host, "/en/order", &format!("step=look&{chosen}")).await.2));
        // Back to change it: the quantity is still there. Nothing has been kept so far.
        assert_eq!(ask(&app, "POST", &host, "/en/order", &format!("step=change&{chosen}")).await.0, 200);
        let send = |more: &str| format!("step=send&{chosen}&once={once}&{more}");
        for (more, says) in [("name=&phone=9876543210", "Write your name"), ("name=Selvi&phone=12345", "ten digits")] {
            let (status, _, page) = ask(&app, "POST", &host, "/en/order", &send(more)).await;
            assert!(status == 400 && page.contains(says), "{more}");
        }
        let orders = |org: String| { let db = &db; async move { db.query_one("SELECT count(*) FROM sites.shop_order WHERE org_id = $1::text::uuid", &[&org]).await.unwrap().get::<_, i64>(0) } };
        assert_eq!(ask(&app, "POST", &host, "/en/order", &send("name=x&phone=9876543210&website=x")).await.0, 303);
        assert_eq!(orders(shop.org.clone()).await, 0);

        // Sent three times at once by an impatient finger: one order.
        let whole = send("name=Selvi+%3Cb%3E&phone=%2B91+98765-43210&note=Evening%0D%0A6");
        let (a, b, c) = tokio::join!(ask(&app, "POST", &host, "/en/order", &whole), ask(&app, "POST", &host, "/en/order", &whole), ask(&app, "POST", &host, "/en/order", &whole));
        assert_eq!([a.0, b.0, c.0], [303, 303, 303]);
        let at = a.1["location"].to_str().unwrap().to_owned();
        assert_eq!(at, format!("/en/order/{once}"));
        assert_eq!(orders(shop.org.clone()).await, 1);

        // The shopper sees how it stands, and not their own name and number: the address may be passed on.
        let (status, _, page) = ask(&app, "GET", &host, &at, "").await;
        assert!(status == 200 && page.contains("Order 1") && page.contains("₹1,234.50") && page.contains("1.5 Kilogram") && page.contains("refresh"));
        assert!(!page.contains("Selvi") && !page.contains("98765"));
        assert!(ask(&app, "GET", &host, &at.replace("/en/", "/ta/"), "").await.2.contains("அரிசி"));
        // Not at another shop's address, and not by guessing.
        assert_eq!(ask(&app, "GET", &format!("{}.sites.test", other.slug), &at, "").await.0, 404);
        assert_eq!(ask(&app, "GET", &host, &format!("/en/order/{}", "0".repeat(32)), "").await.0, 404);
        assert_eq!(db.query_one("SELECT count(*) FROM sites.shop_order WHERE token_hash = $1", &[&once]).await.unwrap().get::<_, i64>(0), 0, "the address itself is not kept");

        // The shop: its own orders only, each step from where it is allowed.
        let (_, seen) = office(&app, "GET", "", &shop.org, "").await;
        let o = &seen["orders"][0];
        assert_eq!((seen["open"].as_bool(), o["number"].as_i64(), o["name"].as_str(), o["phone"].as_str(), o["note"].as_str(), o["total"].as_f64(), o["lines"][0]["qty"].as_f64()), (Some(true), Some(1), Some("Selvi <b>"), Some("9876543210"), Some("Evening 6"), Some(1234.5), Some(1.5)));
        let id = o["id"].as_str().unwrap().to_owned();
        assert_eq!(office(&app, "GET", "", &other.org, "").await.1["orders"].as_array().unwrap().len(), 0);
        assert_eq!(office(&app, "POST", &format!("/{id}/accepted"), &other.org, "").await.1["code"], "ORDER_NOT_FOUND");
        assert_eq!(office(&app, "POST", &format!("/{id}/ready"), &shop.org, "").await.1["code"], "ORDER_MOVED_ON");
        for bad in ["new", "cancelled", "nothing"] {
            assert_eq!(office(&app, "POST", &format!("/{id}/{bad}"), &shop.org, "").await.0, 404);
        }
        assert_eq!(office(&app, "POST", &format!("/{id}/accepted"), &shop.org, "").await.1["orders"][0]["status"], "accepted");
        // Taken: the shopper cannot cancel it any more.
        assert_eq!(ask(&app, "POST", &host, &at, "step=cancel").await.0, 303);
        assert!(ask(&app, "GET", &host, &at, "").await.2.contains("Taken by the shop"));
        office(&app, "POST", &format!("/{id}/ready"), &shop.org, "").await;
        assert!(ask(&app, "GET", &host, &at, "").await.2.contains("Ready!"));
        assert_eq!(office(&app, "POST", &format!("/{id}/done"), &shop.org, "").await.1["orders"].as_array().unwrap().len(), 0);
        assert_eq!(office(&app, "GET", "?closed=1", &shop.org, "").await.1["orders"][0]["status"], "done");

        // Three from one number, no more; one of them cancelled makes room.
        let mut last = String::new();
        for n in 0..4 {
            let once = once_of(&ask(&app, "POST", &host, "/en/order", &format!("step=look&{chosen}")).await.2);
            let (status, headers, page) = ask(&app, "POST", &host, "/en/order", &format!("step=send&{chosen}&once={once}&name=S&phone=9876543210")).await;
            assert_eq!((n, status), (n, if n < 3 { 303 } else { 400 }));
            if n < 3 { last = headers["location"].to_str().unwrap().to_owned() } else { assert!(page.contains("three from your number")) }
        }
        assert_eq!(ask(&app, "POST", &host, &last, "step=cancel").await.0, 303);
        let numbers: Vec<i32> = db.query("SELECT number FROM sites.shop_order WHERE org_id = $1::text::uuid ORDER BY 1", &[&shop.org]).await.unwrap().iter().map(|r| r.get(0)).collect();
        assert_eq!(numbers, [1, 2, 3, 4]);

        // A month after it is over nobody knows who it was; what was ordered stays.
        db.execute("UPDATE sites.shop_order SET closed_at = now() - interval '31 days' WHERE id = $1::text::uuid", &[&id]).await.unwrap();
        // By the round that goes over all shops, as the application's own role; asked by nobody else.
        let round = tokio::spawn(orders::forget(db::pool(&std::env::var("DATABASE_URL").unwrap()).unwrap()));
        tokio::time::sleep(Duration::from_millis(400)).await;
        round.abort();
        let (_, seen) = office(&app, "GET", "?closed=1", &shop.org, "").await;
        assert!(seen["orders"].as_array().unwrap().iter().filter(|o| o["number"] != 1).all(|o| o["phone"] == "9876543210"), "a younger one keeps its name");
        let old = seen["orders"].as_array().unwrap().iter().find(|o| o["number"] == 1).unwrap();
        assert!(old["name"].is_null() && old["phone"].is_null() && old["note"].is_null() && old["lines"][0]["name"] == "<Rice>");

        // Opened and closed by the shop, with a note in its history.
        assert_eq!(office(&app, "POST", "/open", &shop.org, "{\"open\":true}").await.1["open"], true);
        assert_eq!(office(&app, "POST", "/open", &shop.org, "{\"open\":false}").await.1["open"], false);
        assert_eq!(db.query_one("SELECT count(*) FROM core.audit_log WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap().get::<_, i64>(0), 5);

        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[test]
    fn writes_no_address_of_an_order_into_the_log() {
        assert_eq!(quiet("/ta/order/0123456789abcdef0123456789abcdef"), "/ta/order/…");
        assert_eq!(quiet("/en/complaint/0123456789abcdef0123456789abcdef"), "/en/complaint/…");
        assert_eq!(quiet("/ta/order"), "/ta/order");
        assert_eq!(quiet("/api/v1/site/orders/x/done"), "/api/v1/site/orders/x/done");
    }

    #[tokio::test]
    async fn says_so_when_the_database_is_away() {
        let app = router(Parts { pool: db::pool("postgres://nobody:secret@127.0.0.1:1/none").unwrap(), zone: Some("sites.test".into()), api: api::Api::new("http://127.0.0.1:1".into()), pictures: pictures::Pictures::new("/nothing".into()) });
        let (status, _, page) = ask(&app, "GET", "murugan.sites.test", "/en/report", "").await;
        assert!(status == 503 && page.contains("Please try again") && !page.contains("secret"));
        assert_eq!(ask(&app, "GET", "x", "/health/ready", "").await.0, 503);
        assert_eq!(ask(&app, "GET", "x", "/health", "").await.0, 200);
    }
}
