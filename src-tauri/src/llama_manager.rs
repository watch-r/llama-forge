use crate::paths::expand_tilde;
use serde::Serialize;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const HEALTH_TIMEOUT: Duration = Duration::from_secs(60);
const HEALTH_POLL_INTERVAL: Duration = Duration::from_millis(500);
const STOP_GRACE_PERIOD: Duration = Duration::from_secs(3);
const STOP_POLL_INTERVAL: Duration = Duration::from_millis(100);
const DEPRECATED_FLAGS: &[&str] = &["--no-mmap", "--mlock"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LlamaStatus {
    Stopped,
    Starting,
    Running,
    Error,
}

#[derive(Debug, Clone, Serialize)]
pub struct LlamaStatusResponse {
    pub status: LlamaStatus,
    pub pid: Option<u32>,
    pub active_config_hash: Option<String>,
    pub port: Option<u16>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LlamaLogPayload {
    pub stream: &'static str,
    pub line: String,
}

pub struct LlamaState {
    pub status: LlamaStatus,
    pub pid: Option<u32>,
    pub active_config_hash: Option<String>,
    pub port: Option<u16>,
    pub last_error: Option<String>,
    child: Option<Child>,
}

impl Default for LlamaState {
    fn default() -> Self {
        Self {
            status: LlamaStatus::Stopped,
            pid: None,
            active_config_hash: None,
            port: None,
            last_error: None,
            child: None,
        }
    }
}

impl LlamaState {
    pub fn snapshot(&self) -> LlamaStatusResponse {
        LlamaStatusResponse {
            status: self.status,
            pid: self.pid,
            active_config_hash: self.active_config_hash.clone(),
            port: self.port,
            last_error: self.last_error.clone(),
        }
    }
}

/// Marks a running server as failed if its process has exited on its own, returning
/// the error message the first time this is noticed. Startup exits are handled by
/// `start_llama_server`, and a deliberate stop removes the child beforehand.
fn detect_server_exit(state: &mut LlamaState) -> Option<String> {
    if state.status != LlamaStatus::Running {
        return None;
    }
    let exit_status = state.child.as_mut()?.try_wait().ok()??;
    let msg = format!("llama-server stopped unexpectedly ({exit_status})");
    state.child = None;
    state.status = LlamaStatus::Error;
    state.pid = None;
    state.active_config_hash = None;
    state.last_error = Some(msg.clone());
    Some(msg)
}

fn normalize_args_and_detect_router(args: &[String]) -> (Vec<String>, bool) {
    let mut normalized = Vec::with_capacity(args.len());
    let mut router_mode = false;
    let mut i = 0;

    while i < args.len() {
        let arg = &args[i];
        if arg == "--models-dir" {
            normalized.push(arg.clone());
            if let Some(val) = args.get(i + 1) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    router_mode = true;
                }
                normalized.push(expand_tilde(trimmed));
                i += 2;
                continue;
            }
        } else if let Some(val) = arg.strip_prefix("--models-dir=") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                router_mode = true;
            }
            normalized.push(format!("--models-dir={}", expand_tilde(trimmed)));
            i += 1;
            continue;
        } else {
            normalized.push(arg.clone());
        }
        i += 1;
    }

    (normalized, router_mode)
}

fn compute_config_hash(
    binary_path: &str,
    model_path: &str,
    port: u16,
    args: &[String],
    router_mode: bool,
) -> String {
    // Deterministic FNV-1a 64-bit hash
    let mut hash: u64 = 0xcbf29ce484222325;
    let mut feed = |bytes: &[u8]| {
        for &b in bytes {
            hash ^= u64::from(b);
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(0x100000001b3);
    };

    feed(binary_path.as_bytes());
    if !router_mode {
        feed(model_path.as_bytes());
    }
    feed(&port.to_le_bytes());
    for arg in args {
        feed(arg.as_bytes());
    }

    format!("{hash:016x}")
}

fn emit_log(app: &AppHandle, stream: &'static str, line: impl Into<String>) {
    let _ = app.emit(
        "llama-log",
        LlamaLogPayload {
            stream,
            line: line.into(),
        },
    );
}

fn spawn_log_reader<R: Read + Send + 'static>(app: AppHandle, stream: &'static str, reader: R) {
    thread::spawn(move || {
        let buf_reader = BufReader::new(reader);
        for line in buf_reader.lines() {
            match line {
                Ok(text) => emit_log(&app, stream, text),
                Err(_) => break,
            }
        }
    });
}

