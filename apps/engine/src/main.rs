//! The server side of new features, and of what has moved here from the API (ADR-052, ADR-056): a shop's website; a visitor reports a shop's website (ADR-053); the pictures of an item, and its
//! own page (ADR-054); orders on the website (ADR-055).
//!
//! `engine`                              serves, on PORT
//! `engine check`                        is the program beside this one ready? For the container's health check
//! `engine reports [all]`                what visitors reported, the oldest waiting first
//! `engine report-done <number> [note]`  looked at, nothing to do
//! `engine site-close <address> <why>`   takes a shop's website down; the shop reads why
//! `engine site-open <address>`          lets it stand again
//!
//! The last four need DATABASE_OWNER_URL and are for the people who run the platform, not for the service.

mod about;
mod api;
mod catalogue;
mod db;
mod details;
mod gallery;
mod goods;
mod gst;
mod gst_report;
mod kept_off;
mod operator;
mod order;
mod order_page;
mod orders;
mod page;
mod pictures;
mod reports;
mod rows;
mod site;
mod site_page;
mod stock;
mod text;
mod web;
mod xlsx;

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::ExitCode;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

pub type Failed = Box<dyn std::error::Error + Send + Sync>;

fn port() -> u16 {
    std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(3000)
}

fn check() -> Result<bool, Failed> {
    let at = SocketAddr::from(([127, 0, 0, 1], port()));
    let mut line = TcpStream::connect_timeout(&at, Duration::from_secs(3))?;
    line.set_read_timeout(Some(Duration::from_secs(4)))?;
    line.write_all(b"GET /health/ready HTTP/1.0\r\nHost: localhost\r\n\r\n")?;
    let mut answer = String::new();
    line.read_to_string(&mut answer)?;
    Ok(answer.starts_with("HTTP/1.1 200") || answer.starts_with("HTTP/1.0 200"))
}

/// A program that hangs is ended, so that the container starts it again (ADR-046). A thread of its own looks whether the
/// part that answers still gets to run. A database that is away stops nobody from running, and ends nothing here.
fn keep_awake() {
    static BEAT: AtomicU64 = AtomicU64::new(0);
    let began = Instant::now();
    tokio::spawn(async move {
        loop {
            BEAT.store(began.elapsed().as_secs(), Ordering::Relaxed);
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let silent = began.elapsed().as_secs().saturating_sub(BEAT.load(Ordering::Relaxed));
            if silent >= 60 {
                web::log(serde_json::json!({ "event": "self-heal", "program": "engine", "silentSeconds": silent }));
                std::process::abort();
            }
        }
    });
}

async fn serve() -> Result<(), Failed> {
    let pool = db::pool(&std::env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is not set")?)?;
    let zone = text::zone(std::env::var("SITES_ZONE").ok().as_deref());
    let setting = |name: &str, otherwise: &str| std::env::var(name).unwrap_or_else(|_| otherwise.to_owned());
    let parts = web::Parts { pool, zone, api: api::Api::new(setting("API_URL", "http://127.0.0.1:3077")), pictures: pictures::Pictures::new(setting("PICTURES_BIN", "dist/apps/pictures/pictures")) };
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port())).await?;
    keep_awake();
    tokio::spawn(orders::forget(parts.pool.clone()));
    web::log(serde_json::json!({ "event": "started", "port": port(), "zone": parts.zone }));
    axum::serve(listener, web::router(parts)).with_graceful_shutdown(ended()).await?;
    Ok(())
}

async fn ended() {
    use tokio::signal::unix::{SignalKind, signal};
    match signal(SignalKind::terminate()) {
        Ok(mut term) => tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} },
        Err(_) => std::future::pending().await,
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    let done = match words.as_slice() {
        [] => serve().await,
        ["check"] => return if check().unwrap_or(false) { ExitCode::SUCCESS } else { ExitCode::FAILURE },
        other => operator::run(other).await,
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("{why}");
            ExitCode::FAILURE
        }
    }
}
