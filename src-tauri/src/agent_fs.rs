use crate::paths::expand_tilde;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

const MAX_READ_BYTES: u64 = 200 * 1024; // 200 KB safety cap

fn canonical_root(root: &str) -> Result<PathBuf, String> {
    let expanded = expand_tilde(root.trim());
    if expanded.is_empty() {
        return Err(
            "No Agent folder attached. Attach a folder in the chat composer first.".to_string(),
        );
    }
    let path = PathBuf::from(&expanded);
    let canon = fs::canonicalize(&path)
        .map_err(|e| format!("Agent folder not found or inaccessible '{expanded}': {e}"))?;
    if !canon.is_dir() {
        return Err(format!("Agent root is not a directory: {expanded}"));
    }
    Ok(canon)
}

/// Safely resolves a relative path inside `root`, rejecting traversal (`..`)
/// or absolute paths that escape the attached workspace folder.
fn resolve_scoped_path(root: &Path, rel_path: &str, must_exist: bool) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim().replace('\\', "/");
    let cleaned = if trimmed.is_empty() || trimmed == "." || trimmed == "/" {
        PathBuf::new()
    } else {
        let p = Path::new(&trimmed);
        let mut safe = PathBuf::new();
        for comp in p.components() {
            match comp {
                Component::Normal(c) => safe.push(c),
                Component::CurDir => {}
                Component::ParentDir => {
                    return Err(
                        "Path traversal ('..') is blocked outside the attached Agent folder."
                            .to_string(),
                    );
                }
                Component::RootDir | Component::Prefix(_) => {
                    return Err("Use a relative path inside the attached Agent folder.".to_string());
                }
            }
        }
        safe
    };

    let candidate = root.join(&cleaned);
    if must_exist {
        let canon = fs::canonicalize(&candidate)
            .map_err(|e| format!("Path does not exist '{trimmed}': {e}"))?;
        if !canon.starts_with(root) {
            return Err("Resolved path escapes the attached Agent folder.".to_string());
        }
        return Ok(canon);
    }

    // For write / move destination: ensure nearest existing ancestor is inside root
    let mut check = candidate.as_path();
    while !check.exists() {
        match check.parent() {
            Some(parent) => check = parent,
            None => return Err("Invalid destination path.".to_string()),
        }
    }
    let canon_ancestor =
        fs::canonicalize(check).map_err(|e| format!("Failed resolving parent directory: {e}"))?;
    if !canon_ancestor.starts_with(root) {
        return Err("Destination path escapes the attached Agent folder.".to_string());
    }

    Ok(candidate)
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentDirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
}

#[tauri::command]
pub fn agent_list_dir(root: String, rel_path: String) -> Result<Vec<AgentDirEntry>, String> {
    let root_canon = canonical_root(&root)?;
    let target = resolve_scoped_path(&root_canon, &rel_path, true)?;
    if !target.is_dir() {
        return Err(format!("Not a directory: {rel_path}"));
    }

    let mut entries = Vec::new();
    let rd = fs::read_dir(&target).map_err(|e| format!("Failed reading directory: {e}"))?;
    for item in rd.flatten() {
        let path = item.path();
        let meta = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let name = item.file_name().to_string_lossy().into_owned();
        let rel = path
            .strip_prefix(&root_canon)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| name.clone());
        entries.push(AgentDirEntry {
            name,
            path: rel,
            is_dir: meta.is_dir(),
            size: if meta.is_file() { meta.len() } else { 0 },
        });
    }

    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(entries)
}

#[tauri::command]
pub fn agent_read_file(root: String, rel_path: String) -> Result<String, String> {
    let root_canon = canonical_root(&root)?;
    let target = resolve_scoped_path(&root_canon, &rel_path, true)?;
    if !target.is_file() {
        return Err(format!("Not a file: {rel_path}"));
    }
    let meta = fs::metadata(&target).map_err(|e| format!("Failed reading file metadata: {e}"))?;
    if meta.len() > MAX_READ_BYTES {
        return Err(format!(
            "File too large ({} bytes). Limit is {MAX_READ_BYTES} bytes.",
            meta.len()
        ));
    }
    fs::read_to_string(&target).map_err(|e| format!("Failed reading UTF-8 file: {e}"))
}

#[tauri::command]
pub fn agent_write_file(root: String, rel_path: String, content: String) -> Result<String, String> {
    let root_canon = canonical_root(&root)?;
    let target = resolve_scoped_path(&root_canon, &rel_path, false)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating parent directories: {e}"))?;
    }
    fs::write(&target, content.as_bytes()).map_err(|e| format!("Failed writing file: {e}"))?;
    Ok(format!(
        "Wrote {} bytes to {}",
        content.len(),
        target
            .strip_prefix(&root_canon)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or(rel_path)
    ))
}

