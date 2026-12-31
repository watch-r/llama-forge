<p align="center">
  <img src="public/icon.svg" width="128" alt="llama-forge icon: a llama whose body is an anvil">
</p>

<h1 align="center">llama-forge</h1>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/chat-dark.png">
  <img src="docs/screenshots/chat-light.png" alt="Chat screen with a list of chats, a reply with highlighted code, a context meter and the server bar">
</picture>

> **Transparency note:** `llama-forge` is a **vibe-coded desktop app** built by **watch-r** in collaboration with AI — designed, debugged, and refined interactively using **Gemini (agy)** and **Claude (Claude Code)**. Every feature exists because it solved a real daily pain point when running local GGUF models with `llama.cpp`, and the entire codebase is open, local-first, zero-telemetry, and MIT-licensed so you can inspect, trust, and edit every single line.

---

## Why This Exists (Problems It Solves)

Running local LLMs with `llama.cpp` gives you full privacy and control, but the day-to-day workflow is rough:
- **Orphan GPU processes:** Closing a terminal or UI often leaves `llama-server` chewing up VRAM. `llama-forge` owns the child process and always terminates it cleanly on exit (`SIGTERM` → `SIGKILL` on Unix, `taskkill /T /F` on Windows).
- **Silent flag drift:** Changing `--ctx-size`, `--gpu-layers`, or KV cache quantization while the server is running does nothing unless you restart. `llama-forge` compares your startup settings with the running server and tells you in the server bar when a restart is needed.
- **No model personas:** Re-typing system prompts and sampling sliders every time you switch tasks gets old fast. **Personas** act like OpenWebUI custom models inside a single lightweight desktop app.
- **Small-model tool spam:** Giving a 1B–4B model unnecessary tools causes hallucinated calls. Every built-in, custom HTTP, MCP, and Agent tool can be toggled individually right from the chat composer.
- **Jinja template 400 errors:** Strict chat templates reject consecutive `user` turns or leading `assistant` replies. `llama-forge` normalizes every outgoing conversation automatically.

---

## Screenshots

Screenshots use sample chats and files. The auto-tune speeds are real measurements of Qwen3.5-4B on an RTX 3050 Ti laptop.

**See every file change before you approve it, and undo it later**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/agent-dark.png">
  <img src="docs/screenshots/agent-light.png" alt="A file change waiting for approval, with removed and added lines marked">
</picture>

**Find the fastest settings for your graphics card**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tune-dark.png">
  <img src="docs/screenshots/tune-light.png" alt="Auto-tune results: the RTX 3050 Ti is best at 48 tokens per second, instead of 7.9 with the current settings">
</picture>

---

## Features

