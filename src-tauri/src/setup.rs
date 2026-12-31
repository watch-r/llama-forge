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

#[derive(Debug, Serialize)]
pub struct ModelFile {
    /// The name router mode gives the model.
    pub id: String,
    pub path: String,
    /// The vision add-on, which takes memory too.
    pub mmproj: Option<String>,
    pub bytes: u64,
}

fn size(path: &Path) -> u64 {
    fs::metadata(path).map_or(0, |m| m.len())
}

impl ModelFile {
    pub fn single(path: &Path) -> Option<Self> {
        is_model(path).then(|| Self {
            id: path.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
            path: path.to_string_lossy().into_owned(),
            mmproj: None,
            bytes: size(path),
        })
    }

    /// One model in its own folder, maybe split over files or with a vision add-on.
    fn folder(dir: &Path) -> Option<Self> {
        let mut files: Vec<PathBuf> =
            fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).collect();
        files.sort();
        let parts: Vec<&PathBuf> = files.iter().filter(|f| is_model(f)).collect();
        let mmproj = files.iter().find(|f| {
            let name = f.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
            name.starts_with("mmproj") && name.ends_with(".gguf")
        });
        Some(Self {
            id: dir.file_name()?.to_string_lossy().into_owned(),
            path: parts.first()?.to_string_lossy().into_owned(),
            mmproj: mmproj.map(|f| f.to_string_lossy().into_owned()),
            bytes: parts.iter().map(|f| size(f)).sum(),
        })
    }
}

/// Lists models as router mode does: single files, plus one model per subfolder.
pub fn list_models(dir: &Path) -> Option<Vec<ModelFile>> {
    let mut models: Vec<ModelFile> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| ModelFile::single(&e.path()).or_else(|| ModelFile::folder(&e.path())))
        .collect();
    models.sort_by_key(|m| m.id.to_lowercase());
    Some(models)
}

fn models_in(dir: &str) -> Option<usize> {
    let dir = expand_tilde(dir.trim());
    if dir.is_empty() {
        return None;
    }
    list_models(Path::new(&dir)).map(|models| models.len())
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
    fn lists_models_like_router_mode() {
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
        let models = list_models(&dir.0).unwrap();
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["one", "shards", "TWO"]);
        assert!(models[1].path.ends_with("big-00001-of-00002.gguf"));
        assert_eq!(models[1].bytes, 2);
        assert!(list_models(&dir.0.join("missing")).is_none());

        dir.file("vision/model.gguf");
        let vision = list_models(&dir.0).unwrap().pop().unwrap();
        assert_eq!(vision.id, "vision");
        assert!(vision.mmproj.unwrap().ends_with("mmproj-F16.gguf"));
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