fn check_health(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let timeout = Duration::from_millis(800);
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let req = format!(
        "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }

    let mut buf = [0u8; 64];
    let Ok(n) = stream.read(&mut buf) else {
        return false;
    };
    let header = String::from_utf8_lossy(&buf[..n]);
    header.starts_with("HTTP/1.1 200") || header.starts_with("HTTP/1.0 200")
}

fn terminate_child(mut child: Child) {
    let pid = child.id();

    #[cfg(unix)]
    {
        // Send SIGTERM first for graceful shutdown and VRAM release.
        unsafe {
            libc::kill(pid as libc::pid_t, libc::SIGTERM);
        }

        let deadline = Instant::now() + STOP_GRACE_PERIOD;
        loop {
            match child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) if Instant::now() < deadline => {
                    thread::sleep(STOP_POLL_INTERVAL);
                }
                _ => break,
            }
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = child.wait();
        return;
    }

    // Fallback to SIGKILL if still alive after grace period.
    #[cfg(not(windows))]
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

pub fn stop_llama_server_internal(state: &Arc<Mutex<LlamaState>>) -> LlamaStatusResponse {
    let (child, snapshot) = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        let child = guard.child.take();
        guard.status = LlamaStatus::Stopped;
        guard.pid = None;
        guard.active_config_hash = None;
        guard.port = None;
        guard.last_error = None;
        (child, guard.snapshot())
    };

    if let Some(child) = child {
        terminate_child(child);
    }

    snapshot
}

#[tauri::command]
pub async fn start_llama_server(
    app: AppHandle,
    state: State<'_, Arc<Mutex<LlamaState>>>,
    binary_path: String,
    model_path: String,
    port: u16,
    args: Vec<String>,
) -> Result<LlamaStatusResponse, String> {
    let binary_path = expand_tilde(binary_path.trim());
    let model_path = expand_tilde(model_path.trim());
    let (normalized_args, router_mode) = normalize_args_and_detect_router(&args);

    if binary_path.is_empty() {
        return Err("binary_path cannot be empty".to_string());
    }
    if !router_mode && model_path.is_empty() {
        return Err("model_path cannot be empty when --models-dir is not set".to_string());
    }
    if let Some(flag) = normalized_args
        .iter()
        .find(|arg| DEPRECATED_FLAGS.contains(&arg.as_str()))
    {
        return Err(format!("Deprecated llama.cpp flag is not allowed: {flag}"));
    }

    let state = Arc::clone(state.inner());

    tauri::async_runtime::spawn_blocking(move || {
        // Ensure no previous llama-server instance is still running.
        stop_llama_server_internal(&state);

        let config_hash =
            compute_config_hash(&binary_path, &model_path, port, &normalized_args, router_mode);

        let mut cmd = Command::new(&binary_path);
        if !router_mode {
            cmd.arg("-m").arg(&model_path);
        }
        cmd.arg("--port")
            .arg(port.to_string())
            .args(&normalized_args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let summary = if router_mode {
            format!(
                "Spawning (router mode): {binary_path} --port {port} {}",
                normalized_args.join(" ")
            )
        } else {
            format!(
                "Spawning: {binary_path} -m {model_path} --port {port} {}",
                normalized_args.join(" ")
            )
        };
        emit_log(&app, "system", summary.trim().to_string());

        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(err) => {
                let msg = format!("Failed to spawn llama-server: {err}");
                let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                guard.status = LlamaStatus::Error;
                guard.pid = None;
                guard.active_config_hash = None;
                guard.port = Some(port);
                guard.last_error = Some(msg.clone());
                emit_log(&app, "system", &msg);
                return Err(msg);
            }
        };

        let pid = child.id();
        if let Some(stdout) = child.stdout.take() {
            spawn_log_reader(app.clone(), "stdout", stdout);
        }
        if let Some(stderr) = child.stderr.take() {
            spawn_log_reader(app.clone(), "stderr", stderr);
        }

        {
            let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
            guard.status = LlamaStatus::Starting;
            guard.pid = Some(pid);
            guard.active_config_hash = Some(config_hash);
            guard.port = Some(port);
            guard.last_error = None;
            guard.child = Some(child);
        }

        emit_log(
            &app,
            "system",
            format!("Process started (pid={pid}), polling http://127.0.0.1:{port}/health..."),
        );

        let deadline = Instant::now() + HEALTH_TIMEOUT;
        loop {
            // Check if stopped or replaced, or if child exited prematurely.
            {
                let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                if guard.pid != Some(pid) || guard.status != LlamaStatus::Starting {
                    return Ok(guard.snapshot());
                }

                if let Some(child) = guard.child.as_mut() {
                    match child.try_wait() {
                        Ok(Some(exit_status)) => {
                            let msg = format!(
                                "llama-server exited before becoming healthy (status: {exit_status})"
                            );
                            guard.child = None;
                            guard.status = LlamaStatus::Error;
                            guard.pid = None;
                            guard.last_error = Some(msg.clone());
                            emit_log(&app, "system", &msg);
                            return Err(msg);
                        }
                        Ok(None) => {}
                        Err(err) => {
                            let msg = format!("Failed to poll llama-server process status: {err}");
                            guard.child = None;
                            guard.status = LlamaStatus::Error;
                            guard.pid = None;
                            guard.last_error = Some(msg.clone());
                            emit_log(&app, "system", &msg);
                            return Err(msg);
                        }
                    }
                }
            }

            if check_health(port) {
                let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                if guard.pid == Some(pid) && guard.status == LlamaStatus::Starting {
                    guard.status = LlamaStatus::Running;
                    guard.last_error = None;
                    let snapshot = guard.snapshot();
                    drop(guard);
                    emit_log(&app, "system", format!("llama-server is ready on port {port}"));
                    return Ok(snapshot);
                }
                return Ok(guard.snapshot());
            }

            if Instant::now() >= deadline {
                let msg = format!(
                    "Health check timed out after {}s on port {port}",
                    HEALTH_TIMEOUT.as_secs()
                );
                stop_llama_server_internal(&state);
                let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
                guard.status = LlamaStatus::Error;
                guard.port = Some(port);
                guard.last_error = Some(msg.clone());
                drop(guard);
                emit_log(&app, "system", &msg);
                return Err(msg);
            }

            thread::sleep(HEALTH_POLL_INTERVAL);
        }
    })
    .await
    .map_err(|err| format!("Failed to join start task: {err}"))?
}

