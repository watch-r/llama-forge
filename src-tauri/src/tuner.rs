//! Measures how fast a model runs with given settings, on a private llama-server.
//! Which settings to try is decided in `src/lib/tuner.ts`.

use crate::llama_manager::{LlamaState, LlamaStatus, check_health, terminate_child};
use crate::paths::expand_tilde;
use crate::setup::{ModelFile, list_models};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;

const LOAD_TIMEOUT: Duration = Duration::from_secs(120);
const REPLY_TIMEOUT: Duration = Duration::from_secs(120);
/// A warm-up this slow is a fair measurement by itself; repeating it only costs time.
const SLOW_WARMUP: Duration = Duration::from_secs(25);
const LOG_LINES: usize = 60;

/// The server being measured, kept here so cancelling and closing the app can end it.
#[derive(Default)]
pub struct TuneState {
    child: Option<Child>,
    cancelled: bool,
}
type SharedTune = Arc<Mutex<TuneState>>;

#[derive(Debug, PartialEq, Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub total_mib: u64,
    pub free_mib: u64,
}

#[derive(Debug, Serialize)]
pub struct TrialResult {
    pub prompt_tps: f64,
    pub reply_tps: f64,
    /// The longest context the model was made for.
    pub max_ctx: Option<u64>,
    /// Memory left on each device while the model was loaded.
    pub devices: Vec<Device>,
}

fn quiet(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Reads lines like `  Vulkan1: NVIDIA GeForce (Laptop) (4096 MiB, 3689 MiB free)`.
fn parse_devices(output: &str) -> Vec<Device> {
    output
        .lines()
        .filter_map(|line| {
            let (id, rest) = line.trim().split_once(": ")?;
            let (name, memory) = rest.strip_suffix(" MiB free)")?.rsplit_once(" (")?;
            let (total, free) = memory.split_once(" MiB, ")?;
            Some(Device {
                id: id.to_string(),
                name: name.to_string(),
                total_mib: total.parse().ok()?,
                free_mib: free.parse().ok()?,
            })
        })
        .collect()
}

fn list_devices(binary: &str) -> Result<Vec<Device>, String> {
    let output = quiet(Command::new(binary).arg("--list-devices"))
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("llama-server could not be started: {e}"))?;
    Ok(parse_devices(&String::from_utf8_lossy(&output.stdout)))
}

/// Turns the end of a failed server's log into something a person can use.
fn explain_failure(log: &VecDeque<String>) -> String {
    let no_memory = log.iter().any(|line| {
        let line = line.to_lowercase();
        ["outofdevicememory", "out of memory", "failed to allocate", "unable to allocate"]
            .iter()
            .any(|sign| line.contains(sign))
    });
    if no_memory {
        return "Not enough memory".to_string();
    }
    log.iter()
        .rfind(|l| l.contains("error while handling argument") || l.contains(" E "))
        .or(log.back())
        .map_or("llama-server stopped without a message".to_string(), |l| l.trim().to_string())
}

fn http(port: u16, request: &str) -> Result<Value, String> {
    let fail = |e: std::io::Error| format!("No answer from llama-server: {e}");
    let mut stream =
        TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(5))
            .map_err(fail)?;
    stream.set_read_timeout(Some(REPLY_TIMEOUT)).map_err(fail)?;
    stream.write_all(request.as_bytes()).map_err(fail)?;
    let mut bytes = Vec::new();
    stream.read_to_end(&mut bytes).map_err(fail)?;
    let text = String::from_utf8_lossy(&bytes);
    let (head, body) = text.split_once("\r\n\r\n").ok_or("Incomplete answer")?;
    if !head.lines().next().is_some_and(|l| l.contains(" 200")) {
        return Err(format!("llama-server answered: {body}"));
    }
    serde_json::from_str(body).map_err(|e| format!("Unexpected answer: {e}"))
}

