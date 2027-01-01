//! What is asked from outside, through the gateway.

use crate::page::{self, Filled, Lang, POLICY, REASONS, Wrong};
use crate::{Failed, api, db, gallery, pictures, text};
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
        .route("/api/v1/site/gallery/{product}", get(gallery::look).post(gallery::add).layer(DefaultBodyLimit::max(2 * 1024 * 1024)))
        .route("/api/v1/site/gallery/{product}/{key}", axum::routing::delete(gallery::drop_one))
        .route("/api/v1/site/gallery/{product}/{key}/first", post(gallery::first))
        .fallback(|| async { html(StatusCode::NOT_FOUND, page::missing()) })
        // A thousand letters of Tamil take nine bytes each in a form.
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(middleware::from_fn(each))
        .with_state(parts)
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
    headers.insert(header::STRICT_TRANSPORT_SECURITY, HeaderValue::from_static("max-age=31536000"));
    headers.entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
    if !path.starts_with("/health") || status >= 500 {
        log(serde_json::json!({ "requestId": id, "method": method.as_str(), "path": path, "status": status, "ms": began.elapsed().as_millis() as u64 }));
    }
    response
}

fn html(status: StatusCode, body: String) -> Response {
    let policy = HeaderValue::from_str(&POLICY).expect("the policy is plain text");
    (status, [(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8")), (header::CONTENT_SECURITY_POLICY, policy)], body).into_response()
}

fn away(why: Failed) -> Response {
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

/// An item on a page of its own, with all its pictures, in the words the API gives for it.
async fn item(State(parts): State<Parts>, Path((lang, key)): Path<(String, String)>, headers: HeaderMap) -> Response {
    let sane = Lang::of(&lang).is_some() && key.len() == 32 && key.bytes().all(|b| b.is_ascii_hexdigit());
    let host = headers.get(header::HOST).filter(|_| sane);
    let Some(host) = host else { return html(StatusCode::NOT_FOUND, page::missing()) };
    match parts.api.item(host, &lang, &key).await {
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
        let draft = serde_json::json!({ "name": name, "nameTa": "<b>முருகன்</b>" }).to_string();
        db.execute("INSERT INTO sites.site (org_id, draft, published, published_at) VALUES ($1::text::uuid, $2::text::jsonb, CASE WHEN $3 THEN $2::text::jsonb END, CASE WHEN $3 THEN now() END)", &[&org, &draft, &published]).await.unwrap();
        db.execute("INSERT INTO sites.address (slug, org_id) VALUES ($1, $2::text::uuid)", &[&slug, &org]).await.unwrap();
        Shop { org, slug }
    }

    async fn gone(db: &Client, shop: &Shop) {
        for of in ["sites.report", "sites.address", "sites.site", "core.audit_log"] {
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
            assert_eq!(q.as_deref(), Some("do=sites.site.manage"));
            assert!(!headers.contains_key("content-type"), "only credentials are passed on");
            if method == "POST" && org == read_only {
                return (StatusCode::FORBIDDEN, Json(serde_json::json!({ "code": "ACCOUNT_READ_ONLY" }))).into_response();
            }
            Json(serde_json::json!({ "orgId": org, "userId": null })).into_response()
        }
        async fn item(headers: HeaderMap, Path((lang, key)): Path<(String, String)>) -> Response {
            if headers["host"] != "murugan.sites.test" || key != "a".repeat(32) {
                return StatusCode::NOT_FOUND.into_response();
            }
            Json(serde_json::json!({ "lang": lang, "shop": "Murugan", "name": "<Rice>", "price": "₹60 / Kilogram", "mrp": null, "taxes": null, "ask": { "href": "https://wa.me/919876543210?text=a%20b", "label": "Ask" }, "back": "/", "pictures": [
                { "small": "/p/x-s.webp", "large": "/p/x-l.webp", "width": 1280, "height": 960 }, { "small": "/p/y-s.webp", "large": null, "width": 320, "height": 240 }] })).into_response()
        }
        let stand_in = Router::new().route("/api/v1/may", get(who).post(who)).route("/api/v1/site-page/item/{lang}/{key}", get(item)).with_state(read_only);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, stand_in).await.unwrap() });
        at
    }

    async fn product(db: &Client, org: &str, name: &str) -> String {
        db.query_one("INSERT INTO catalogue.product (org_id, name, tax_class_id, base_unit_id) VALUES ($1::text::uuid, $2, (SELECT id FROM tax.tax_class WHERE code = 'NIL' AND org_id IS NULL), (SELECT id FROM catalogue.unit WHERE code = 'KG' AND org_id IS NULL)) RETURNING id::text", &[&org, &name]).await.unwrap().get(0)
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

        db.execute("DELETE FROM sites.picture WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        db.execute("DELETE FROM catalogue.product WHERE org_id = $1::text::uuid", &[&shop.org]).await.unwrap();
        gone(&db, &shop).await;
        gone(&db, &other).await;
    }

    #[tokio::test]
    async fn an_item_has_a_page_of_its_own() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let app = router(parts(&api_of(String::new()).await));
        let path = format!("/en/item/{}", "a".repeat(32));
        let (status, headers, page) = ask(&app, "GET", "murugan.sites.test", &path, "").await;
        assert_eq!((status, headers["cache-control"].to_str().unwrap()), (200, "public, max-age=60"));
        assert!(page.contains("<h1>&#60;Rice&#62;</h1>") && page.contains("₹60 / Kilogram") && page.contains("https://wa.me/919876543210?text=a%20b") && !page.contains("<script"));
        assert!(page.contains("srcset=\"/p/x-s.webp 320w, /p/x-l.webp 1280w\"") && page.contains("src=\"/p/y-s.webp\" alt=\"&#60;Rice&#62; 2\""));
        for (h, p) in [("nobody.sites.test", path.as_str()), ("murugan.sites.test", "/en/item/short"), ("murugan.sites.test", "/hi/item/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")] {
            assert_eq!((h, p, ask(&app, "GET", h, p, "").await.0), (h, p, 404));
        }
        // The API away: said, and not taken for "no such item".
        assert_eq!(ask(&self::app(), "GET", "murugan.sites.test", &path, "").await.0, 503);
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

    #[tokio::test]
    async fn says_so_when_the_database_is_away() {
        let app = router(Parts { pool: db::pool("postgres://nobody:secret@127.0.0.1:1/none").unwrap(), zone: Some("sites.test".into()), api: api::Api::new("http://127.0.0.1:1".into()), pictures: pictures::Pictures::new("/nothing".into()) });
        let (status, _, page) = ask(&app, "GET", "murugan.sites.test", "/en/report", "").await;
        assert!(status == 503 && page.contains("Please try again") && !page.contains("secret"));
        assert_eq!(ask(&app, "GET", "x", "/health/ready", "").await.0, 503);
        assert_eq!(ask(&app, "GET", "x", "/health", "").await.0, 200);
    }
}
