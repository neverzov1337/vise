pub mod engine;
pub mod gguf;
pub mod hardware;
pub mod mcp;

use engine::{
    BenchResult, ChatAttachment, ChatStreamMap, ChildProcesses, FileChangePreview, FitParamsResult,
    MagnitudeModelEntry, McpServerConfig, ProjectFileEntry, UserSettings, WorkspaceSearchHit,
};
use gguf::{LlmfitResponse, ModelSpec};
use hardware::{GpuVramProbe, HardwareInfo, TelemetrySample};
use mcp::{ExternalMcpToolResult, McpToolDescriptor};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use sysinfo::System;
use tauri::{AppHandle, Manager, RunEvent, State};

struct AppState {
    procs: Arc<Mutex<ChildProcesses>>,
    chat_streams: ChatStreamMap,
    telemetry_sys: Mutex<Option<System>>,
    gpu_probe: Mutex<Option<GpuVramProbe>>,
}

#[tauri::command]
fn get_hardware() -> HardwareInfo {
    hardware::scan_hardware()
}

#[tauri::command]
fn get_telemetry(state: State<'_, AppState>) -> Result<TelemetrySample, String> {
    let mut guard = state.telemetry_sys.lock().map_err(|_| "Telemetry lock error".to_string())?;
    let mut gpu_guard = state.gpu_probe.lock().map_err(|_| "GPU probe lock error".to_string())?;
    if guard.is_none() {
        *guard = System::new_all().ok();
    }
    let sys = guard.as_mut().ok_or_else(|| "sysinfo unavailable".to_string())?;
    Ok(hardware::sample_telemetry(sys, &mut gpu_guard))
}

#[tauri::command]
fn discover_local_models(extra_dirs: Option<Vec<String>>) -> Vec<ModelSpec> {
    gguf::discover_local_models_in(&extra_dirs.unwrap_or_default())
}

#[tauri::command]
fn get_llmfit_recommendations(
    llmfit_path: Option<String>,
    limit: Option<u32>,
    max_context: Option<u32>,
) -> Result<LlmfitResponse, String> {
    let resolved = llmfit_path
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .or_else(|| hardware::detect_tools().llmfit.map(PathBuf::from))
        .ok_or_else(|| "llmfit.exe not found. Set its path in Settings.".to_string())?;
    gguf::run_llmfit_recommend(&resolved, limit.unwrap_or(60), max_context)
}

#[tauri::command]
fn inspect_gguf(path: String) -> Result<ModelSpec, String> {
    let pb = PathBuf::from(&path);
    if pb.extension().is_some_and(|e| e.eq_ignore_ascii_case("basalt")) {
        gguf::parse_basalt_file(&pb)
    } else {
        gguf::parse_gguf_header(&pb)
    }
}

