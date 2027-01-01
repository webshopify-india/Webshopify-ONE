//! The database under the same fences as the API's (ADR-003, ADR-007): the application's role, and the shop named anew in
//! every transaction. Without one, row-level security shows nothing.

use crate::Failed;
use deadpool_postgres::{Manager, ManagerConfig, Object, Pool, RecyclingMethod, Runtime, Timeouts, Transaction};
use std::time::Duration;
use tokio_postgres::NoTls;

pub fn pool(url: &str) -> Result<Pool, Failed> {
    // The address holds the password: what is wrong with it is said without it.
    let mut config: tokio_postgres::Config = url.parse().map_err(|_| "the address of the database cannot be read")?;
    config.application_name("engine").connect_timeout(Duration::from_secs(5)).options("-c statement_timeout=8000");
    let wait = Some(Duration::from_secs(5));
    // The tile's database is on the same closed network, and speaks without TLS, as with the API.
    Ok(Pool::builder(Manager::from_config(config, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast }))
        .max_size(5)
        .timeouts(Timeouts { wait, create: wait, recycle: wait })
        .runtime(Runtime::Tokio1)
        .build()?)
}

/// Who a transaction is for. Every one says both, so that nothing is left from the one before.
pub async fn begin<'a>(client: &'a mut Object, org: &str, slug: &str) -> Result<Transaction<'a>, tokio_postgres::Error> {
    let tx = client.transaction().await?;
    tx.execute("SELECT set_config('app.org_id', $1, true), set_config('app.user_id', '', true), set_config('app.terminal_id', '', true), set_config('app.site_slug', $2, true)", &[&org, &slug]).await?;
    Ok(tx)
}

/// For somebody of the shop who is signed in, as the API was asked.
pub async fn begin_as<'a>(client: &'a mut Object, org: &str, user: &str) -> Result<Transaction<'a>, tokio_postgres::Error> {
    let tx = begin(client, org, "").await?;
    tx.execute("SELECT set_config('app.user_id', $1, true)", &[&user]).await?;
    Ok(tx)
}

pub struct Site {
    pub org: String,
    pub name: String,
    pub name_ta: Option<String>,
}

/// Whose address this is. A visitor names one and learns of no other (migration 0031).
pub async fn shop_at(client: &mut Object, slug: &str) -> Result<Option<String>, tokio_postgres::Error> {
    let tx = begin(client, "", slug).await?;
    let found = tx.query_opt("SELECT org_id::text FROM sites.address WHERE slug = $1", &[&slug]).await?;
    tx.commit().await?;
    Ok(found.map(|r| r.get(0)))
}

/// The shop at this address, while its website stands.
pub async fn site(client: &mut Object, slug: &str) -> Result<Option<Site>, tokio_postgres::Error> {
    let Some(org) = shop_at(client, slug).await? else { return Ok(None) };
    let tx = begin(client, &org, "").await?;
    let site = tx.query_opt("SELECT published->>'name', published->>'nameTa' FROM sites.site WHERE published IS NOT NULL AND blocked_at IS NULL", &[]).await?;
    tx.commit().await?;
    Ok(site.map(|s| Site { org, name: s.get(0), name_ta: s.get(1) }))
}

/// How many may wait for one shop: a hundred say no more than these, and nobody fills the table.
pub const WAITING_MOST: i64 = 50;

/// Keeps a report; false when enough wait for this shop already.
pub async fn report(client: &mut Object, site: &Site, slug: &str, lang: &str, reason: &str, message: &str, contact: &str) -> Result<bool, tokio_postgres::Error> {
    let tx = begin(client, &site.org, "").await?;
    tx.execute("SELECT pg_advisory_xact_lock(hashtextextended('site-report:' || $1, 0))", &[&site.org]).await?;
    let waiting: i64 = tx.query_one("SELECT count(org_id) FROM sites.report WHERE handled_at IS NULL", &[]).await?.get(0);
    if waiting >= WAITING_MOST {
        return Ok(false);
    }
    tx.execute(
        "INSERT INTO sites.report (org_id, slug, lang, reason, message, contact) VALUES ($1::text::uuid, $2, $3, $4, nullif($5, ''), nullif($6, ''))",
        &[&site.org, &slug, &lang, &reason, &message, &contact],
    )
    .await?;
    tx.commit().await?;
    Ok(true)
}

/// Something read by whoever the API says is asking: `$asked` is that question, and `away` of the calling module what is said
/// when something does not answer. What is read, is read as that shop, and nothing is written.
macro_rules! reading {
    ($parts:ident, $asked:expr, |$who:ident, $tx:ident| $work:block) => {{
        let $who = match $asked.await {
            Ok(Ok(who)) => who,
            Ok(Err(no)) => return (no.status, [(axum::http::header::CONTENT_TYPE, "application/json; charset=utf-8")], no.body).into_response(),
            Err(why) => return away(why),
        };
        let work = async {
            let mut client = $parts.pool.get().await?;
            let $tx = crate::db::begin_as(&mut client, &$who.org, $who.user.as_deref().unwrap_or("")).await?;
            let answer: Response = $work;
            Ok::<_, Failed>(answer)
        };
        work.await.unwrap_or_else(away)
    }};
}
pub(crate) use reading;
