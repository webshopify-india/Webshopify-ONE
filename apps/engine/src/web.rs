//! What is asked from outside, through the gateway.

use crate::page::{self, Filled, Lang, POLICY, REASONS, Wrong};
use crate::{Failed, db, text};
use axum::extract::{DefaultBodyLimit, Form, Path, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use deadpool_postgres::Pool;
use serde::Deserialize;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone)]
pub struct Parts {
    pool: Pool,
    zone: Option<String>,
}

/// One line of JSON, like the API's. Never what somebody wrote.
pub fn log(mut line: serde_json::Value) {
    line["service"] = "engine".into();
    line["version"] = std::env::var("APP_VERSION").unwrap_or_else(|_| "dev".into()).into();
    line["time"] = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64).into();
    println!("{line}");
}

pub fn router(pool: Pool, zone: Option<String>) -> Router {
    Router::new()
        .route("/health", get(|| async { Json(serde_json::json!({ "status": "ok", "service": "engine", "version": std::env::var("APP_VERSION").unwrap_or_else(|_| "dev".into()) })) }))
        .route("/health/ready", get(ready))
        .route("/{lang}/report", get(show).post(take))
        .route("/{lang}/report/sent", get(thanks))
        .fallback(|| async { html(StatusCode::NOT_FOUND, page::missing()) })
        // A thousand letters of Tamil take nine bytes each in a form.
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(middleware::from_fn(each))
        .with_state(Parts { pool, zone })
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
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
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
    log(serde_json::json!({ "level": "error", "message": "the database could not be asked", "why": why.to_string() }));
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

    fn app() -> Router {
        router(db::pool(&std::env::var("DATABASE_URL").unwrap()).unwrap(), Some("sites.test".into()))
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
        let app = router(db::pool("postgres://nobody:secret@127.0.0.1:1/none").unwrap(), Some("sites.test".into()));
        let (status, _, page) = ask(&app, "GET", "murugan.sites.test", "/en/report", "").await;
        assert!(status == 503 && page.contains("Please try again") && !page.contains("secret"));
        assert_eq!(ask(&app, "GET", "x", "/health/ready", "").await.0, 503);
        assert_eq!(ask(&app, "GET", "x", "/health", "").await.0, 200);
    }
}
