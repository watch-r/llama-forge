use crate::paths::expand_tilde;
use crate::text::truncate_utf8;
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

/// Normalizes a workspace-relative path, rejecting traversal (`..`) and absolute paths.
fn clean_relative_path(rel_path: &str) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim().replace('\\', "/");
    let mut safe = PathBuf::new();
    if trimmed == "/" {
        return Ok(safe);
    }
    for comp in Path::new(&trimmed).components() {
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
    Ok(safe)
}

/// Resolves an existing entry without following it if it is itself a symlink, so
/// delete and move act on the link rather than on whatever it points to.
fn resolve_scoped_entry(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let cleaned = clean_relative_path(rel_path)?;
    let (Some(parent), Some(name)) = (cleaned.parent(), cleaned.file_name()) else {
        return Ok(root.to_path_buf());
    };
    let entry = resolve_scoped_path(root, &parent.to_string_lossy(), true)?.join(name);
    fs::symlink_metadata(&entry).map_err(|e| format!("Path does not exist '{rel_path}': {e}"))?;
    Ok(entry)
}

/// Safely resolves a relative path inside `root`, following symlinks and rejecting
/// any path that escapes the attached workspace folder.
fn resolve_scoped_path(root: &Path, rel_path: &str, must_exist: bool) -> Result<PathBuf, String> {
    let cleaned = clean_relative_path(rel_path)?;
    let candidate = root.join(&cleaned);
    if must_exist {
        let canon = fs::canonicalize(&candidate)
            .map_err(|e| format!("Path does not exist '{rel_path}': {e}"))?;
        if !canon.starts_with(root) {
            return Err("Resolved path escapes the attached Agent folder.".to_string());
        }
        return Ok(canon);
    }

    // For write / move destination: ensure nearest existing ancestor is inside root.
    // symlink_metadata (unlike exists) also sees dangling symlinks, which then fail to
    // canonicalize below instead of being written through to a target outside root.
    let mut check = candidate.as_path();
    while fs::symlink_metadata(check).is_err() {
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
    let src = resolve_scoped_entry(&root_canon, &from_path)?;
    if src == root_canon {
        return Err("Refusing to move the attached root workspace folder.".to_string());
    }
    let dst = resolve_scoped_path(&root_canon, &to_path, false)?;
    if fs::symlink_metadata(&dst).is_ok() {
        return Err(format!(
            "Destination '{to_path}' already exists. Choose another name or delete it first."
        ));
    }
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
    let target = resolve_scoped_entry(&root_canon, &rel_path)?;
    if target == root_canon {
        return Err("Refusing to delete the attached root workspace folder.".to_string());
    }
    if target.is_dir() && !target.is_symlink() {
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
            Ok(format!("{}\n... [truncated]", truncate_utf8(&text, 20_000)))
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

    /// Creates `<temp>/<name>/root`, returning (outer dir, root dir, root string).
    #[cfg(unix)]
    fn workspace(name: &str) -> (PathBuf, PathBuf, String) {
        let outer = std::env::temp_dir().join(format!("llama_forge_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&outer);
        let root = outer.join("root");
        fs::create_dir_all(&root).unwrap();
        let root_str = root.to_string_lossy().into_owned();
        (outer, root, root_str)
    }

    #[cfg(unix)]
    #[test]
    fn write_refuses_dangling_symlink_out_of_root() {
        let (outer, root, root_str) = workspace("dangling_write");
        let outside = outer.join("outside.txt");
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();

        let result = agent_write_file(root_str, "link".into(), "x".into());

        assert!(!outside.exists(), "write escaped the workspace");
        assert!(result.is_err());
        let _ = fs::remove_dir_all(&outer);
    }

    #[cfg(unix)]
    #[test]
    fn delete_removes_symlink_but_keeps_its_target() {
        let (outer, root, root_str) = workspace("delete_link");
        fs::create_dir(root.join("real")).unwrap();
        fs::write(root.join("real/file"), "x").unwrap();
        std::os::unix::fs::symlink(root.join("real"), root.join("alias")).unwrap();

        agent_delete_file(root_str, "alias".into()).unwrap();

        assert!(root.join("real/file").exists(), "symlink target was deleted");
        assert!(fs::symlink_metadata(root.join("alias")).is_err());
        let _ = fs::remove_dir_all(&outer);
    }

    #[cfg(unix)]
    #[test]
    fn delete_refuses_path_through_symlinked_parent_outside_root() {
        let (outer, root, root_str) = workspace("delete_via_link");
        fs::create_dir(outer.join("other")).unwrap();
        fs::write(outer.join("other/file"), "x").unwrap();
        std::os::unix::fs::symlink(outer.join("other"), root.join("alias")).unwrap();

        assert!(agent_delete_file(root_str, "alias/file".into()).is_err());

        assert!(outer.join("other/file").exists());
        let _ = fs::remove_dir_all(&outer);
    }

    #[cfg(unix)]
    #[test]
    fn move_renames_symlink_but_keeps_its_target() {
        let (outer, root, root_str) = workspace("move_link");
        fs::write(root.join("real"), "x").unwrap();
        std::os::unix::fs::symlink(root.join("real"), root.join("alias")).unwrap();

        agent_move_path(root_str, "alias".into(), "renamed".into()).unwrap();

        assert!(root.join("real").exists(), "symlink target was moved");
        assert!(fs::symlink_metadata(root.join("alias")).is_err());
        assert!(fs::symlink_metadata(root.join("renamed")).unwrap().is_symlink());
        let _ = fs::remove_dir_all(&outer);
    }

    #[cfg(unix)]
    #[test]
    fn move_refuses_to_overwrite_existing_destination() {
        let (outer, root, root_str) = workspace("move_overwrite");
        fs::write(root.join("a"), "A").unwrap();
        fs::write(root.join("b"), "B").unwrap();

        let result = agent_move_path(root_str, "a".into(), "b".into());

        assert_eq!(fs::read_to_string(root.join("b")).unwrap(), "B");
        assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "A");
        assert!(result.is_err());
        let _ = fs::remove_dir_all(&outer);
    }

    #[test]
    fn http_tool_truncates_long_non_ascii_response() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        // Byte 20,000 falls inside an 'é'.
        let body = format!("a{}", "é".repeat(15_000));
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0u8; 2048]);
            let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(body.as_bytes()).unwrap();
        });

        let result = tauri::async_runtime::block_on(execute_http_tool(
            "GET".into(),
            url,
            HashMap::new(),
            None,
        ));
        server.join().unwrap();

        let text = result.unwrap();
        assert!(text.ends_with("é\n... [truncated]"));
        assert!(text.len() <= 20_000 + "\n... [truncated]".len());
    }
}
