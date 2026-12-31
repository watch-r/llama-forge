//! Agent changes to files: preview, apply with a saved copy, and undo.
//!
//! Every change gets a record in the app's data folder before it runs, so it can be
//! undone later, also after a restart. A change only runs if the file still is what
//! the user reviewed, and an undo never overwrites edits made since.

use crate::agent_fs::{canonical_root, resolve_scoped_entry, resolve_scoped_path};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// Larger files and folders are not copied; the preview says so before approval.
const MAX_COPY_BYTES: u64 = 500 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_CHANGES: usize = 50;
const MAX_AGE_MS: u64 = 30 * 24 * 60 * 60 * 1000;
const MAX_PREVIEW_BYTES: u64 = 200 * 1024;
const MAX_LISTED_FILES: usize = 12;

/// The frontend looks for this text to ask for a second review.
const STALE: &str = "Changed since review";

/// One change at a time: checks and file operations must not interleave.
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Create,
    Edit,
    Move,
    Delete,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Change {
    pub id: String,
    pub root: PathBuf,
    pub kind: ChangeKind,
    pub path: String,
    pub to: Option<String>,
    pub time_ms: u64,
    bytes: u64,
    /// What the file looks like after a create or edit.
    after: Option<String>,
    /// Folders made for this change, deepest first.
    created_dirs: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Applied {
    pub message: String,
    /// Missing when no copy could be kept.
    pub change_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Preview {
    pub kind: ChangeKind,
    pub fingerprint: String,
    /// Current text, unless it is binary, too long or a folder.
    pub old_text: Option<String>,
    pub is_dir: bool,
    pub files: usize,
    pub bytes: u64,
    pub listed: Vec<String>,
    pub undoable: bool,
}

fn fnv(hash: u64, bytes: &[u8]) -> u64 {
    bytes.iter().fold(hash, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}
const FNV_START: u64 = 0xcbf2_9ce4_8422_2325;

fn text_fingerprint(content: &[u8]) -> String {
    format!("file:{}:{:x}", content.len(), fnv(FNV_START, content))
}

#[derive(Default)]
struct Snapshot {
    fingerprint: String,
    exists: bool,
    is_dir: bool,
    files: usize,
    bytes: u64,
    listed: Vec<String>,
}

/// Describes a path without following symlinks.
fn snapshot(path: &Path) -> Result<Snapshot, String> {
    let fail = |e: std::io::Error| format!("Failed reading '{}': {e}", path.display());
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Snapshot { fingerprint: "missing".into(), ..Default::default() });
        }
        Err(e) => return Err(fail(e)),
    };
    if meta.is_dir() {
        let mut snap = Snapshot { exists: true, is_dir: true, ..Default::default() };
        let mut hash = FNV_START;
        walk(path, path, &mut snap, &mut hash).map_err(fail)?;
        snap.fingerprint = format!("dir:{hash:x}");
        return Ok(snap);
    }
    let fingerprint = if meta.is_file() && meta.len() <= MAX_COPY_BYTES {
        let mut file = File::open(path).map_err(fail)?;
        let (mut hash, mut len, mut buf) = (FNV_START, 0u64, vec![0u8; 64 * 1024]);
        loop {
            let n = file.read(&mut buf).map_err(fail)?;
            if n == 0 {
                break;
            }
            hash = fnv(hash, &buf[..n]);
            len += n as u64;
        }
        format!("file:{len}:{hash:x}")
    } else {
        format!("other:{:x}", fnv_meta(FNV_START, path, &meta))
    };
    Ok(Snapshot {
        fingerprint,
        exists: true,
        files: 1,
        bytes: meta.len(),
        ..Default::default()
    })
}

fn fnv_meta(hash: u64, path: &Path, meta: &fs::Metadata) -> u64 {
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    let link = fs::read_link(path).unwrap_or_default();
    let hash = fnv(hash, &meta.len().to_le_bytes());
    let hash = fnv(hash, &modified.to_le_bytes());
    fnv(hash, link.to_string_lossy().as_bytes())
}

