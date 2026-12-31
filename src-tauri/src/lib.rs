mod agent_changes;
mod agent_fs;
mod llama_manager;
mod mcp_manager;
mod paths;
mod setup;
mod text;
mod tuner;

use llama_manager::LlamaState;
use mcp_manager::McpState;
use std::sync::{Arc, Mutex};
use tauri::{Manager, RunEvent};
use tuner::TuneState;
use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "create_initial_tables",
            sql: r#"
                CREATE TABLE IF NOT EXISTS server_profiles (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    model_path TEXT NOT NULL,
                    port INTEGER NOT NULL DEFAULT 9931,
                    flags_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS personas (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL,
                    model_path TEXT NOT NULL,
                    system_prompt TEXT NOT NULL,
                    server_flags_json TEXT NOT NULL,
                    sampler_params_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    persona_id TEXT,
                    model_path TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE SET NULL
                );

                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    metrics_json TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
                );
            "#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "add_mcp_servers_and_persona_mcp_ids",
            sql: r#"
                CREATE TABLE IF NOT EXISTS mcp_servers (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    transport TEXT NOT NULL,
                    command TEXT NOT NULL DEFAULT '',
                    args_json TEXT NOT NULL DEFAULT '[]',
                    env_json TEXT NOT NULL DEFAULT '{}',
                    url TEXT NOT NULL DEFAULT '',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    auto_approve_json TEXT NOT NULL DEFAULT '[]',
                    updated_at TEXT NOT NULL
                );

                ALTER TABLE personas ADD COLUMN enabled_mcp_ids_json TEXT NOT NULL DEFAULT '[]';
            "#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "add_skills_table",
            sql: r#"
                CREATE TABLE IF NOT EXISTS skills (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    instructions TEXT NOT NULL DEFAULT '',
                    trigger_mode TEXT NOT NULL DEFAULT 'always',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL
                );
            "#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "add_mcp_headers_json",
            sql: r#"
                ALTER TABLE mcp_servers ADD COLUMN headers_json TEXT NOT NULL DEFAULT '{}';
            "#,
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "add_custom_tools_table",
            sql: r#"
                CREATE TABLE IF NOT EXISTS custom_tools (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    parameters_json TEXT NOT NULL DEFAULT '{"type":"object","properties":{}}',
                    http_method TEXT NOT NULL DEFAULT 'GET',
                    url_template TEXT NOT NULL DEFAULT '',
                    headers_json TEXT NOT NULL DEFAULT '{}',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL
                );
            "#,
            kind: MigrationKind::Up,
        },
    ];

    let llama_state = Arc::new(Mutex::new(LlamaState::default()));
    let mcp_state = Arc::new(Mutex::new(McpState::default()));
    let tune_state = Arc::new(Mutex::new(TuneState::default()));

    let app = tauri::Builder::default()
        .manage(llama_state)
        .manage(mcp_state)
        .manage(tune_state)
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:llama-forge.db", migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            llama_manager::start_llama_server,
            llama_manager::stop_llama_server,
            llama_manager::get_llama_status,
            llama_manager::get_runtime_defaults,
            setup::check_setup,
            tuner::tune_devices,
            tuner::tune_models,
            tuner::tune_trial,
            tuner::tune_cancel,
            mcp_manager::mcp_connect,
            mcp_manager::mcp_disconnect,
            mcp_manager::mcp_list_tools,
            mcp_manager::mcp_call_tool,
            agent_fs::agent_list_dir,
            agent_fs::agent_read_file,
            agent_changes::agent_preview_change,
            agent_changes::agent_undo_change,
            agent_changes::agent_list_changes,
            agent_changes::agent_clear_changes,
            agent_changes::agent_write_file,
            agent_changes::agent_move_path,
            agent_changes::agent_delete_file,
            agent_fs::execute_http_tool,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            let llama_state = app_handle.state::<Arc<Mutex<LlamaState>>>();
            llama_manager::stop_llama_server_internal(llama_state.inner());
            tuner::stop_trial(app_handle.state::<Arc<Mutex<TuneState>>>().inner());
            let mcp_state = app_handle.state::<Arc<Mutex<McpState>>>();
            mcp_manager::disconnect_all_internal(mcp_state.inner());
        }
    });
}