#[tauri::command]
pub async fn stop_llama_server(
    app: AppHandle,
    state: State<'_, Arc<Mutex<LlamaState>>>,
) -> Result<LlamaStatusResponse, String> {
    let state = Arc::clone(state.inner());
    let snapshot = tauri::async_runtime::spawn_blocking(move || stop_llama_server_internal(&state))
        .await
        .map_err(|err| format!("Failed to join stop task: {err}"))?;
    emit_log(&app, "system", "llama-server stopped");
    Ok(snapshot)
}

#[tauri::command]
pub fn get_llama_status(
    app: AppHandle,
    state: State<'_, Arc<Mutex<LlamaState>>>,
) -> LlamaStatusResponse {
    let (exit_msg, snapshot) = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        (detect_server_exit(&mut guard), guard.snapshot())
    };
    if let Some(msg) = exit_msg {
        emit_log(&app, "system", msg);
    }
    snapshot
}

#[derive(Debug, Clone, Serialize)]
pub struct RuntimeDefaults {
    pub os: &'static str,
    pub binary_path: String,
    pub models_dir: String,
    pub device: String,
}

#[tauri::command]
pub fn get_runtime_defaults() -> RuntimeDefaults {
    #[cfg(windows)]
    {
        return RuntimeDefaults {
            os: "windows",
            binary_path: "llama-server.exe".to_string(),
            models_dir: "~\\models".to_string(),
            device: "Vulkan0".to_string(),
        };
    }
    #[cfg(target_os = "macos")]
    {
        return RuntimeDefaults {
            os: "macos",
            binary_path: "llama-server".to_string(),
            models_dir: "~/models".to_string(),
            device: "MTL0".to_string(),
        };
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        RuntimeDefaults {
            os: "linux",
            binary_path: "~/llama.cpp/build/bin/llama-server".to_string(),
            models_dir: "~/Projects/python_projects/models".to_string(),
            device: "Vulkan0".to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_router_mode_and_hash_ignores_model_path() {
        let args = vec!["--models-dir".into(), "/tmp/models".into(), "--ctx-size".into(), "4096".into()];
        let (norm, router) = normalize_args_and_detect_router(&args);
        assert!(router);
        assert_eq!(norm.len(), 4);

        let h1 = compute_config_hash("llama-server", "model-a.gguf", 9931, &norm, true);
        let h2 = compute_config_hash("llama-server", "model-b.gguf", 9931, &norm, true);
        assert_eq!(h1, h2);

        let h3 = compute_config_hash("llama-server", "model-a.gguf", 9931, &[], false);
        let h4 = compute_config_hash("llama-server", "model-b.gguf", 9931, &[], false);
        assert_ne!(h3, h4);
    }

    #[cfg(unix)]
    fn running_state(program: &str, args: &[&str]) -> LlamaState {
        let child = Command::new(program).args(args).spawn().unwrap();
        LlamaState {
            status: LlamaStatus::Running,
            pid: Some(child.id()),
            active_config_hash: Some("hash".into()),
            port: Some(9931),
            last_error: None,
            child: Some(child),
        }
    }

    #[cfg(unix)]
    #[test]
    fn reports_error_when_running_server_exits() {
        let mut state = running_state("sh", &["-c", "exit 3"]);
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut message = None;
        while message.is_none() && Instant::now() < deadline {
            message = detect_server_exit(&mut state);
            thread::sleep(Duration::from_millis(10));
        }

        assert!(message.expect("exit was not detected").contains("exit status: 3"));
        assert_eq!(state.status, LlamaStatus::Error);
        assert_eq!(state.pid, None);
        assert_eq!(state.active_config_hash, None);
        assert!(state.last_error.is_some());
        assert_eq!(detect_server_exit(&mut state), None, "exit is reported once");
    }

    #[cfg(unix)]
    #[test]
    fn keeps_running_status_while_server_is_alive() {
        let mut state = running_state("sleep", &["30"]);

        assert_eq!(detect_server_exit(&mut state), None);
        assert_eq!(state.status, LlamaStatus::Running);

        let mut child = state.child.take().unwrap();
        child.kill().unwrap();
        child.wait().unwrap();
    }
}