fn walk(base: &Path, dir: &Path, snap: &mut Snapshot, hash: &mut u64) -> std::io::Result<()> {
    let mut paths = fs::read_dir(dir)?
        .map(|e| e.map(|e| e.path()))
        .collect::<Result<Vec<_>, _>>()?;
    paths.sort();
    for path in paths {
        let meta = fs::symlink_metadata(&path)?;
        let rel = relative(base, &path);
        *hash = fnv(*hash, rel.as_bytes());
        if meta.is_dir() {
            walk(base, &path, snap, hash)?;
        } else {
            *hash = fnv_meta(*hash, &path, &meta);
            snap.files += 1;
            snap.bytes += meta.len();
            if snap.listed.len() < MAX_LISTED_FILES {
                snap.listed.push(rel);
            }
        }
    }
    Ok(())
}

fn relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(from)?;
    if meta.is_dir() {
        fs::create_dir(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            copy_tree(&entry.path(), &to.join(entry.file_name()))?;
        }
        fs::set_permissions(to, meta.permissions())
    } else if meta.is_file() {
        fs::copy(from, to).map(|_| ())
    } else {
        #[cfg(unix)]
        if meta.is_symlink() {
            return std::os::unix::fs::symlink(fs::read_link(from)?, to);
        }
        Err(std::io::Error::other("this kind of file cannot be copied"))
    }
}

fn remove(path: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(path)?.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

/// Moves a path, also between disks. On failure the original is where it was.
fn relocate(from: &Path, to: &Path) -> Result<(), String> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if let Err(e) = copy_tree(from, to) {
        let _ = remove(to);
        return Err(format!("Failed copying '{}': {e}", from.display()));
    }
    // Rename first, so a removal that stops halfway never leaves half of the original
    let name = from.file_name().unwrap_or_default().to_string_lossy();
    let aside = from.with_file_name(format!(".{name}.llama-forge-removing"));
    if let Err(e) = fs::rename(from, &aside) {
        let _ = remove(to);
        return Err(format!("Failed removing '{}': {e}", from.display()));
    }
    let _ = remove(&aside);
    Ok(())
}

/// Creates missing parent folders and returns them, deepest first.
fn make_parents(root: &Path, target: &Path) -> Result<Vec<String>, String> {
    let missing: Vec<String> = target
        .ancestors()
        .skip(1)
        .take_while(|p| !exists(p))
        .map(|p| relative(root, p))
        .collect();
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent folders: {e}"))?;
    }
    Ok(missing)
}

/// Removes folders made for a change, as long as they are empty.
fn remove_empty_dirs(root: &Path, dirs: &[String]) {
    for dir in dirs {
        if let Ok(path) = resolve_scoped_path(root, dir, true) {
            let _ = fs::remove_dir(path);
        }
    }
}

/// Records of past changes: one folder each, with `change.json` and maybe `copy`.
struct Store(PathBuf);

impl Store {
    fn dir(&self, id: &str) -> PathBuf {
        self.0.join(id)
    }

    fn copy_path(&self, id: &str) -> PathBuf {
        self.dir(id).join("copy")
    }