/// Prompt and reply speed in tokens per second.
fn measure(port: u16) -> Result<(f64, f64), String> {
    let facts: String = (0..30)
        .map(|i| format!("Item {i} is stored on shelf {}. ", i * 7 % 13))
        .collect();
    let body = json!({
        "prompt": format!("{facts}Write a story about these items:"),
        "n_predict": 32,
        "ignore_eos": true,
        "cache_prompt": false,
        "temperature": 0,
    })
    .to_string();
    let answer = http(
        port,
        &format!(
            "POST /completion HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n\
             Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        ),
    )?;
    let speed = |key: &str| answer["timings"][key].as_f64().filter(|v| v.is_finite() && *v > 0.0);
    speed("prompt_per_second")
        .zip(speed("predicted_per_second"))
        .ok_or("llama-server reported no speed".to_string())
}

fn lock(state: &SharedTune) -> std::sync::MutexGuard<'_, TuneState> {
    state.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn stop_trial(state: &SharedTune) {
    let child = {
        let mut guard = lock(state);
        guard.cancelled = true;
        guard.child.take()
    };
    if let Some(child) = child {
        terminate_child(child);
    }
}

fn run_trial(state: &SharedTune, binary: &str, args: &[String]) -> Result<TrialResult, String> {
    let port = TcpListener::bind(("127.0.0.1", 0))
        .and_then(|l| l.local_addr())
        .map_err(|e| format!("No free port: {e}"))?
        .port();
    let log = Arc::new(Mutex::new(VecDeque::new()));
    let reader = {
        let mut guard = lock(state);
        if guard.child.is_some() {
            return Err("A measurement is already running.".to_string());
        }
        guard.cancelled = false;
        let mut child = quiet(Command::new(binary).args(args).args(["--port", &port.to_string()]))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("llama-server could not be started: {e}"))?;
        let stderr = child.stderr.take();
        guard.child = Some(child);
        let log = Arc::clone(&log);
        thread::spawn(move || {
            for line in stderr.into_iter().flat_map(|s| BufReader::new(s).lines()) {
                let Ok(line) = line else { break };
                let mut log = log.lock().unwrap_or_else(|e| e.into_inner());
                if log.len() == LOG_LINES {
                    log.pop_front();
                }
                log.push_back(line);
            }
        })
    };

    let result = (|| {
        let deadline = Instant::now() + LOAD_TIMEOUT;
        while !check_health(port) {
            let exited = match lock(state).child.as_mut() {
                Some(child) => child.try_wait().map_err(|e| e.to_string())?.is_some(),
                None => true,
            };
            if exited {
                return Err(String::new()); // the log says why
            }
            if Instant::now() >= deadline {
                return Err("Took too long to load".to_string());
            }
            thread::sleep(Duration::from_millis(100));
        }
        // The first run also compiles GPU code, which made a fast card look slow
        let start = Instant::now();
        let mut speed = measure(port)?;
        if start.elapsed() < SLOW_WARMUP {
            speed = measure(port)?;
        }
        let max_ctx = http(port, "GET /v1/models HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .ok()
            .and_then(|v| v["data"][0]["meta"]["n_ctx_train"].as_u64());
        Ok(TrialResult {
            prompt_tps: speed.0,
            reply_tps: speed.1,
            max_ctx,
            devices: list_devices(binary).unwrap_or_default(),
        })
    })();

    let (child, cancelled) = {
        let mut guard = lock(state);
        (guard.child.take(), guard.cancelled)
    };
    if let Some(child) = child {
        terminate_child(child);
    }
    if cancelled {
        return Err("Cancelled".to_string());
    }
    result.map_err(|e| {
        let _ = reader.join(); // the last lines matter most
        let log = log.lock().unwrap_or_else(|e| e.into_inner());
        let reason = explain_failure(&log);
        if e.is_empty() || reason == "Not enough memory" { reason } else { e }
    })
}

#[tauri::command]
pub async fn tune_devices(binary_path: String) -> Result<Vec<Device>, String> {
    tauri::async_runtime::spawn_blocking(move || list_devices(&expand_tilde(binary_path.trim())))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tune_models(models_dir: String, model_path: String) -> Result<Vec<ModelFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = expand_tilde(models_dir.trim());
        if !dir.is_empty() {
            return list_models(Path::new(&dir))
                .ok_or(format!("The models folder '{dir}' cannot be opened."));
        }
        Ok(ModelFile::single(Path::new(&expand_tilde(model_path.trim()))).into_iter().collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tune_trial(
    tune: State<'_, SharedTune>,
    llama: State<'_, Arc<Mutex<LlamaState>>>,
    binary_path: String,
    model: String,
    mmproj: Option<String>,
    args: Vec<String>,
) -> Result<TrialResult, String> {
    let status = llama.lock().unwrap_or_else(|e| e.into_inner()).status;
    if matches!(status, LlamaStatus::Running | LlamaStatus::Starting) {
        return Err("Stop the server first, or it would distort the result.".to_string());
    }
    let state = Arc::clone(tune.inner());
    let mut all = vec!["-m".to_string(), model];
    if let Some(mmproj) = mmproj {
        all.extend(["--mmproj".to_string(), mmproj]);
    }
    all.extend(args);
    tauri::async_runtime::spawn_blocking(move || {
        run_trial(&state, &expand_tilde(binary_path.trim()), &all)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn tune_cancel(tune: State<'_, SharedTune>) -> Result<(), String> {
    let state = Arc::clone(tune.inner());
    tauri::async_runtime::spawn_blocking(move || stop_trial(&state))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_device_list() {
        let devices = parse_devices(
            "Available devices:\n  Vulkan0: Intel(R) Graphics (ADL GT2) (11727 MiB, 5711 MiB free)\n  \
             Vulkan1: NVIDIA GeForce RTX 3050 Ti Laptop GPU (4096 MiB, 3689 MiB free)\nnote: other\n",
        );
        assert_eq!(devices.len(), 2);
        assert_eq!(devices[0].name, "Intel(R) Graphics (ADL GT2)");
        assert_eq!((devices[1].id.as_str(), devices[1].total_mib, devices[1].free_mib), ("Vulkan1", 4096, 3689));
        assert!(parse_devices("Available devices:\n").is_empty());
    }

    #[test]
    fn explains_why_a_trial_failed() {
        let log = |lines: &[&str]| lines.iter().map(|l| l.to_string()).collect::<VecDeque<_>>();
        let memory = log(&[
            "ggml_vulkan: vk::Device::allocateMemory: ErrorOutOfDeviceMemory",
            "0.1 E srv load_model: failed to create_context",
        ]);
        assert_eq!(explain_failure(&memory), "Not enough memory");
        let bad = log(&["error while handling argument \"--device\": invalid device: X", "", "usage:"]);
        assert!(explain_failure(&bad).contains("invalid device: X"));
        assert!(!explain_failure(&log(&[])).is_empty());
    }

    /// Runs a script in place of llama-server.
    #[cfg(unix)]
    fn fake(name: &str, script: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = std::env::temp_dir().join(format!("lf_tune_{name}_{}", std::process::id()));
        std::fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn a_server_that_quits_is_reported_and_cleared() {
        let bin = fake("quit", "echo 'failed to allocate buffer' >&2; exit 1");
        let state = SharedTune::default();
        let err = run_trial(&state, &bin.to_string_lossy(), &[]).unwrap_err();
        assert_eq!(err, "Not enough memory");
        assert!(lock(&state).child.is_none());
        let _ = std::fs::remove_file(bin);
    }

    #[cfg(unix)]
    #[test]
    fn cancelling_ends_the_server_quickly() {
        let bin = fake("hang", "exec sleep 60");
        let state = SharedTune::default();
        let path = bin.to_string_lossy().into_owned();
        let worker = {
            let state = Arc::clone(&state);
            thread::spawn(move || run_trial(&state, &path, &[]))
        };
        let start = Instant::now();
        while lock(&state).child.is_none() && start.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(10));
        }
        let pid = lock(&state).child.as_ref().unwrap().id();
        stop_trial(&state);
        assert_eq!(worker.join().unwrap().unwrap_err(), "Cancelled");
        assert!(start.elapsed() < Duration::from_secs(8));
        assert_eq!(unsafe { libc::kill(pid as libc::pid_t, 0) }, -1, "still running");
        let _ = std::fs::remove_file(bin);
    }

    /// Real measurement: LF_TUNE_BIN=… LF_TUNE_MODEL=… LF_TUNE_ARGS="…" cargo test -- --ignored
    #[test]
    #[ignore]
    fn measures_a_real_model() {
        let var = |k: &str| std::env::var(k).unwrap_or_default();
        let mut args = vec!["-m".to_string(), var("LF_TUNE_MODEL")];
        args.extend(var("LF_TUNE_ARGS").split_whitespace().map(String::from));
        let state = SharedTune::default();
        println!("{:#?}", run_trial(&state, &var("LF_TUNE_BIN"), &args));
        assert!(lock(&state).child.is_none());
    }
}
