use crate::paths::expand_tilde;
use crate::text::truncate_utf8;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const STOP_GRACE_PERIOD: Duration = Duration::from_secs(3);
const STOP_POLL_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub transport: String, // "stdio" | "http"
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct McpToolInfo {
    pub server_id: String,
    pub server_name: String,
    pub server_slug: String,
    pub name: String,
    pub namespaced_name: String,
    pub description: String,
    pub input_schema: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct McpConnectResult {
    pub server_id: String,
    pub server_slug: String,
    pub transport: String,
    pub tools: Vec<McpToolInfo>,
}

struct StdioConnection {
    child: Child,
    stdin: ChildStdin,
    responses: Receiver<Value>,
    next_id: u64,
}

struct HttpConnection {
    url: String,
    headers: HashMap<String, String>,
    session_id: Option<String>,
    next_id: u64,
}

enum McpTransportConn {
    Stdio(StdioConnection),
    Http(HttpConnection),
}

struct ActiveMcpServer {
    config: McpServerConfig,
    slug: String,
    conn: McpTransportConn,
    tools: Vec<McpToolInfo>,
}

#[derive(Default)]
pub struct McpState {
    servers: HashMap<String, ActiveMcpServer>,
}

fn resolve_command_for_os(cmd: &str) -> String {
    #[cfg(windows)]
    {
        let lower = cmd.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "npx" | "npm" | "uvx" | "node" | "pnpm" | "yarn"
        ) {
            if lower != "node" {
                return format!("{cmd}.cmd");
            }
        }
    }
    cmd.to_string()
}

pub fn slugify(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut last_underscore = false;
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_underscore = false;
        } else if !last_underscore && !out.is_empty() {
            out.push('_');
            last_underscore = true;
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "mcp".to_string()
    } else {
        trimmed
    }
}

fn terminate_child(mut child: Child) {
    let pid = child.id();

    #[cfg(unix)]
    {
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

    #[cfg(not(windows))]
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn stdio_send_notification(
    conn: &mut StdioConnection,
    method: &str,
    params: Value,
) -> Result<(), String> {
    let msg = json!({
        "jsonrpc": "2.0",
        "method": method,
        "params": params,
    });
    let serialized = serde_json::to_string(&msg).map_err(|e| e.to_string())?;
    conn.stdin
        .write_all(format!("{serialized}\n").as_bytes())
        .map_err(|e| format!("Failed writing to MCP stdin: {e}"))?;
    conn.stdin
        .flush()
        .map_err(|e| format!("Failed flushing MCP stdin: {e}"))?;
    Ok(())
}

fn stdio_request(conn: &mut StdioConnection, method: &str, params: Value) -> Result<Value, String> {
    let id = conn.next_id;
    conn.next_id += 1;

    let msg = json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params,
    });
    let serialized = serde_json::to_string(&msg).map_err(|e| e.to_string())?;
    conn.stdin
        .write_all(format!("{serialized}\n").as_bytes())
        .map_err(|e| format!("Failed writing to MCP stdin: {e}"))?;
    conn.stdin
        .flush()
        .map_err(|e| format!("Failed flushing MCP stdin: {e}"))?;

    let deadline = Instant::now() + REQUEST_TIMEOUT;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(format!(
                "MCP request '{method}' timed out after {}s",
                REQUEST_TIMEOUT.as_secs()
            ));
        }
        let val = conn
            .responses
            .recv_timeout(remaining)
            .map_err(|_| format!("MCP server closed or timed out on '{method}'"))?;
        if val.get("id").and_then(|v| v.as_u64()) == Some(id) {
            if let Some(err) = val.get("error") {
                return Err(format!("MCP error on '{method}': {err}"));
            }
            return Ok(val.get("result").cloned().unwrap_or(Value::Null));
        }
        // Ignore notifications or mismatched ids
    }
}