    fn begin(&self) -> Result<(String, u64), String> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let now = now_ms();
        let id = format!("{now:015}-{:06}", NEXT.fetch_add(1, Ordering::Relaxed) % 1_000_000);
        fs::create_dir_all(&self.0)
            .and_then(|()| fs::create_dir(self.dir(&id)))
            .map_err(|e| format!("Nothing was changed: no undo copy could be saved ({e})"))?;
        Ok((id, now))
    }

    fn save(&self, change: &Change) -> Result<(), String> {
        let json = serde_json::to_vec(change).map_err(|e| e.to_string())?;
        fs::write(self.dir(&change.id).join("change.json"), json)
            .map_err(|e| format!("Failed saving the undo record: {e}"))
    }

    fn load(&self, id: &str) -> Option<Change> {
        // Ids come from the window; anything else could point outside the store
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit() || b == b'-') {
            return None;
        }
        serde_json::from_slice(&fs::read(self.dir(id).join("change.json")).ok()?).ok()
    }

    fn drop_record(&self, id: &str) {
        let _ = fs::remove_dir_all(self.dir(id));
    }

    /// Newest first.
    fn all(&self) -> Vec<Change> {
        let Ok(entries) = fs::read_dir(&self.0) else {
            return Vec::new();
        };
        let mut changes: Vec<Change> = entries
            .flatten()
            .filter_map(|e| self.load(&e.file_name().to_string_lossy()))
            .collect();
        changes.sort_by(|a, b| b.id.cmp(&a.id));
        changes
    }

    fn prune(&self) {
        let oldest = now_ms().saturating_sub(MAX_AGE_MS);
        let mut total = 0;
        for (i, change) in self.all().iter().enumerate() {
            total += change.bytes;
            // The newest change always stays undoable
            if i > 0 && (i >= MAX_CHANGES || total > MAX_TOTAL_BYTES || change.time_ms < oldest) {
                self.drop_record(&change.id);
            }
        }
    }

    fn refuse_if_inside(&self, target: &Path) -> Result<(), String> {
        let store = fs::canonicalize(&self.0).unwrap_or_else(|_| self.0.clone());
        if store.starts_with(target) {
            return Err("This folder holds llama-forge's own data, so it stays.".to_string());
        }
        Ok(())
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The file a write lands in; symlinks inside the workspace are followed.
fn write_target(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let target = resolve_scoped_path(root, rel_path, false)?;
    let target = if exists(&target) {
        fs::canonicalize(&target).map_err(|e| format!("Failed opening '{rel_path}': {e}"))?
    } else {
        target
    };
    if target.is_dir() {
        return Err(format!("'{rel_path}' is a folder, not a file."));
    }
    Ok(target)
}

fn delete_target(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let target = resolve_scoped_entry(root, rel_path)?;
    if target == root {
        return Err("Refusing to delete the attached root workspace folder.".to_string());
    }
    Ok(target)
}

fn check_reviewed(snap: &Snapshot, reviewed: &str, allow_permanent: bool) -> Result<bool, String> {
    if snap.fingerprint != reviewed {
        return Err(format!("{STALE}. Nothing was done."));
    }
    let undoable = snap.bytes <= MAX_COPY_BYTES;
    if !undoable && !allow_permanent {
        return Err("Too large to undo, and that was not approved. Nothing was done.".to_string());
    }
    Ok(undoable)
}

fn preview(root: &str, rel_path: &str, delete: bool) -> Result<Preview, String> {
    let root = canonical_root(root)?;
    let target = if delete {
        delete_target(&root, rel_path)?
    } else {
        write_target(&root, rel_path)?
    };
    let snap = snapshot(&target)?;
    let is_file = fs::symlink_metadata(&target).is_ok_and(|m| m.is_file());
    let old_text = (is_file && snap.bytes <= MAX_PREVIEW_BYTES)
        .then(|| fs::read_to_string(&target).ok())
        .flatten();
    Ok(Preview {
        kind: match (delete, snap.exists) {
            (true, _) => ChangeKind::Delete,
            (false, true) => ChangeKind::Edit,
            (false, false) => ChangeKind::Create,
        },
        fingerprint: snap.fingerprint,
        old_text,
        is_dir: snap.is_dir,
        files: snap.files,
        bytes: snap.bytes,
        listed: snap.listed,
        undoable: snap.bytes <= MAX_COPY_BYTES,
    })
}

fn write(
    store: &Store,
    root: &str,
    rel_path: &str,
    content: &str,
    reviewed: &str,
    allow_permanent: bool,
) -> Result<Applied, String> {
    let root = canonical_root(root)?;
    let target = write_target(&root, rel_path)?;
    let snap = snapshot(&target)?;
    let undoable = check_reviewed(&snap, reviewed, allow_permanent)?;
    let path = relative(&root, &target);
    let done = |change_id| Applied {
        message: format!("Wrote {} bytes to {path}", content.len()),
        change_id,
    };
    let fail = |e: std::io::Error| format!("Failed writing file: {e}");
    if !undoable {
        fs::write(&target, content).map_err(fail)?;
        return Ok(done(None));
    }

    let (id, time_ms) = store.begin()?;
    let copy = store.copy_path(&id);
    let mut created_dirs = Vec::new();
    let result = (|| {
        if snap.exists {
            fs::copy(&target, &copy)
                .map_err(|e| format!("Nothing was changed: no undo copy could be saved ({e})"))?;
        }
        created_dirs = make_parents(&root, &target)?;
        store.save(&Change {
            id: id.clone(),
            root: root.clone(),
            kind: if snap.exists { ChangeKind::Edit } else { ChangeKind::Create },
            path: path.clone(),
            to: None,
            time_ms,
            bytes: snap.bytes,
            after: Some(text_fingerprint(content.as_bytes())),
            created_dirs: created_dirs.clone(),
        })?;
        fs::write(&target, content).map_err(|e| {
            // A full disk can leave a half-written file behind
            let restored = if snap.exists {
                fs::copy(&copy, &target).map(|_| ())
            } else {
                fs::remove_file(&target)
            };
            match restored {
                Err(r) if snap.exists => format!(
                    "Failed writing file: {e}. The original is saved at {} ({r})",
                    copy.display()
                ),
                _ => fail(e),
            }
        })
    })();
    if let Err(e) = result {
        remove_empty_dirs(&root, &created_dirs);
        // Keep the copy if it is the only good version left
        if !snap.exists || snapshot(&target).is_ok_and(|s| s.fingerprint == snap.fingerprint) {
            store.drop_record(&id);
        }
        return Err(e);
    }
    store.prune();
    Ok(done(Some(id)))
}

fn move_path(store: &Store, root: &str, from: &str, to: &str) -> Result<Applied, String> {
    let root = canonical_root(root)?;
    let src = resolve_scoped_entry(&root, from)?;
    if src == root {
        return Err("Refusing to move the attached root workspace folder.".to_string());
    }
    store.refuse_if_inside(&src)?;
    let dst = resolve_scoped_path(&root, to, false)?;
    if exists(&dst) {
        return Err(format!(
            "Destination '{to}' already exists. Choose another name or delete it first."
        ));
    }

    let (id, time_ms) = store.begin()?;
    let mut created_dirs = Vec::new();
    let result = (|| {
        created_dirs = make_parents(&root, &dst)?;
        store.save(&Change {
            id: id.clone(),
            root: root.clone(),
            kind: ChangeKind::Move,
            path: relative(&root, &src),
            to: Some(relative(&root, &dst)),
            time_ms,
            bytes: 0,
            after: None,
            created_dirs: created_dirs.clone(),
        })?;
        fs::rename(&src, &dst).map_err(|e| format!("Failed moving '{from}' -> '{to}': {e}"))
    })();
    if let Err(e) = result {
        remove_empty_dirs(&root, &created_dirs);
        store.drop_record(&id);
        return Err(e);
    }
    store.prune();
    Ok(Applied {
        message: format!("Moved '{from}' -> '{to}'"),
        change_id: Some(id),
    })
}

fn delete(
    store: &Store,
    root: &str,
    rel_path: &str,
    reviewed: &str,
    allow_permanent: bool,
) -> Result<Applied, String> {
    let root = canonical_root(root)?;
    let target = delete_target(&root, rel_path)?;
    store.refuse_if_inside(&target)?;
    let snap = snapshot(&target)?;
    let undoable = check_reviewed(&snap, reviewed, allow_permanent)?;
    let message = format!("Deleted '{rel_path}'");
    if !undoable {
        remove(&target).map_err(|e| format!("Failed deleting '{rel_path}': {e}"))?;
        return Ok(Applied { message, change_id: None });
    }

    let (id, time_ms) = store.begin()?;
    let result = store
        .save(&Change {
            id: id.clone(),
            root: root.clone(),
            kind: ChangeKind::Delete,
            path: relative(&root, &target),
            to: None,
            time_ms,
            bytes: snap.bytes,
            after: None,
            created_dirs: Vec::new(),
        })
        .and_then(|()| relocate(&target, &store.copy_path(&id)));
    if let Err(e) = result {
        store.drop_record(&id);
        return Err(e);
    }
    store.prune();
    Ok(Applied { message, change_id: Some(id) })
}

fn undo(store: &Store, id: &str) -> Result<(), String> {
    let change = store
        .load(id)
        .ok_or("This change can no longer be undone.")?;
    let root = canonical_root(&change.root.to_string_lossy())?;
    let copy = store.copy_path(id);
    let path = &change.path;

    match change.kind {
        ChangeKind::Create | ChangeKind::Edit => {
            let target = resolve_scoped_path(&root, path, false)?;
            if Some(snapshot(&target)?.fingerprint) != change.after {
                return Err(format!(
                    "'{path}' was changed again after this. Undo the newer change first, or edit it yourself."
                ));
            }
            if change.kind == ChangeKind::Edit {
                fs::copy(&copy, &target).map_err(|e| format!("Failed restoring '{path}': {e}"))?;
            } else {
                fs::remove_file(&target).map_err(|e| format!("Failed removing '{path}': {e}"))?;
                remove_empty_dirs(&root, &change.created_dirs);
            }
        }
        ChangeKind::Delete => {
            let target = resolve_scoped_path(&root, path, false)?;
            if exists(&target) {
                return Err(format!("Something new is at '{path}'. Move it away first."));
            }
            make_parents(&root, &target)?;
            relocate(&copy, &target)?;
        }
        ChangeKind::Move => {
            let to = change.to.as_deref().unwrap_or_default();
            let moved = resolve_scoped_entry(&root, to)
                .map_err(|_| format!("'{to}' is no longer there. Undo the newer change first."))?;
            let target = resolve_scoped_path(&root, path, false)?;
            if moved == root || exists(&target) {
                return Err(format!("Something new is at '{path}'. Move it away first."));
            }
            make_parents(&root, &target)?;
            fs::rename(&moved, &target).map_err(|e| format!("Failed moving '{to}' back: {e}"))?;
            remove_empty_dirs(&root, &change.created_dirs);
        }
    }
    store.drop_record(id);
    Ok(())
}

fn changes_in(store: &Store, root: &str) -> Vec<Change> {
    let Ok(root) = canonical_root(root) else {
        return Vec::new();
    };
    store.all().into_iter().filter(|c| c.root == root).collect()
}

/// Runs file work off the window's thread, one change at a time.
async fn with_store<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Store) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("No place to keep undo copies: {e}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        work(&Store(dir.join("agent-changes")))
    })
    .await
    .map_err(|e| format!("File task failed: {e}"))?
}