#[tauri::command]
fn pick_gguf_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("Model file (GGUF / Basalt)", &["gguf", "basalt"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_exe_file(title: Option<String>) -> Option<String> {
    let mut d = rfd::FileDialog::new().add_filter("Executable", &["exe"]);
    if let Some(t) = title { d = d.set_title(t); }
    d.pick_file().map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_any_file(title: Option<String>) -> Option<String> {
    let mut d = rfd::FileDialog::new();
    if let Some(t) = title { d = d.set_title(t); }
    d.pick_file().map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_project_folder() -> Option<String> {
    rfd::FileDialog::new()
        .set_title("Choose project folder")
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn list_project_files(root_path: String, query: Option<String>) -> Vec<ProjectFileEntry> {
    engine::list_project_files(&PathBuf::from(root_path), query.as_deref(), 80)
}

#[tauri::command]
fn read_project_file(root_path: String, file_path: String) -> Result<ChatAttachment, String> {
    engine::read_project_file_safe(&PathBuf::from(root_path), &PathBuf::from(file_path))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn preview_workspace_change(
    root_path: String,
    action: String,
    path: String,
    content: Option<String>,
    target: Option<String>,
    replacement: Option<String>,
    to_path: Option<String>,
) -> Result<FileChangePreview, String> {
    engine::preview_workspace_change(
        &PathBuf::from(root_path),
        &action,
        &path,
        content.as_deref(),
        target.as_deref(),
        replacement.as_deref(),
        to_path.as_deref(),
    )
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn apply_workspace_change(
    root_path: String,
    action: String,
    path: String,
    content: Option<String>,
    target: Option<String>,
    replacement: Option<String>,
    to_path: Option<String>,
) -> Result<FileChangePreview, String> {
    engine::apply_workspace_change(
        &PathBuf::from(root_path),
        &action,
        &path,
        content.as_deref(),
        target.as_deref(),
        replacement.as_deref(),
        to_path.as_deref(),
    )
}

#[tauri::command]
fn open_project_folder(root_path: String) -> Result<(), String> {
    engine::open_folder(&PathBuf::from(root_path))
}

#[tauri::command]
fn pick_attachment_file() -> Result<Option<ChatAttachment>, String> {
    let Some(path) = rfd::FileDialog::new().set_title("Attach file to prompt").pick_file() else {
        return Ok(None);
    };
    engine::read_attachment(&path).map(Some)
}

#[tauri::command]
fn save_gguf_file(default_name: Option<String>) -> Option<String> {
    let mut d = rfd::FileDialog::new().add_filter("GGUF model", &["gguf"]);
    if let Some(n) = default_name { d = d.set_file_name(n); }
    d.save_file().map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn save_bat_script(content: String, default_name: Option<String>) -> Result<Option<String>, String> {
    let path = rfd::FileDialog::new()
        .set_file_name(default_name.unwrap_or_else(|| "run-vise.bat".to_string()))
        .add_filter("Batch script", &["bat"])
        .save_file();
    let Some(p) = path else { return Ok(None) };
    std::fs::write(&p, content).map_err(|e| format!("Write error: {e}"))?;
    Ok(Some(p.to_string_lossy().to_string()))
}

#[tauri::command]
fn load_user_settings() -> UserSettings {
    engine::load_settings()
}

#[tauri::command]
fn save_user_settings(settings: UserSettings) -> Result<(), String> {
    engine::save_settings(&settings)
}

#[tauri::command]
fn load_chats() -> serde_json::Value {
    engine::load_chats()
}

#[tauri::command]
fn save_chats(projects: serde_json::Value) -> Result<(), String> {
    engine::save_chats(&projects)
}

#[tauri::command]
fn start_llama_server(
    app: AppHandle,
    state: State<'_, AppState>,
    exe_path: String,
    args: Vec<String>,
    env_vars: Option<Vec<(String, String)>>,
) -> Result<(), String> {
    engine::spawn_server_with_env(
        app,
        Arc::clone(&state.procs),
        exe_path,
        args,
        env_vars.unwrap_or_default(),
    )
}

#[tauri::command]
fn stop_llama_server(state: State<'_, AppState>) -> Result<(), String> {
    engine::stop_server(&state.procs)
}

#[tauri::command]
async fn check_server_health(port: u16) -> bool {
    engine::check_health(port).await
}

#[tauri::command]
async fn check_health_url(url: String, api_key: Option<String>) -> bool {
    engine::check_health_url(&url, api_key.as_deref()).await
}

#[tauri::command]
async fn list_engine_models(base_url: String, api_key: Option<String>) -> Result<Vec<String>, String> {
    engine::fetch_openai_models(&base_url, api_key.as_deref()).await
}

#[tauri::command]
async fn magnitude_sync_and_list(
    exe_path: String,
    dirs: Vec<String>,
) -> Result<Vec<MagnitudeModelEntry>, String> {
    tokio::task::spawn_blocking(move || engine::magnitude_sync_and_list(&exe_path, &dirs))
        .await
        .map_err(|e| format!("Magnitude task error: {e}"))?
}

#[tauri::command]
async fn magnitude_load_model(
    app: AppHandle,
    exe_path: String,
    model_id: String,
    ctx_size: Option<u32>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        engine::magnitude_load_model(&app, &exe_path, &model_id, ctx_size)
    })
    .await
    .map_err(|e| format!("Magnitude load task error: {e}"))?
}

#[tauri::command]
async fn list_ollama_models(exe_path: Option<String>) -> Vec<String> {
    tokio::task::spawn_blocking(move || engine::list_ollama_models(exe_path.as_deref()))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn start_chat_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
    url: String,
    api_key: Option<String>,
    body: serde_json::Value,
) -> Result<(), String> {
    engine::stream_chat_completion(
        app,
        Arc::clone(&state.chat_streams),
        request_id,
        url,
        api_key,
        body,
    )
    .await
}

#[tauri::command]
fn cancel_chat_stream(state: State<'_, AppState>, request_id: String) {
    engine::cancel_chat_stream(&state.chat_streams, &request_id);
}

#[tauri::command]
async fn run_llama_fit_params(
    exe_path: String,
    model_path: String,
    ctx_size: u32,
    target_mib: u32,
    kv_type: String,
    flash_attn: bool,
    single_slot: bool,
) -> FitParamsResult {
    tokio::task::spawn_blocking(move || {
        engine::run_fit_params(
            &exe_path,
            &model_path,
            ctx_size,
            target_mib,
            &kv_type,
            flash_attn,
            single_slot,
        )
    })
    .await
    .unwrap_or(FitParamsResult {
        ok: false,
        ngl: None,
        n_cpu_moe: None,
        ctx_size: None,
        vram_model_mib: None,
        vram_kv_mib: None,
        vram_compute_mib: None,
        host_model_mib: None,
        host_compute_mib: None,
        raw_output: String::new(),
        error: Some("Task panicked.".to_string()),
    })
}

#[tauri::command]
async fn run_llama_bench(exe_path: String, label: String, args: Vec<String>) -> BenchResult {
    tokio::task::spawn_blocking(move || engine::run_bench(&exe_path, label, args))
        .await
        .unwrap_or(BenchResult {
            ok: false,
            label: String::new(),
            pp_tps: None,
            tg_tps: None,
            args: Vec::new(),
            error: Some("Benchmark task panicked.".to_string()),
        })
}

#[tauri::command]
fn start_llama_quantize(
    app: AppHandle,
    state: State<'_, AppState>,
    exe_path: String,
    args: Vec<String>,
) -> Result<(), String> {
    engine::spawn_quantize(app, Arc::clone(&state.procs), exe_path, args)
}

#[tauri::command]
fn stop_llama_quantize(state: State<'_, AppState>) -> Result<(), String> {
    engine::stop_quantize(&state.procs)
}

#[tauri::command]
async fn download_llamacpp_vulkan(app: AppHandle) -> Result<String, String> {
    engine::download_llamacpp_vulkan(app).await
}

#[tauri::command]
fn get_bin_dir() -> String {
    hardware::vise_bin_dir().to_string_lossy().to_string()
}

#[tauri::command]
fn get_vise_cli_path() -> Option<String> {
    hardware::detect_tools().vise_cli
}

#[tauri::command]
fn search_project_text(root_path: String, query: String, limit: Option<usize>) -> Vec<WorkspaceSearchHit> {
    engine::search_project_text(&PathBuf::from(root_path), &query, limit.unwrap_or(40).min(100))
}

#[tauri::command]
fn send_native_notification(title: String, body: String) {
    engine::send_native_notification(&title, &body);
}

#[tauri::command]
async fn mcp_list_tools(server: McpServerConfig) -> Result<Vec<McpToolDescriptor>, String> {
    tokio::task::spawn_blocking(move || mcp::list_external_mcp_tools(&server))
        .await
        .map_err(|e| format!("MCP task error: {e}"))?
}

#[tauri::command]
async fn mcp_call_tool(
    server: McpServerConfig,
    tool_name: String,
    arguments: serde_json::Value,
) -> ExternalMcpToolResult {
    tokio::task::spawn_blocking(move || mcp::call_external_mcp_tool(&server, &tool_name, arguments))
        .await
        .unwrap_or(ExternalMcpToolResult {
            ok: false,
            text: String::new(),
            error: Some("MCP tool task panicked.".to_string()),
        })
}

pub fn run() {
    hardware::set_app_user_model_id("dev.vise.desktop");

    let procs = Arc::new(Mutex::new(ChildProcesses::default()));
    let state = AppState {
        procs: Arc::clone(&procs),
        chat_streams: Arc::new(Mutex::new(HashMap::new())),
        telemetry_sys: Mutex::new(None),
        gpu_probe: Mutex::new(None),
    };

    let app = tauri::Builder::default()
        .manage(state)
        .setup(|app| {
            // Explicitly set window icon (ICON_SMALL + ICON_BIG) on frameless Windows window.
            if let Some(win) = app.get_webview_window("main")
                && let Some(icon) = app.default_window_icon().cloned()
            {
                let _ = win.set_icon(icon);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_hardware,
            get_telemetry,
            discover_local_models,
            get_llmfit_recommendations,
            inspect_gguf,
            pick_gguf_file,
            pick_exe_file,
            pick_any_file,
            pick_project_folder,
            list_project_files,
            read_project_file,
            preview_workspace_change,
            apply_workspace_change,
            search_project_text,
            open_project_folder,
            pick_attachment_file,
            save_gguf_file,
            save_bat_script,
            load_user_settings,
            save_user_settings,
            load_chats,
            save_chats,
            start_llama_server,
            stop_llama_server,
            check_server_health,
            check_health_url,
            list_engine_models,
            magnitude_sync_and_list,
            magnitude_load_model,
            list_ollama_models,
            start_chat_stream,
            cancel_chat_stream,
            run_llama_fit_params,
            run_llama_bench,
            start_llama_quantize,
            stop_llama_quantize,
            download_llamacpp_vulkan,
            get_bin_dir,
            get_vise_cli_path,
            send_native_notification,
            mcp_list_tools,
            mcp_call_tool
        ])
        .build(tauri::generate_context!())
        .expect("error building Vise Tauri app");

    app.run(move |app_handle, event| {
        if let RunEvent::Exit = event
            && let Some(st) = app_handle.try_state::<AppState>()
            && let Ok(mut g) = st.procs.lock()
        {
            g.kill_all();
        }
    });
}