fn parse_http_json_rpc_body(raw_body: &str) -> Result<Value, String> {
    let trimmed = raw_body.trim();
    if trimmed.is_empty() {
        return Ok(Value::Null);
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        return Ok(val);
    }
    // Streamable HTTP SSE format: pick last data: line containing valid JSON
    let mut last_val: Option<Value> = None;
    for line in trimmed.lines() {
        let l = line.trim();
        if let Some(data) = l.strip_prefix("data:") {
            let d = data.trim();
            if d.is_empty() || d == "[DONE]" {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(d) {
                last_val = Some(val);
            }
        }
    }
    last_val.ok_or_else(|| format!("Invalid MCP HTTP response: {}", truncate_utf8(trimmed, 200)))
}

fn http_post_json_rpc(
    conn: &mut HttpConnection,
    method: &str,
    params: Value,
    is_notification: bool,
) -> Result<Value, String> {
    let id = if is_notification {
        None
    } else {
        let cur = conn.next_id;
        conn.next_id += 1;
        Some(cur)
    };

    let body = if let Some(req_id) = id {
        json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params,
        })
    } else {
        json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        })
    };
    let payload = serde_json::to_string(&body).map_err(|e| e.to_string())?;

    let curl_bin = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut cmd = Command::new(curl_bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.args([
        "-sS",
        "-i",
        "--max-time",
        &REQUEST_TIMEOUT.as_secs().to_string(),
        "-X",
        "POST",
        "-H",
        "Content-Type: application/json",
        "-H",
        "Accept: application/json, text/event-stream",
    ]);
    for (k, v) in &conn.headers {
        let key = k.trim();
        let val = v.trim();
        if !key.is_empty() && !val.is_empty() {
            cmd.arg("-H").arg(format!("{key}: {val}"));
        }
    }
    if let Some(sid) = &conn.session_id {
        cmd.arg("-H").arg(format!("Mcp-Session-Id: {sid}"));
    }
    cmd.arg("-d").arg(&payload).arg(&conn.url);

    let output = cmd
        .output()
        .map_err(|e| format!("Failed invoking curl for HTTP MCP transport: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("MCP HTTP request failed: {stderr}"));
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let (headers_part, body_part) = if let Some(idx) = raw.find("\r\n\r\n") {
        (&raw[..idx], &raw[idx + 4..])
    } else if let Some(idx) = raw.find("\n\n") {
        (&raw[..idx], &raw[idx + 2..])
    } else {
        ("", raw.as_ref())
    };

    for line in headers_part.lines() {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("mcp-session-id:")
            && let Some((_, val)) = line.split_once(':')
        {
            conn.session_id = Some(val.trim().to_string());
        }
    }

    if is_notification {
        return Ok(Value::Null);
    }

    let val = parse_http_json_rpc_body(body_part)?;
    if let Some(err) = val.get("error") {
        return Err(format!("MCP HTTP error on '{method}': {err}"));
    }
    Ok(val.get("result").cloned().unwrap_or(Value::Null))
}

fn send_request(conn: &mut McpTransportConn, method: &str, params: Value) -> Result<Value, String> {
    match conn {
        McpTransportConn::Stdio(stdio) => stdio_request(stdio, method, params),
        McpTransportConn::Http(http) => http_post_json_rpc(http, method, params, false),
    }
}

fn send_notification(
    conn: &mut McpTransportConn,
    method: &str,
    params: Value,
) -> Result<(), String> {
    match conn {
        McpTransportConn::Stdio(stdio) => stdio_send_notification(stdio, method, params),
        McpTransportConn::Http(http) => {
            let _ = http_post_json_rpc(http, method, params, true)?;
            Ok(())
        }
    }
}

fn parse_tools_list(
    server_id: &str,
    server_name: &str,
    slug: &str,
    result: &Value,
) -> Vec<McpToolInfo> {
    let Some(arr) = result.get("tools").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let name = item.get("name")?.as_str()?.to_string();
            let description = item
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let input_schema = item
                .get("inputSchema")
                .cloned()
                .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
            Some(McpToolInfo {
                server_id: server_id.to_string(),
                server_name: server_name.to_string(),
                server_slug: slug.to_string(),
                namespaced_name: format!("{slug}__{name}"),
                name,
                description,
                input_schema,
            })
        })
        .collect()
}

pub fn disconnect_all_internal(state: &Arc<Mutex<McpState>>) {
    let children: Vec<Child> = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        let mut out = Vec::new();
        for (_, server) in guard.servers.drain() {
            if let McpTransportConn::Stdio(stdio) = server.conn {
                out.push(stdio.child);
            }
        }
        out
    };

    for child in children {
        terminate_child(child);
    }
}

pub fn disconnect_one_internal(state: &Arc<Mutex<McpState>>, id: &str) {
    let child = {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .servers
            .remove(id)
            .and_then(|server| match server.conn {
                McpTransportConn::Stdio(stdio) => Some(stdio.child),
                McpTransportConn::Http(_) => None,
            })
    };
    if let Some(child) = child {
        terminate_child(child);
    }
}

