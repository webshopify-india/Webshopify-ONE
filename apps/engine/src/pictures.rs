//! The program that makes pictures small (ADR-051), started once for each picture, as the API does it for the shop's own.

use crate::Failed;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::Semaphore;

#[derive(Clone)]
pub struct Pictures {
    program: String,
    /// At the same time; each takes one processor for a third of a second.
    places: Arc<Semaphore>,
}

pub struct Made {
    pub width: i32,
    pub height: i32,
    pub file: Vec<u8>,
}

pub enum Refused {
    Unknown,
    TooLarge,
    Away(Failed),
}

const ANSWER_MOST: u64 = 4 * 1024 * 1024;

impl Pictures {
    pub fn new(program: String) -> Self {
        Self { program, places: Arc::new(Semaphore::new(2)) }
    }

    pub async fn make(&self, file: &[u8], sizes: &[&str]) -> Result<Vec<Made>, Refused> {
        let away = |why: Failed| Refused::Away(why);
        if file.is_empty() {
            return Err(Refused::Unknown);
        }
        let _place = tokio::time::timeout(Duration::from_secs(5), self.places.acquire()).await.map_err(|_| away("too many pictures at once".into()))?.map_err(|e| away(e.into()))?;
        // Nothing of this service's settings goes along; what is still running when nobody waits any more is ended.
        let mut child = Command::new(&self.program)
            .args(sizes)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| away(e.into()))?;
        let (Some(mut to), Some(from)) = (child.stdin.take(), child.stdout.take()) else { return Err(away("no pipes".into())) };
        let work = async {
            let mut out = Vec::new();
            let mut from = from.take(ANSWER_MOST);
            // It may end before it has read everything: that is no fault of the pipe.
            let (_, read) = tokio::join!(async { let _ = to.write_all(file).await; drop(to); }, from.read_to_end(&mut out));
            read?;
            Ok::<_, std::io::Error>((out, child.wait().await?))
        };
        let (out, ended) = tokio::time::timeout(Duration::from_secs(10), work).await.map_err(|_| away("the picture program took too long".into()))?.map_err(|e| away(e.into()))?;
        match ended.code() {
            Some(0) => unpacked(&out, sizes.len()).ok_or_else(|| away("the picture program broke off".into())),
            Some(2) => Err(Refused::Unknown),
            Some(3) => Err(Refused::TooLarge),
            other => Err(away(format!("the picture program ended with {other:?}").into())),
        }
    }
}

/// Width, height and length, each in 32 bits, then the file; once for each size.
fn unpacked(mut all: &[u8], count: usize) -> Option<Vec<Made>> {
    let mut made = Vec::with_capacity(count);
    for _ in 0..count {
        let (head, rest) = all.split_at_checked(12)?;
        let n = |at: usize| u32::from_le_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]);
        let (file, rest) = rest.split_at_checked(n(8) as usize)?;
        made.push(Made { width: n(0).try_into().ok()?, height: n(4).try_into().ok()?, file: file.to_vec() });
        all = rest;
    }
    all.is_empty().then_some(made)
}