#[tauri::command]
pub async fn agent_preview_change(
    app: AppHandle,
    root: String,
    rel_path: String,
    delete: bool,
) -> Result<Preview, String> {
    with_store(app, move |_| preview(&root, &rel_path, delete)).await
}

#[tauri::command]
pub async fn agent_write_file(
    app: AppHandle,
    root: String,
    rel_path: String,
    content: String,
    reviewed: String,
    allow_permanent: bool,
) -> Result<Applied, String> {
    with_store(app, move |s| {
        write(s, &root, &rel_path, &content, &reviewed, allow_permanent)
    })
    .await
}

#[tauri::command]
pub async fn agent_move_path(
    app: AppHandle,
    root: String,
    from_path: String,
    to_path: String,
) -> Result<Applied, String> {
    with_store(app, move |s| move_path(s, &root, &from_path, &to_path)).await
}

#[tauri::command]
pub async fn agent_delete_file(
    app: AppHandle,
    root: String,
    rel_path: String,
    reviewed: String,
    allow_permanent: bool,
) -> Result<Applied, String> {
    with_store(app, move |s| {
        delete(s, &root, &rel_path, &reviewed, allow_permanent)
    })
    .await
}

#[tauri::command]
pub async fn agent_undo_change(app: AppHandle, id: String) -> Result<(), String> {
    with_store(app, move |s| undo(s, &id)).await
}