#[tauri::command]
pub async fn mcp_connect(
    state: State<'_, Arc<Mutex<McpState>>>,
    config: McpServerConfig,
) -> Result<McpConnectResult, String> {
    let state = Arc::clone(state.inner());

    tauri::async_runtime::spawn_blocking(move || {
        disconnect_one_internal(&state, &config.id);

        let slug = slugify(&config.name);
        let mut conn = if config.transport == "http" {
            let url = config.url.trim().to_string();
            if url.is_empty() {
                return Err("HTTP MCP server URL cannot be empty".to_string());
            }
            McpTransportConn::Http(HttpConnection {
                url,
                headers: config.headers.clone(),
                session_id: None,
                next_id: 1,
            })
        } else {
            let cmd_path = resolve_command_for_os(&expand_tilde(config.command.trim()));
            if cmd_path.is_empty() {
                return Err("Stdio MCP command cannot be empty".to_string());
            }
            let expanded_args: Vec<String> = config.args.iter().map(|a| expand_tilde(a)).collect();

            let mut cmd = Command::new(&cmd_path);
            cmd.args(&expanded_args)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
            for (k, v) in &config.env {
                cmd.env(k, v);
            }

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn MCP server '{cmd_path}': {e}"))?;
            let stdin = child
                .stdin
                .take()
                .ok_or_else(|| "Failed to open MCP stdin".to_string())?;
            let stdout = child
                .stdout
                .take()
                .ok_or_else(|| "Failed to open MCP stdout".to_string())?;

            let (tx, rx) = mpsc::channel::<Value>();
            thread::spawn(move || {
                let reader = BufReader::new(stdout);
                for line in reader.lines() {
                    let Ok(text) = line else { break };
                    let trimmed = text.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(val) = serde_json::from_str::<Value>(trimmed)
                        && tx.send(val).is_err()
                    {
                        break;
                    }
                }
            });

            McpTransportConn::Stdio(StdioConnection {
                child,
                stdin,
                responses: rx,
                next_id: 1,
            })
        };

        // MCP initialize handshake
        let _init_result = send_request(
            &mut conn,
            "initialize",
            json!({
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {
                    "name": "llama-forge",
                    "version": "0.1.0"
                }
            }),
        )?;

        let _ = send_notification(&mut conn, "notifications/initialized", json!({}));

        let tools_res = send_request(&mut conn, "tools/list", json!({}))?;
        let tools = parse_tools_list(&config.id, &config.name, &slug, &tools_res);

        let result = McpConnectResult {
            server_id: config.id.clone(),
            server_slug: slug.clone(),
            transport: config.transport.clone(),
            tools: tools.clone(),
        };

        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        guard.servers.insert(
            config.id.clone(),
            ActiveMcpServer {
                config,
                slug,
                conn,
                tools,
            },
        );

        Ok(result)
    })
    .await
    .map_err(|e| format!("Failed joining mcp_connect task: {e}"))?
}

#[tauri::command]
pub async fn mcp_disconnect(
    state: State<'_, Arc<Mutex<McpState>>>,
    id: String,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        disconnect_one_internal(&state, &id);
    })
    .await
    .map_err(|e| format!("Failed joining mcp_disconnect task: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn mcp_list_tools(
    state: State<'_, Arc<Mutex<McpState>>>,
    id: String,
) -> Result<Vec<McpToolInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        let server = guard
            .servers
            .get_mut(&id)
            .ok_or_else(|| format!("MCP server '{id}' is not connected"))?;
        let res = send_request(&mut server.conn, "tools/list", json!({}))?;
        let tools = parse_tools_list(&server.config.id, &server.config.name, &server.slug, &res);
        server.tools = tools.clone();
        Ok(tools)
    })
    .await
    .map_err(|e| format!("Failed joining mcp_list_tools task: {e}"))?
}

#[tauri::command]
pub async fn mcp_call_tool(
    state: State<'_, Arc<Mutex<McpState>>>,
    id: String,
    tool_name: String,
    arguments_json: String,
) -> Result<Value, String> {
    let state = Arc::clone(state.inner());
    let args: Value = if arguments_json.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(&arguments_json)
            .map_err(|e| format!("Invalid tool arguments JSON: {e}"))?
    };

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = state.lock().unwrap_or_else(|e| e.into_inner());
        let server = guard
            .servers
            .get_mut(&id)
            .ok_or_else(|| format!("MCP server '{id}' is not connected"))?;
        send_request(
            &mut server.conn,
            "tools/call",
            json!({
                "name": tool_name,
                "arguments": args,
            }),
        )
    })
    .await
    .map_err(|e| format!("Failed joining mcp_call_tool task: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugifies_server_names() {
        assert_eq!(slugify("My Coolify MCP!"), "my_coolify_mcp");
        assert_eq!(slugify("___"), "mcp");
    }

    #[test]
    fn parses_sse_and_json_rpc_bodies() {
        let json_body = r#"{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}"#;
        let parsed = parse_http_json_rpc_body(json_body).unwrap();
        assert_eq!(parsed["id"], 1);

        let sse_body =
            "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":true}}\n\n";
        let parsed_sse = parse_http_json_rpc_body(sse_body).unwrap();
        assert_eq!(parsed_sse["id"], 2);
    }

    #[test]
    fn reports_invalid_non_ascii_body_without_panicking() {
        let body = format!("a{}", "é".repeat(200));
        let err = parse_http_json_rpc_body(&body).unwrap_err();
        assert!(err.starts_with("Invalid MCP HTTP response: aé"));
    }
}