- **Managed `llama-server` Lifecycle (Router & Single-Model Mode)**
  - Spawns and monitors `llama-server` from Rust (`src-tauri/src/llama_manager.rs`) with live `stdout`/`stderr` streaming and `/health` polling.
  - Supports **Router Mode** (`--models-dir`, `--models-max`) with live `GET /models` status polling and manual **Load** / **Unload** controls.
  - Gracefully handles `"model is already running"` / `"not running"` responses and tilde expansion (`~/` and `~\`).
  - Uses 2026-compliant `llama.cpp` flags (`--load-mode`, `--fit`, `--flash-attn`, `--cache-type-k/v` defaulting to `q8_0`, `--device`, `--reasoning`).

- **First-run setup**
  - Finds `llama-server` and your models folder when it can, explains what is missing when it cannot, and starts the server in one click. Reopen it any time from Settings.

- **Auto-tune**
  - Measures a model on each graphics device, shared with the processor when it does not fit, and on the processor alone. Then finds the largest context that keeps the speed. Use the result for all models or save it as a persona for one.

- **Chat-first desktop workspace (light and dark)**
  - **Quick switcher** (`Ctrl+K`) for personas, models, chats, screens and server actions; `Ctrl+N` starts a chat and `Ctrl+1` to `Ctrl+5` change screens.
  - **Server bar** on every screen with status, start/stop/restart and the live log.
  - Auto-scroll that stays put when you scroll up during a reply, with a **Jump to latest** button.
  - Shows the model's thinking while it works.
  - Copy and inline **Edit → Save & Resend** on prompts, persisted to SQLite.
  - Markdown & fenced code block rendering with copy buttons.
  - Chat header: model and persona picker (with load/unload) and a **context meter** (`used / ctx_size`, breakdown, average speeds)
  - Composer:
    - **Thinking** (`Off`, `Low 512`, `Medium 2048`, `High 8192`, `Max`)
    - **Tools** (a switch for every tool, plus working in a folder)
    - **Skills** and **`/` autocomplete**

- **Personas (Custom Models)**
  - Stored in SQLite `personas` table with name, description, target model ID/path, system prompt (with live char/token counter), answer-style overrides, and a comparison with the running server settings.
  - **Copy current setup**, duplicate, edit, delete, and activate directly from the Chat model picker.

- **Skills & Reusable Prompt Packs**
  - Create, edit, delete, or import `SKILL.md` files (with YAML frontmatter).
  - Trigger modes: **Slash command only (`/skill`)** or **Always include when enabled**.
  - Form clears automatically on creation with duplicate-name validation.

- **Bring-Your-Own Tools & MCP**
  - **Built-in Local Tools** (default Off): `Current Date & Time` and safe recursive-descent `Calculator`.
  - **Direct Custom HTTP Tools** (no MCP server needed): `GET`/`POST`/`PUT`/`DELETE` with `{{param}}` URL templates, optional Bearer token, and JSON parameter schemas — executed from Rust to avoid WebView CORS issues and always gated by inline approval.
  - **MCP Client Manager** (`src-tauri/src/mcp_manager.rs`): Supports both `stdio` child processes (with `~` expansion & `.cmd` shim resolution on Windows) and Streamable HTTP endpoints with **Bearer Auth Token** & custom headers (e.g., Coolify, GitHub).

- **Scoped Agent Mode (Local Filesystem)**
  - Attach a workspace folder from the chat **Tools** menu.
  - Rust-enforced path canonicalization (`src-tauri/src/agent_fs.rs`) blocks `..` traversal, escapes, and deleting/moving the root folder.
  - Read-only tools (`list_dir`, `read_file`) run automatically; mutating tools (`write_file`, `move_path`, `delete_file`) always require inline **Approve / Reject**.
  - Approval shows a before/after view, and only applies to the version you reviewed: if the file changes in between, you are asked again.
  - **Undo** any change from its card or the changes list in the composer, also after a restart. Undo never overwrites newer edits. Copies are kept locally for up to 30 days, 50 changes or 2 GB; anything over 500 MB has to be approved without undo.

- **Local-First SQLite Persistence**
  - All sessions, messages (with timing metrics), personas, skills, custom tools, and MCP servers live locally in `sqlite:llama-forge.db` with zero cloud dependency or telemetry.

---

## Tech Stack

- **Desktop shell:** Tauri v2 (Rust)
- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite
- **Package manager:** Bun
- **Storage:** SQLite via `tauri-plugin-sql`

---

## Development & Running Tests

### Prerequisites
- [Bun](https://bun.sh)
- [Rust & Cargo](https://rustup.rs)
- [llama.cpp](https://github.com/ggml-org/llama.cpp) (`llama-server` binary)
- On Linux: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
- On Windows: WebView2 Runtime + MSVC Build Tools

### Commands
```bash
bun install

# Run unit tests (TypeScript + Rust)
bun test
cd src-tauri && cargo test

# Start desktop dev app
bun run tauri dev

# Production frontend check
bun run build
```

---

## Building an Installable App (For You & Your Friends)

### Option A — Build on your own machine
```bash
bun run tauri build
```
Output installers will appear in `src-tauri/target/release/bundle/`:
- **Linux:** `.AppImage` and `.deb`
- **Windows:** `.exe` (NSIS installer) and `.msi` (build on Windows or use Option B below)
- **macOS:** `.dmg` and `.app` (build on macOS or add `macos-latest` to CI)

### Option B — Automatic GitHub Releases for Windows & Linux
This repo includes [`.github/workflows/release.yml`](.github/workflows/release.yml).
1. Push this repo to GitHub.
2. Either run **Actions → Build & Release → Run workflow**, or push a version tag:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
3. GitHub Actions builds native **Windows (`.exe`/`.msi`)** and **Linux (`.AppImage`/`.deb`)** installers and attaches them to a draft GitHub Release you can share with friends.

> **Note for friends:** `llama-forge` is the desktop UI & orchestrator — each user still needs `llama-server` (from [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases)) and their own `.gguf` model files.

---

## Author

Built by **watch-r** with **Gemini (agy)** and **Claude (Claude Code)**.

## License

[MIT License](LICENSE) © 2026 watch-r
