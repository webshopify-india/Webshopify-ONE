//! For the people who run the platform, on the server's own command line (ADR-053): no page on the internet can do this.

use crate::{Failed, text};
use tokio_postgres::{Client, NoTls};

async fn owner() -> Result<Client, Failed> {
    let url = std::env::var("DATABASE_OWNER_URL").map_err(|_| "DATABASE_OWNER_URL is not set: these commands are for the platform's own people")?;
    let config: tokio_postgres::Config = url.parse().map_err(|_| "the address of the database cannot be read")?;
    let (client, line) = config.connect(NoTls).await?;
    tokio::spawn(async move {
        if let Err(why) = line.await {
            eprintln!("the line to the database broke: {why}");
        }
    });
    Ok(client)
}

pub async fn run(words: &[&str]) -> Result<(), Failed> {
    match words {
        ["reports"] => reports(&owner().await?, false).await,
        ["reports", "all"] => reports(&owner().await?, true).await,
        ["report-done", number, note @ ..] => done(&owner().await?, number.parse().map_err(|_| "a number of a report, as `reports` shows it")?, &note.join(" ")).await,
        ["site-close", slug, why @ ..] if !why.is_empty() => close(&mut owner().await?, slug, &why.join(" ")).await,
        ["site-open", slug] => open(&mut owner().await?, slug).await,
        _ => Err("reports [all] | report-done <number> [note] | site-close <address> <why, as the shop will read it> | site-open <address>".into()),
    }
}

async fn reports(db: &Client, all: bool) -> Result<(), Failed> {
    let rows = db
        .query(
            "SELECT r.number, to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'), r.slug, r.reason, coalesce(r.message, ''), coalesce(r.contact, ''), coalesce(r.outcome, ''), coalesce(r.note, ''),
                    CASE WHEN s.blocked_at IS NOT NULL THEN 'closed' WHEN s.published IS NULL THEN 'not published' ELSE 'stands' END
             FROM sites.report r JOIN sites.site s ON s.org_id = r.org_id WHERE $1 OR r.handled_at IS NULL ORDER BY r.handled_at IS NOT NULL, r.number LIMIT 500",
            &[&all],
        )
        .await?;
    for r in &rows {
        let text = |i: usize| r.get::<_, String>(i);
        println!("{}  {}  {} ({})  {}", r.get::<_, i64>(0), text(1), text(2), text(8), text(3));
        for (name, i) in [("says", 4), ("contact", 5), ("outcome", 6), ("note", 7)] {
            if !text(i).is_empty() {
                println!("    {name}: {}", text(i).replace('\n', "\n      "));
            }
        }
    }
    println!("{} {}", rows.len(), if all { "reports" } else { "reports waiting" });
    Ok(())
}

pub async fn done(db: &Client, number: i64, note: &str) -> Result<(), Failed> {
    let note = text::words(note, 500, false).ok_or("a note of up to 500 letters")?;
    // Who reported is forgotten as soon as nobody has to be asked any more.
    let n = db.execute("UPDATE sites.report SET handled_at = now(), outcome = 'nothing', note = nullif($2, ''), contact = NULL WHERE number = $1 AND handled_at IS NULL", &[&number, &note]).await?;
    if n == 0 {
        return Err("no such report is waiting".into());
    }
    println!("Report {number} is done. The website stands as it was.");
    Ok(())
}

const SHOP: &str = "SELECT org_id::text FROM sites.address WHERE slug = $1";
/// In the shop's own history, where its owner can find it.
const HISTORY: &str = "INSERT INTO core.audit_log (org_id, entity, entity_id, action, reason) SELECT org_id, 'site', id::text, $2, $3 FROM sites.site WHERE org_id = $1::text::uuid";

pub async fn close(db: &mut Client, slug: &str, why: &str) -> Result<(), Failed> {
    let why = text::words(why, 300, false).filter(|w| w.len() >= 5).ok_or("say why, in 5 to 300 letters: the shop reads it")?;
    let tx = db.transaction().await?;
    let org: String = tx.query_opt(SHOP, &[&slug]).await?.ok_or("no shop has this address")?.get(0);
    if tx.execute("UPDATE sites.site SET blocked_at = now(), blocked_reason = $2 WHERE org_id = $1::text::uuid AND blocked_at IS NULL", &[&org, &why]).await? == 0 {
        return Err("it is closed already".into());
    }
    let reports = tx.execute("UPDATE sites.report SET handled_at = now(), outcome = 'closed', contact = NULL WHERE org_id = $1::text::uuid AND handled_at IS NULL", &[&org]).await?;
    tx.execute(HISTORY, &[&org, &"closed_by_platform", &why]).await?;
    tx.commit().await?;
    println!("{slug} is closed. Visitors find nothing there, and the shop reads why. Reports dealt with by this: {reports}. Pictures may stay in browsers for a day.");
    Ok(())
}

pub async fn open(db: &mut Client, slug: &str) -> Result<(), Failed> {
    let tx = db.transaction().await?;
    let org: String = tx.query_opt(SHOP, &[&slug]).await?.ok_or("no shop has this address")?.get(0);
    if tx.execute("UPDATE sites.site SET blocked_at = NULL, blocked_reason = NULL WHERE org_id = $1::text::uuid AND blocked_at IS NOT NULL", &[&org]).await? == 0 {
        return Err("it is not closed".into());
    }
    tx.execute(HISTORY, &[&org, &"opened_by_platform", &""]).await?;
    tx.commit().await?;
    println!("{slug} may stand again, as it was published.");
    Ok(())
}