#[tauri::command]
pub fn agent_move_path(root: String, from_path: String, to_path: String) -> Result<String, String> {
    let root_canon = canonical_root(&root)?;
    let src = resolve_scoped_path(&root_canon, &from_path, true)?;
    if src == root_canon {
        return Err("Refusing to move the attached root workspace folder.".to_string());
    }
    let dst = resolve_scoped_path(&root_canon, &to_path, false)?;
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating destination directory: {e}"))?;
    }
    fs::rename(&src, &dst)
        .map_err(|e| format!("Failed moving '{from_path}' -> '{to_path}': {e}"))?;
    Ok(format!("Moved '{from_path}' -> '{to_path}'"))
}

#[tauri::command]
pub fn agent_delete_file(root: String, rel_path: String) -> Result<String, String> {
    let root_canon = canonical_root(&root)?;
    let target = resolve_scoped_path(&root_canon, &rel_path, true)?;
    if target == root_canon {
        return Err("Refusing to delete the attached root workspace folder.".to_string());
    }
    if target.is_dir() {
        fs::remove_dir_all(&target).map_err(|e| format!("Failed deleting directory: {e}"))?;
    } else {
        fs::remove_file(&target).map_err(|e| format!("Failed deleting file: {e}"))?;
    }
    Ok(format!("Deleted '{rel_path}'"))
}

/// Executes a user-defined direct HTTP/webhook tool from Rust (avoids WebView CORS issues).
#[tauri::command]
pub async fn execute_http_tool(
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed_url = url.trim().to_string();
        if !trimmed_url.starts_with("http://") && !trimmed_url.starts_with("https://") {
            return Err("Custom tool URL must start with http:// or https://".to_string());
        }

        let curl_bin = if cfg!(windows) { "curl.exe" } else { "curl" };
        let mut cmd = Command::new(curl_bin);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let upper_method = method.trim().to_ascii_uppercase();
        cmd.args([
            "-sS",
            "--max-time",
            "30",
            "-X",
            if upper_method.is_empty() {
                "GET"
            } else {
                &upper_method
            },
        ]);

        for (k, v) in &headers {
            let key = k.trim();
            let val = v.trim();
            if !key.is_empty() && !val.is_empty() {
                cmd.arg("-H").arg(format!("{key}: {val}"));
            }
        }

        if let Some(payload) = body
            && !payload.trim().is_empty() && upper_method != "GET" {
                cmd.arg("-H").arg("Content-Type: application/json");
                cmd.arg("-d").arg(payload);
            }

        cmd.arg(&trimmed_url);

        let output = cmd
            .output()
            .map_err(|e| format!("Failed executing HTTP tool via curl: {e}"))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("HTTP tool failed: {err}"));
        }

        let text = String::from_utf8_lossy(&output.stdout).into_owned();
        if text.len() > 20_000 {
            Ok(format!("{}\n... [truncated]", &text[..20_000]))
        } else {
            Ok(text)
        }
    })
    .await
    .map_err(|e| format!("Failed joining HTTP tool task: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_path_traversal_and_root_delete() {
        let dir = std::env::temp_dir().join("llama_forge_agent_fs_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let root_str = dir.to_string_lossy().into_owned();

        assert!(agent_read_file(root_str.clone(), "../etc/passwd".into()).is_err());
        assert!(agent_read_file(root_str.clone(), "/etc/passwd".into()).is_err());
        assert!(agent_delete_file(root_str.clone(), ".".into()).is_err());
        assert!(agent_delete_file(root_str.clone(), "".into()).is_err());
        assert!(agent_move_path(root_str.clone(), ".".into(), "sub".into()).is_err());

        agent_write_file(root_str.clone(), "notes/hi.txt".into(), "hello".into()).unwrap();
        assert_eq!(
            agent_read_file(root_str.clone(), "notes/hi.txt".into()).unwrap(),
            "hello"
        );
        agent_move_path(root_str.clone(), "notes/hi.txt".into(), "moved.txt".into()).unwrap();
        assert_eq!(
            agent_read_file(root_str.clone(), "moved.txt".into()).unwrap(),
            "hello"
        );
        agent_delete_file(root_str.clone(), "moved.txt".into()).unwrap();
        assert!(agent_read_file(root_str, "moved.txt".into()).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