#[tauri::command]
pub async fn agent_list_changes(app: AppHandle, root: String) -> Result<Vec<Change>, String> {
    with_store(app, move |s| Ok(changes_in(s, &root))).await
}

/// Forgets the changes in a folder and deletes their saved copies.
#[tauri::command]
pub async fn agent_clear_changes(app: AppHandle, root: String) -> Result<(), String> {
    with_store(app, move |s| {
        for change in changes_in(s, &root) {
            s.drop_record(&change.id);
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Space {
        outer: PathBuf,
        root: PathBuf,
        store: Store,
    }

    impl Space {
        fn new(name: &str) -> Self {
            let outer = std::env::temp_dir().join(format!("lf_changes_{name}_{}", std::process::id()));
            let _ = fs::remove_dir_all(&outer);
            let root = outer.join("root");
            fs::create_dir_all(&root).unwrap();
            let store = Store(outer.join("store"));
            Self { outer, root, store }
        }
        fn root(&self) -> String {
            self.root.to_string_lossy().into_owned()
        }
        fn put(&self, path: &str, text: &str) {
            let full = self.root.join(path);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(full, text).unwrap();
        }
        fn text(&self, path: &str) -> Option<String> {
            fs::read_to_string(self.root.join(path)).ok()
        }
        fn write(&self, path: &str, text: &str) -> Result<Option<String>, String> {
            let seen = preview(&self.root(), path, false)?.fingerprint;
            write(&self.store, &self.root(), path, text, &seen, false).map(|a| a.change_id)
        }
        fn delete(&self, path: &str) -> Result<Option<String>, String> {
            let seen = preview(&self.root(), path, true)?.fingerprint;
            delete(&self.store, &self.root(), path, &seen, false).map(|a| a.change_id)
        }
        fn mv(&self, from: &str, to: &str) -> Result<Option<String>, String> {
            move_path(&self.store, &self.root(), from, to).map(|a| a.change_id)
        }
        fn undo(&self, id: Option<String>) -> Result<(), String> {
            undo(&self.store, &id.unwrap())
        }
    }

    impl Drop for Space {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.outer);
        }
    }

    #[test]
    fn undo_restores_an_edit() {
        let s = Space::new("edit");
        s.put("a.txt", "old");
        let id = s.write("a.txt", "new").unwrap();
        assert_eq!(s.text("a.txt").unwrap(), "new");
        s.undo(id.clone()).unwrap();
        assert_eq!(s.text("a.txt").unwrap(), "old");
        assert!(s.undo(id).is_err(), "undone twice");
    }

    #[test]
    fn undo_removes_a_new_file_and_only_its_empty_folders() {
        let s = Space::new("create");
        s.put("kept/other.txt", "x");
        let id = s.write("kept/new/deep/a.txt", "hi").unwrap();
        s.undo(id).unwrap();
        assert!(!s.root.join("kept/new").exists());
        assert!(s.root.join("kept/other.txt").exists());

        let id = s.write("made/a.txt", "hi").unwrap();
        s.put("made/mine.txt", "user file");
        s.undo(id).unwrap();
        assert_eq!(s.text("made/a.txt"), None);
        assert_eq!(s.text("made/mine.txt").unwrap(), "user file");
    }

    #[test]
    fn undo_restores_deleted_files_and_folders() {
        let s = Space::new("delete");
        s.put("dir/a.txt", "A");
        s.put("dir/sub/b.txt", "B");
        let id = s.delete("dir").unwrap();
        assert!(!s.root.join("dir").exists());
        s.undo(id).unwrap();
        assert_eq!(s.text("dir/a.txt").unwrap(), "A");
        assert_eq!(s.text("dir/sub/b.txt").unwrap(), "B");
    }

    #[test]
    fn undo_moves_back_and_keeps_later_edits() {
        let s = Space::new("move");
        s.put("a.txt", "one");
        let id = s.mv("a.txt", "new/b.txt").unwrap();
        s.put("new/b.txt", "edited later");
        s.undo(id).unwrap();
        assert_eq!(s.text("a.txt").unwrap(), "edited later");
        assert!(!s.root.join("new").exists());
    }

    #[test]
    fn undo_never_overwrites_newer_work() {
        let s = Space::new("newer");
        s.put("a.txt", "old");
        let edit = s.write("a.txt", "agent").unwrap();
        s.put("a.txt", "my own edit");
        assert!(s.undo(edit).is_err());
        assert_eq!(s.text("a.txt").unwrap(), "my own edit");

        let created = s.write("b.txt", "agent").unwrap();
        s.put("b.txt", "my own edit");
        assert!(s.undo(created).is_err());
        assert_eq!(s.text("b.txt").unwrap(), "my own edit");

        let deleted = s.delete("a.txt").unwrap();
        s.put("a.txt", "a new file");
        assert!(s.undo(deleted.clone()).is_err());
        assert_eq!(s.text("a.txt").unwrap(), "a new file");
        fs::remove_file(s.root.join("a.txt")).unwrap();
        s.undo(deleted).unwrap();
        assert_eq!(s.text("a.txt").unwrap(), "my own edit");
    }

    #[test]
    fn edits_undo_one_by_one_newest_first() {
        let s = Space::new("chain");
        s.put("a.txt", "0");
        let first = s.write("a.txt", "1").unwrap();
        let second = s.write("a.txt", "2").unwrap();
        assert!(s.undo(first.clone()).is_err());
        s.undo(second).unwrap();
        s.undo(first).unwrap();
        assert_eq!(s.text("a.txt").unwrap(), "0");
    }

    #[test]
    fn a_change_needs_the_reviewed_version() {
        let s = Space::new("stale");
        s.put("a.txt", "reviewed");
        s.put("dir/x.txt", "x");
        let seen = preview(&s.root(), "a.txt", false).unwrap().fingerprint;
        let seen_dir = preview(&s.root(), "dir", true).unwrap().fingerprint;
        s.put("a.txt", "different");
        s.put("dir/important.txt", "added since");

        let err = write(&s.store, &s.root(), "a.txt", "new", &seen, true).unwrap_err();
        assert!(err.contains(STALE));
        assert!(delete(&s.store, &s.root(), "a.txt", &seen, true).is_err());
        assert!(delete(&s.store, &s.root(), "dir", &seen_dir, true).is_err());
        assert!(write(&s.store, &s.root(), "a.txt", "new", "", true).is_err());
        assert_eq!(s.text("a.txt").unwrap(), "different");
        assert!(s.root.join("dir/important.txt").exists());
        assert!(s.store.all().is_empty());
    }

    #[test]
    fn oversized_changes_need_explicit_approval() {
        let big = Snapshot { bytes: MAX_COPY_BYTES + 1, ..Default::default() };
        assert!(check_reviewed(&big, "", false).is_err());
        assert_eq!(check_reviewed(&big, "", true), Ok(false));
    }

    #[test]
    fn a_change_does_not_run_without_its_undo_copy() {
        let s = Space::new("nostore");
        s.put("a.txt", "old");
        fs::write(&s.store.0, "a file blocks the store").unwrap();
        assert!(s.write("a.txt", "new").is_err());
        assert!(s.delete("a.txt").is_err());
        assert_eq!(s.text("a.txt").unwrap(), "old");
    }

    #[test]
    fn preview_describes_what_will_change() {
        let s = Space::new("preview");
        s.put("a.txt", "text");
        fs::write(s.root.join("b.bin"), [0xff, 0xfe, 0x00]).unwrap();
        let p = preview(&s.root(), "a.txt", false).unwrap();
        assert_eq!((p.kind, p.old_text.as_deref()), (ChangeKind::Edit, Some("text")));
        assert_eq!(preview(&s.root(), "b.bin", false).unwrap().old_text, None);
        assert_eq!(preview(&s.root(), "c.txt", false).unwrap().kind, ChangeKind::Create);
        s.put("dir/x.txt", "12345");
        let p = preview(&s.root(), "dir", true).unwrap();
        assert_eq!((p.is_dir, p.files, p.bytes), (true, 1, 5));
        assert_eq!(p.listed, ["x.txt"]);
        assert!(preview(&s.root(), ".", true).is_err());
        assert!(preview(&s.root(), "../store", true).is_err());
        assert!(preview(&s.root(), "dir", false).is_err());
    }

    #[test]
    fn ids_cannot_leave_the_store_and_old_records_go() {
        let s = Space::new("records");
        for bad in ["", "..", "../root", "/etc"] {
            assert!(s.store.load(bad).is_none());
        }
        for i in 0..MAX_CHANGES + 3 {
            s.write("a.txt", &i.to_string()).unwrap();
        }
        assert_eq!(changes_in(&s.store, &s.root()).len(), MAX_CHANGES);
        assert!(changes_in(&s.store, &s.outer.to_string_lossy()).is_empty());
    }

    #[test]
    fn the_undo_store_cannot_be_deleted_or_moved_by_the_agent() {
        let mut s = Space::new("self");
        s.store = Store(s.root.join("data/store"));
        s.put("a.txt", "x");
        s.write("a.txt", "y").unwrap();
        assert!(s.delete("data").is_err());
        assert!(s.mv("data", "elsewhere").is_err());
        assert_eq!(s.store.all().len(), 1);
    }

    #[test]
    fn copies_and_removes_when_a_rename_is_impossible() {
        // /dev/shm is another disk than the temp folder on most Linux systems
        let shm = Path::new("/dev/shm");
        if !shm.is_dir() {
            return;
        }
        let s = Space::new("disks");
        s.put("dir/a.txt", "A");
        let other = shm.join(format!("lf_disks_{}", std::process::id()));
        let _ = fs::remove_dir_all(&other);
        relocate(&s.root.join("dir"), &other).unwrap();
        assert_eq!(fs::read_to_string(other.join("a.txt")).unwrap(), "A");
        assert_eq!(fs::read_dir(&s.root).unwrap().count(), 0);
        relocate(&other, &s.root.join("dir")).unwrap();
        assert_eq!(s.text("dir/a.txt").unwrap(), "A");
        assert!(!other.exists());
    }

    #[test]
    fn move_never_overwrites_and_root_is_protected() {
        let s = Space::new("guard");
        s.put("a", "A");
        s.put("b", "B");
        assert!(s.mv("a", "b").is_err());
        assert_eq!((s.text("a").unwrap(), s.text("b").unwrap()), ("A".into(), "B".into()));
        assert!(s.mv(".", "sub").is_err());
        assert!(s.delete("").is_err());
        assert!(s.delete(".").is_err());
        assert!(s.mv("a", "../out").is_err());
        assert!(s.store.all().is_empty());
    }

    #[cfg(unix)]
    mod links {
        use super::*;
        use std::os::unix::fs::symlink;

        #[test]
        fn write_refuses_dangling_symlink_out_of_root() {
            let s = Space::new("dangling");
            let outside = s.outer.join("outside.txt");
            symlink(&outside, s.root.join("link")).unwrap();
            assert!(s.write("link", "x").is_err());
            assert!(write(&s.store, &s.root(), "link", "x", "missing", true).is_err());
            assert!(!outside.exists());
        }

        #[test]
        fn delete_removes_a_symlink_but_keeps_its_target() {
            let s = Space::new("link");
            s.put("real/file", "x");
            symlink(s.root.join("real"), s.root.join("alias")).unwrap();
            let id = s.delete("alias").unwrap();
            assert!(s.root.join("real/file").exists());
            assert!(!exists(&s.root.join("alias")));
            s.undo(id).unwrap();
            assert!(fs::symlink_metadata(s.root.join("alias")).unwrap().is_symlink());
        }

        #[test]
        fn refuses_paths_through_a_link_out_of_root() {
            let s = Space::new("parent_link");
            fs::create_dir(s.outer.join("other")).unwrap();
            fs::write(s.outer.join("other/file"), "x").unwrap();
            symlink(s.outer.join("other"), s.root.join("alias")).unwrap();
            assert!(s.delete("alias/file").is_err());
            assert!(s.write("alias/file", "y").is_err());
            assert_eq!(fs::read_to_string(s.outer.join("other/file")).unwrap(), "x");
        }

        #[test]
        fn move_renames_a_symlink_but_keeps_its_target() {
            let s = Space::new("move_link");
            s.put("real", "x");
            symlink(s.root.join("real"), s.root.join("alias")).unwrap();
            s.mv("alias", "renamed").unwrap();
            assert!(s.root.join("real").exists());
            assert!(fs::symlink_metadata(s.root.join("renamed")).unwrap().is_symlink());
        }

        #[test]
        fn undo_keeps_file_permissions() {
            use std::os::unix::fs::PermissionsExt;
            let s = Space::new("mode");
            s.put("run.sh", "old");
            let file = s.root.join("run.sh");
            fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
            let id = s.write("run.sh", "new").unwrap();
            s.undo(id).unwrap();
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o755);
        }
    }
}
