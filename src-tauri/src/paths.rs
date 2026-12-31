/// Expands a leading `~`, `~/`, or `~\` to the user's home directory on Unix and Windows.
pub fn expand_tilde(path: &str) -> String {
    let rest = path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\"));
    if let Some(rest) = rest {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            let sep = if cfg!(windows) { '\\' } else { '/' };
            let mut home_str = home.to_string_lossy().into_owned();
            if !home_str.ends_with('/') && !home_str.ends_with('\\') {
                home_str.push(sep);
            }
            home_str.push_str(rest);
            return home_str;
        }
    } else if path == "~"
        && let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))
    {
        return home.to_string_lossy().into_owned();
    }
    path.to_string()
}

#[cfg(test)]
mod tests {
    use super::expand_tilde;

    #[test]
    fn leaves_regular_paths_unchanged() {
        assert_eq!(
            expand_tilde("/usr/bin/llama-server"),
            "/usr/bin/llama-server"
        );
        assert_eq!(expand_tilde("relative/path.gguf"), "relative/path.gguf");
        assert_eq!(expand_tilde(""), "");
    }

    #[test]
    fn expands_tilde_prefix() {
        let expanded = expand_tilde("~/models/qwen.gguf");
        if std::env::var_os("HOME").is_some() || std::env::var_os("USERPROFILE").is_some() {
            assert!(!expanded.starts_with("~/"));
            assert!(expanded.ends_with("models/qwen.gguf"));
        }
    }
}
