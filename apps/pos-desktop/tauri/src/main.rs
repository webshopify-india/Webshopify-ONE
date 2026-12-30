// The counter in Tauri: one window, and the counter's own program (Node, `counter/helper.ts`) beside it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::{async_runtime::Sender, Manager, State, WebviewUrl, WebviewWindowBuilder};

type Waiting = Arc<Mutex<Option<HashMap<u64, Sender<Value>>>>>;

struct Counter {
    questions: Mutex<ChildStdin>,
    /// Who waits for which answer; `None` once the counter's program has ended.
    waiting: Waiting,
    next: AtomicU64,
}

/// One question of the window, passed on as it is. The counter's program checks the name and the arguments.
#[tauri::command]
async fn ask(counter: State<'_, Counter>, name: String, args: Value) -> Result<Value, String> {
    const GONE: &str = "the counter has stopped";
    let id = counter.next.fetch_add(1, Ordering::Relaxed);
    let (answer, mut answered) = tauri::async_runtime::channel(1);
    counter.waiting.lock().unwrap().as_mut().ok_or(GONE)?.insert(id, answer);
    let line = format!("{}\n", json!({ "id": id, "name": name, "args": args }));
    counter.questions.lock().unwrap().write_all(line.as_bytes()).map_err(|_| GONE)?;
    let mut reply = answered.recv().await.ok_or(GONE)?;
    match reply.get("error") {
        Some(error) => Err(error.to_string()),
        None => Ok(reply["value"].take()),
    }
}

/// Node and the counter's program lie beside this one; while developing, Node is the one of the machine.
fn start_counter(data: PathBuf) -> std::io::Result<Counter> {
    let here = std::env::current_exe()?.parent().map(PathBuf::from).unwrap_or_default();
    let own = here.join(if cfg!(windows) { "node.exe" } else { "node" });
    let mut command = Command::new(if own.exists() { own } else { "node".into() });
    command.arg("--no-warnings").arg(here.join("helper.cjs"));
    if !std::env::args().any(|a| a.starts_with("--data=")) {
        command.arg(format!("--data={}", data.display()));
    }
    command.args(std::env::args().skip(1)).stdin(Stdio::piped()).stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // no black window
    }
    let mut child = command.spawn()?;
    let questions = Mutex::new(child.stdin.take().expect("piped"));
    let answers = BufReader::new(child.stdout.take().expect("piped"));
    let waiting: Waiting = Arc::new(Mutex::new(Some(HashMap::new())));
    let who = waiting.clone();
    std::thread::spawn(move || {
        for line in answers.lines().map_while(Result::ok) {
            let Ok(reply) = serde_json::from_str::<Value>(&line) else { continue };
            let asked = reply["id"].as_u64().and_then(|id| who.lock().unwrap().as_mut()?.remove(&id));
            if let Some(asked) = asked {
                let _ = asked.blocking_send(reply);
            }
        }
        // Whoever still waits is told: their channel closes.
        who.lock().unwrap().take();
        let _ = child.wait();
    });
    Ok(Counter { questions, waiting, next: AtomicU64::new(0) })
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(start_counter(app.path().app_data_dir()?)?);
            WebviewWindowBuilder::new(app, "counter", WebviewUrl::default())
                .title("Webshopify One")
                .inner_size(1366.0, 768.0)
                .min_inner_size(1024.0, 640.0)
                .initialization_script(include_str!("bridge.js"))
                .on_navigation(|url| matches!(url.host_str(), Some("localhost" | "tauri.localhost")))
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![ask])
        .run(tauri::generate_context!())
        .expect("the window could not be opened");
}
