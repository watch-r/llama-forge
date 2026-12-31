//! Checks and suggestions for the first-run setup screen.

use crate::paths::expand_tilde;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

const PROGRAM: &str = if cfg!(windows) {
    "llama-server.exe"
} else {
    "llama-server"
};

/// Usual install locations. Apps opened from a desktop often lack the shell's PATH.
const PROGRAM_PLACES: &[&str] = &[
    "~/llama.cpp/build/bin",
    "~/llama.cpp/build/bin/Release",
    "~/llama.cpp",
    "~/.local/bin",
    "/opt/homebrew/bin",
    "/home/linuxbrew/.linuxbrew/bin",
    "/usr/local/bin",
    "/usr/bin",
];

/// Not ~/llama.cpp/models: its vocabulary files would fill the model list.
const MODEL_PLACES: &[&str] = &["~/models", "~/Models", "~/Downloads"];

#[derive(Debug, Serialize)]
pub struct SetupCheck {
    /// Where the program was found, if it was.
    pub program: Option<String>,
    /// Usable models in the folder; `None` when the folder cannot be read.
    pub models: Option<usize>,
    pub suggested_program: Option<String>,
    pub suggested_models_dir: Option<String>,
}

fn is_program(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        meta.is_file()
    }
}

/// A bare name is looked up in `search`, as the system does when starting it.
fn resolve_program(input: &str, search: &[PathBuf]) -> Option<PathBuf> {
    let input = expand_tilde(input.trim());
    if input.is_empty() {
        return None;
    }
    let mut names = vec![input.clone()];
    if cfg!(windows) && !input.to_lowercase().ends_with(".exe") {
        names.push(format!("{input}.exe"));
    }
    let is_path = input.contains('/') || input.contains('\\');
    names.iter().find_map(|name| {
        if is_path {
            Some(PathBuf::from(name)).filter(|p| is_program(p))
        } else {
            search.iter().map(|d| d.join(name)).find(|p| is_program(p))
        }
    })
}

fn is_model(path: &Path) -> bool {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    // Vision add-ons and the vocabulary files shipped with llama.cpp are not chat models
    name.ends_with(".gguf")
        && !name.starts_with("mmproj")
        && !name.starts_with("ggml-vocab")
        && path.is_file()
}

/// Counts as router mode does: single files, plus one model per subfolder.
fn count_models(dir: &Path) -> Option<usize> {
    let entries = fs::read_dir(dir).ok()?;
    let count = entries
        .flatten()
        .map(|e| e.path())
        .filter(|path| {
            is_model(path)
                || fs::read_dir(path)
                    .is_ok_and(|inner| inner.flatten().any(|f| is_model(&f.path())))
        })
        .count();
    Some(count)
}

fn models_in(dir: &str) -> Option<usize> {
    let dir = expand_tilde(dir.trim());
    if dir.is_empty() {
        return None;
    }
    count_models(Path::new(&dir))
}

#[tauri::command]
pub async fn check_setup(binary_path: String, models_dir: String) -> Result<SetupCheck, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path_dirs: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|p| std::env::split_paths(&p).collect())
            .unwrap_or_default();
        let mut places = path_dirs.clone();
        places.extend(PROGRAM_PLACES.iter().map(|p| PathBuf::from(expand_tilde(p))));
        let shown = |p: PathBuf| p.to_string_lossy().into_owned();

        SetupCheck {
            program: resolve_program(&binary_path, &path_dirs).map(shown),
            models: models_in(&models_dir),
            suggested_program: resolve_program(PROGRAM, &places).map(shown),
            suggested_models_dir: MODEL_PLACES
                .iter()
                .find(|dir| models_in(dir).unwrap_or(0) > 0)
                .map(|dir| dir.to_string()),
        }
    })
    .await
    .map_err(|err| format!("Setup check failed: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("llama-forge-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn file(&self, path: &str) -> PathBuf {
            let full = self.0.join(path);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(&full, "x").unwrap();
            full
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn counts_models_like_router_mode() {
        let dir = TempDir::new("models");
        for f in [
            "one.gguf",
            "TWO.GGUF",
            "notes.txt",
            "mmproj-F16.gguf",
            "ggml-vocab-bert.gguf",
            "shards/big-00001-of-00002.gguf",
            "shards/big-00002-of-00002.gguf",
            "vision/mmproj-F16.gguf",
            "deep/er/three.gguf",
        ] {
            dir.file(f);
        }
        assert_eq!(count_models(&dir.0), Some(3));
        assert_eq!(count_models(&dir.0.join("missing")), None);
        assert_eq!(models_in(" "), None);
    }

    #[cfg(unix)]
    #[test]
    fn finds_only_executable_programs() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TempDir::new("program");
        let file = dir.file("llama-server");
        let search = [dir.0.clone()];
        assert_eq!(resolve_program("llama-server", &search), None);

        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(resolve_program("llama-server", &search), Some(file.clone()));
        assert_eq!(resolve_program("llama-server", &[]), None);
        let full = file.to_string_lossy().into_owned();
        assert_eq!(resolve_program(&format!(" {full} "), &[]), Some(file));
        assert_eq!(resolve_program(&dir.0.to_string_lossy(), &[]), None);
        assert_eq!(resolve_program("", &search), None);
    }
}
