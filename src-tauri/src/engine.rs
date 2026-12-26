use crate::hardware::vise_bin_dir;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Instant;
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserSettings {
    #[serde(default = "default_engine")]
    pub active_engine: String,
    #[serde(default)]
    pub llama_server_path: Option<String>,
    #[serde(default)]
    pub llama_bench_path: Option<String>,
    #[serde(default)]
    pub llama_fit_params_path: Option<String>,
    #[serde(default)]
    pub llama_quantize_path: Option<String>,
    #[serde(default)]
    pub llmfit_path: Option<String>,
    #[serde(default)]
    pub basalt_path: Option<String>,
    #[serde(default)]
    pub magnitude_path: Option<String>,
    #[serde(default)]
    pub ollama_path: Option<String>,
    #[serde(default)]
    pub remote_base_url: Option<String>,
    #[serde(default)]
    pub remote_api_key: Option<String>,
    #[serde(default)]
    pub remote_model_id: Option<String>,
    #[serde(default)]
    pub extra_model_dirs: Vec<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default = "default_system_prompt")]
    pub system_prompt: String,
    #[serde(default = "default_temp")]
    pub temperature: f64,
    #[serde(default = "default_max_tokens")]
    pub max_tokens: u32,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "default_true")]
    pub notify_on_server_ready: bool,
    #[serde(default)]
    pub agent_tools_enabled: bool,
    #[serde(default = "default_agent_mode")]
    pub agent_mode: String,
    #[serde(default)]
    pub mcp_servers: Vec<McpServerConfig>,
}

fn default_true() -> bool { true }
fn default_engine() -> String { "llamacpp".to_string() }
fn default_agent_mode() -> String { "ask".to_string() }

fn default_system_prompt() -> String {
    "You are a concise, precise local coding and technical assistant. Give direct, working answers.".to_string()
}
fn default_temp() -> f64 { 0.3 }
fn default_max_tokens() -> u32 { 2048 }
fn default_port() -> u16 { 8080 }

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            active_engine: default_engine(),
            llama_server_path: None,
            llama_bench_path: None,
            llama_fit_params_path: None,
            llama_quantize_path: None,
            llmfit_path: None,
            basalt_path: None,
            magnitude_path: None,
            ollama_path: None,
            remote_base_url: None,
            remote_api_key: None,
            remote_model_id: None,
            extra_model_dirs: Vec::new(),
            theme: Some("dark".to_string()),
            system_prompt: default_system_prompt(),
            temperature: default_temp(),
            max_tokens: default_max_tokens(),
            port: default_port(),
            notify_on_server_ready: true,
            agent_tools_enabled: false,
            agent_mode: default_agent_mode(),
            mcp_servers: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatAttachment {
    pub name: String,
    pub path: String,
    pub content: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileEntry {
    pub rel_path: String,
    pub full_path: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchHit {
    pub rel_path: String,
    pub full_path: String,
    pub line: usize,
    pub preview: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChangePreview {
    pub action: String,
    pub rel_path: String,
    pub to_rel_path: Option<String>,
    pub added: usize,
    pub removed: usize,
    pub diff_lines: Vec<String>,
    pub is_new_file: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub phase: String,
    pub asset_name: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub done: bool,
    pub error: Option<String>,
    pub installed_dir: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuantizeProgressEvent {
    pub current: u32,
    pub total: u32,
    pub pct: f32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchResult {
    pub ok: bool,
    pub label: String,
    pub pp_tps: Option<f64>,
    pub tg_tps: Option<f64>,
    pub args: Vec<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FitParamsResult {
    pub ok: bool,
    pub ngl: Option<i32>,
    pub n_cpu_moe: Option<u32>,
    pub ctx_size: Option<u32>,
    pub vram_model_mib: Option<u32>,
    pub vram_kv_mib: Option<u32>,
    pub vram_compute_mib: Option<u32>,
    pub host_model_mib: Option<u32>,
    pub host_compute_mib: Option<u32>,
    pub raw_output: String,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct ChildProcesses {
    pub server: Option<Child>,
    pub quantize: Option<Child>,
}

pub fn shared_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(10))
                .user_agent(concat!("Vise/", env!("CARGO_PKG_VERSION")))
                .build()
                .map_err(|e| format!("HTTP init error: {e}"))
        })
        .as_ref()
        .map_err(|e| e.clone())
}

pub fn kill_process_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let pid = child.id().to_string();
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn write_file_atomic(path: &Path, content: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, content).map_err(|e| format!("Write error: {e}"))?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        // Windows rename fails if destination exists on some filesystems/handles; fallback cleanly.
        let _ = std::fs::write(path, content).map_err(|we| format!("Write error: {we}"))?;
        let _ = std::fs::remove_file(&tmp);
        let _ = e;
    }
    Ok(())
}

impl ChildProcesses {
    pub fn kill_all(&mut self) {
        if let Some(mut c) = self.server.take() {
            kill_process_tree(&mut c);
        }
        if let Some(mut c) = self.quantize.take() {
            kill_process_tree(&mut c);
        }
    }
}

fn appdata_dir() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        PathBuf::from(appdata).join("Vise")
    } else {
        PathBuf::from(".")
    }
}

pub fn load_settings() -> UserSettings {
    let path = appdata_dir().join("settings.json");
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

pub fn save_settings(settings: &UserSettings) -> Result<(), String> {
    let dir = appdata_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Settings dir error: {e}"))?;
    let json = serde_json::to_string_pretty(settings).map_err(|e| format!("JSON error: {e}"))?;
    write_file_atomic(&dir.join("settings.json"), json.as_bytes())
}

pub fn load_chats() -> serde_json::Value {
    let path = appdata_dir().join("chats.json");
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_else(|| serde_json::json!([]))
}

pub fn save_chats(projects: &serde_json::Value) -> Result<(), String> {
    let dir = appdata_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Chats dir error: {e}"))?;
    let json = serde_json::to_string(projects).map_err(|e| format!("JSON error: {e}"))?;
    write_file_atomic(&dir.join("chats.json"), json.as_bytes())
}

pub fn read_attachment(path: &Path) -> Result<ChatAttachment, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("Cannot read file: {e}"))?;
    let mut file = std::fs::File::open(path).map_err(|e| format!("Open error: {e}"))?;
    let cap = 200_000usize;
    let mut buf = vec![0u8; (meta.len() as usize).min(cap)];
    let n = file.read(&mut buf).map_err(|e| format!("Read error: {e}"))?;
    buf.truncate(n);
    let content = String::from_utf8_lossy(&buf).to_string();
    Ok(ChatAttachment {
        name: path.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "file".to_string()),
        path: path.to_string_lossy().to_string(),
        content,
        bytes: meta.len(),
    })
}

pub fn list_project_files(root: &Path, query: Option<&str>, limit: usize) -> Vec<ProjectFileEntry> {
    if !root.is_dir() {
        return Vec::new();
    }
    let needle = query.unwrap_or("").trim().to_lowercase();
    let mut out = Vec::new();
    collect_project_files(root, root, 0, 4, &needle, limit, &mut out);
    out.sort_by(|a, b| a.rel_path.len().cmp(&b.rel_path.len()).then_with(|| a.rel_path.cmp(&b.rel_path)));
    out
}

fn collect_project_files(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    needle: &str,
    limit: usize,
    out: &mut Vec<ProjectFileEntry>,
) {
    if depth > max_depth || out.len() >= limit {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return; };
    for entry in entries.flatten() {
        if out.len() >= limit {
            break;
        }
        let path = entry.path();
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if path.is_dir() {
            if matches!(
                name,
                ".git" | "node_modules" | "target" | "dist" | "build" | "__pycache__" | ".venv" | "venv" | ".next"
            ) {
                continue;
            }
            collect_project_files(root, &path, depth + 1, max_depth, needle, limit, out);
        } else if let Ok(rel) = path.strip_prefix(root) {
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if !needle.is_empty() && !rel_str.to_lowercase().contains(needle) {
                continue;
            }
            let bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(ProjectFileEntry {
                rel_path: rel_str,
                full_path: path.to_string_lossy().to_string(),
                bytes,
            });
        }
    }
}

pub fn read_project_file_safe(root: &Path, file_path: &Path) -> Result<ChatAttachment, String> {
    let canon_root = root.canonicalize().map_err(|e| format!("Invalid project folder: {e}"))?;
    let canon_file = file_path.canonicalize().map_err(|e| format!("Invalid file path: {e}"))?;
    if !canon_file.starts_with(&canon_root) {
        return Err("File is outside the selected project folder.".to_string());
    }
    read_attachment(&canon_file)
}

fn resolve_safe_project_target(root: &Path, raw_path: &str) -> Result<(PathBuf, PathBuf, String), String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("Path cannot be empty.".to_string());
    }
    let canon_root = root
        .canonicalize()
        .map_err(|e| format!("Invalid project folder: {e}"))?;
    let candidate = {
        let p = PathBuf::from(trimmed);
        if p.is_absolute() {
            p
        } else {
            canon_root.join(trimmed.replace('/', std::path::MAIN_SEPARATOR_STR))
        }
    };
    if candidate.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Parent directory traversal (..) is not allowed.".to_string());
    }
    // Canonicalize the nearest existing ancestor so new files cannot escape via symlinks.
    let mut existing = candidate.clone();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name().map(|s| s.to_os_string()) else {
            return Err("Invalid target path.".to_string());
        };
        tail.push(name);
        if !existing.pop() {
            return Err("Invalid target path.".to_string());
        }
    }
    let mut resolved = existing
        .canonicalize()
        .map_err(|e| format!("Invalid target path: {e}"))?;
    for seg in tail.into_iter().rev() {
        resolved.push(seg);
    }
    if !resolved.starts_with(&canon_root) {
        return Err("Target path is outside the selected project folder.".to_string());
    }
    let rel = resolved
        .strip_prefix(&canon_root)
        .map_err(|_| "Target path is outside the selected project folder.".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    if rel.is_empty() {
        return Err("Target path cannot be the project root directory.".to_string());
    }
    let first_seg = rel.split('/').next().unwrap_or("");
    if first_seg.eq_ignore_ascii_case(".git") {
        return Err("Modifying .git/ is blocked for safety.".to_string());
    }
    Ok((canon_root, resolved, rel))
}

pub fn compute_line_diff(old_text: &str, new_text: &str) -> (usize, usize, Vec<String>) {
    let old_lines: Vec<&str> = old_text.lines().collect();
    let new_lines: Vec<&str> = new_text.lines().collect();
    if old_lines == new_lines {
        return (0, 0, Vec::new());
    }

    // Trim common prefix and suffix before bounded LCS so diffs stay snappy and clean.
    let mut prefix = 0usize;
    while prefix < old_lines.len() && prefix < new_lines.len() && old_lines[prefix] == new_lines[prefix] {
        prefix += 1;
    }
    let mut old_end = old_lines.len();
    let mut new_end = new_lines.len();
    while old_end > prefix && new_end > prefix && old_lines[old_end - 1] == new_lines[new_end - 1] {
        old_end -= 1;
        new_end -= 1;
    }

    let mid_old = &old_lines[prefix..old_end];
    let mid_new = &new_lines[prefix..new_end];
    let mut diff_lines: Vec<String> = Vec::new();
    let mut added = 0usize;
    let mut removed = 0usize;
    const MAX_DIFF_LINES: usize = 120;

    if prefix > 0 {
        let start = prefix.saturating_sub(2);
        if start > 0 {
            diff_lines.push("...".to_string());
        }
        for line in &old_lines[start..prefix] {
            if diff_lines.len() < MAX_DIFF_LINES {
                diff_lines.push(format!(" {line}"));
            }
        }
    }

    if mid_old.len() * mid_new.len() <= 250_000 {
        let n = mid_old.len();
        let m = mid_new.len();
        let cols = m + 1;
        let mut dp = vec![0u32; (n + 1) * cols];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                dp[i * cols + j] = if mid_old[i] == mid_new[j] {
                    dp[(i + 1) * cols + (j + 1)] + 1
                } else {
                    dp[(i + 1) * cols + j].max(dp[i * cols + (j + 1)])
                };
            }
        }
        let mut i = 0usize;
        let mut j = 0usize;
        while i < n || j < m {
            if i < n && j < m && mid_old[i] == mid_new[j] {
                if diff_lines.len() < MAX_DIFF_LINES {
                    diff_lines.push(format!(" {}", mid_old[i]));
                }
                i += 1;
                j += 1;
            } else if i < n && (j == m || dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
                removed += 1;
                if diff_lines.len() < MAX_DIFF_LINES {
                    diff_lines.push(format!("-{}", mid_old[i]));
                }
                i += 1;
            } else {
                added += 1;
                if diff_lines.len() < MAX_DIFF_LINES {
                    diff_lines.push(format!("+{}", mid_new[j]));
                }
                j += 1;
            }
        }
    } else {
        removed = mid_old.len();
        added = mid_new.len();
        for line in mid_old.iter().take(40) {
            if diff_lines.len() < MAX_DIFF_LINES {
                diff_lines.push(format!("-{line}"));
            }
        }
        for line in mid_new.iter().take(40) {
            if diff_lines.len() < MAX_DIFF_LINES {
                diff_lines.push(format!("+{line}"));
            }
        }
    }

    if old_end < old_lines.len() {
        let take = (old_lines.len() - old_end).min(2);
        for line in &old_lines[old_end..old_end + take] {
            if diff_lines.len() < MAX_DIFF_LINES {
                diff_lines.push(format!(" {line}"));
            }
        }
        if old_end + take < old_lines.len() && diff_lines.len() < MAX_DIFF_LINES {
            diff_lines.push("...".to_string());
        }
    }
    if added + removed > diff_lines.iter().filter(|l| l.starts_with('+') || l.starts_with('-')).count() {
        diff_lines.push("... (diff truncated)".to_string());
    }

    (added, removed, diff_lines)
}

#[allow(clippy::too_many_arguments)]
fn prepare_workspace_change(
    root: &Path,
    action: &str,
    path: &str,
    content: Option<&str>,
    target: Option<&str>,
    replacement: Option<&str>,
    to_path: Option<&str>,
) -> Result<(FileChangePreview, PathBuf, Option<PathBuf>, Option<String>), String> {
    let (_canon_root, src_abs, rel_path) = resolve_safe_project_target(root, path)?;
    match action {
        "write" => {
            let new_text = content.unwrap_or("").to_string();
            if new_text.len() > 2_000_000 {
                return Err("File content exceeds 2 MB safety limit.".to_string());
            }
            let is_new = !src_abs.exists();
            let old_text = if is_new {
                String::new()
            } else {
                std::fs::read_to_string(&src_abs)
                    .map_err(|e| format!("Could not read existing file: {e}"))?
            };
            let (added, removed, diff_lines) = compute_line_diff(&old_text, &new_text);
            Ok((
                FileChangePreview {
                    action: "write".to_string(),
                    rel_path,
                    to_rel_path: None,
                    added,
                    removed,
                    diff_lines,
                    is_new_file: is_new,
                },
                src_abs,
                None,
                Some(new_text),
            ))
        }
        "edit" => {
            if !src_abs.is_file() {
                return Err(format!("File not found: {rel_path}"));
            }
            let t = target.unwrap_or("");
            if t.is_empty() {
                return Err("Missing non-empty 'target' string for edit_file.".to_string());
            }
            let rep = replacement.unwrap_or("");
            let old_text = std::fs::read_to_string(&src_abs)
                .map_err(|e| format!("Could not read file: {e}"))?;
            let match_count = old_text.matches(t).count();
            if match_count == 0 {
                return Err(format!("Target text not found in {rel_path}."));
            }
            if match_count > 1 {
                return Err(format!(
                    "Target text matched {match_count} times in {rel_path}; include more surrounding context."
                ));
            }
            let new_text = old_text.replacen(t, rep, 1);
            let (added, removed, diff_lines) = compute_line_diff(&old_text, &new_text);
            Ok((
                FileChangePreview {
                    action: "edit".to_string(),
                    rel_path,
                    to_rel_path: None,
                    added,
                    removed,
                    diff_lines,
                    is_new_file: false,
                },
                src_abs,
                None,
                Some(new_text),
            ))
        }
        "move" => {
            if !src_abs.exists() {
                return Err(format!("Source path not found: {rel_path}"));
            }
            let to_raw = to_path.unwrap_or("");
            let (_r2, dst_abs, to_rel) = resolve_safe_project_target(root, to_raw)?;
            if dst_abs.exists() && dst_abs != src_abs {
                return Err(format!("Destination already exists: {to_rel}"));
            }
            Ok((
                FileChangePreview {
                    action: "move".to_string(),
                    rel_path: rel_path.clone(),
                    to_rel_path: Some(to_rel.clone()),
                    added: 0,
                    removed: 0,
                    diff_lines: vec![format!("-{rel_path}"), format!("+{to_rel}")],
                    is_new_file: false,
                },
                src_abs,
                Some(dst_abs),
                None,
            ))
        }
        other => Err(format!("Unknown workspace action: {other}")),
    }
}

pub fn preview_workspace_change(
    root: &Path,
    action: &str,
    path: &str,
    content: Option<&str>,
    target: Option<&str>,
    replacement: Option<&str>,
    to_path: Option<&str>,
) -> Result<FileChangePreview, String> {
    let (preview, _, _, _) =
        prepare_workspace_change(root, action, path, content, target, replacement, to_path)?;
    Ok(preview)
}

pub fn apply_workspace_change(
    root: &Path,
    action: &str,
    path: &str,
    content: Option<&str>,
    target: Option<&str>,
    replacement: Option<&str>,
    to_path: Option<&str>,
) -> Result<FileChangePreview, String> {
    let (preview, src_abs, dst_opt, new_text_opt) =
        prepare_workspace_change(root, action, path, content, target, replacement, to_path)?;
    match action {
        "write" | "edit" => {
            if let Some(parent) = src_abs.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating parent directory: {e}"))?;
            }
            let text = new_text_opt.unwrap_or_default();
            std::fs::write(&src_abs, text.as_bytes())
                .map_err(|e| format!("Failed writing {}: {e}", preview.rel_path))?;
            Ok(preview)
        }
        "move" => {
            let dst_abs = dst_opt.ok_or_else(|| "Missing destination path.".to_string())?;
            if let Some(parent) = dst_abs.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating destination folder: {e}"))?;
            }
            std::fs::rename(&src_abs, &dst_abs)
                .map_err(|e| format!("Failed moving file: {e}"))?;
            Ok(preview)
        }
        other => Err(format!("Unknown workspace action: {other}")),
    }
}

pub fn search_project_text(root: &Path, query: &str, limit: usize) -> Vec<WorkspaceSearchHit> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() || !root.is_dir() {
        return Vec::new();
    }
    let files = list_project_files(root, None, 400);
    let mut hits = Vec::new();
    for entry in files {
        if hits.len() >= limit {
            break;
        }
        if entry.bytes > 512_000 {
            continue;
        }
        let path = Path::new(&entry.full_path);
        let Ok(bytes) = std::fs::read(path) else { continue; };
        if bytes.iter().take(1024).any(|b| *b == 0) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        let mut per_file = 0usize;
        for (idx, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&needle) {
                let preview: String = line.trim().chars().take(180).collect();
                hits.push(WorkspaceSearchHit {
                    rel_path: entry.rel_path.clone(),
                    full_path: entry.full_path.clone(),
                    line: idx + 1,
                    preview,
                });
                per_file += 1;
                if per_file >= 5 || hits.len() >= limit {
                    break;
                }
            }
        }
    }
    hits
}

#[cfg(windows)]
#[link(name = "user32")]
unsafe extern "system" {
    fn MessageBeep(u_type: u32) -> i32;
}

pub fn send_native_notification(title: &str, body: &str) {
    #[cfg(windows)]
    {
        let title_owned = xml_escape(title);
        let body_owned = xml_escape(body);
        thread::spawn(move || {
            let script = format!(
                "$ErrorActionPreference='Stop'; \
                 try {{ \
                   [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
                   [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; \
                   $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}}\\WindowsPowerShell\\v1.0\\powershell.exe'); \
                   if ($notifier.Setting -ne 'Enabled') {{ Write-Output 'DISABLED'; exit 2 }} \
                   $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
                   $xml.LoadXml('<toast><visual><binding template=\"ToastGeneric\"><text>{title_owned}</text><text>{body_owned}</text></binding></visual></toast>'); \
                   $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
                   $notifier.Show($toast); \
                   Write-Output 'SHOWN'; \
                 }} catch {{ Write-Output 'FAILED'; exit 3 }}"
            );
            let mut cmd = Command::new("powershell");
            cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
            cmd.creation_flags(CREATE_NO_WINDOW);
            let shown = matches!(cmd.output(), Ok(out) if out.status.success());
            if !shown {
                // Fall back to a subtle Windows asterisk chime when toast notifications are disabled.
                unsafe {
                    let _ = MessageBeep(0x0000_0040);
                }
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (title, body);
    }
}

#[cfg(windows)]
fn xml_escape(input: &str) -> String {
    input
        .replace('\r', " ")
        .replace('\n', " ")
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

pub fn open_folder(path: &Path) -> Result<(), String> {
    if !path.is_dir() {
        return Err("Folder does not exist.".to_string());
    }
    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Could not open folder: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Open folder is implemented for Windows.".to_string())
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStreamChunkEvent {
    pub request_id: String,
    pub text: String,
}

pub type ChatStreamMap = Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>;

pub async fn stream_chat_completion(
    app: AppHandle,
    streams: ChatStreamMap,
    request_id: String,
    url: String,
    api_key: Option<String>,
    body: serde_json::Value,
) -> Result<(), String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut guard) = streams.lock() {
        guard.insert(request_id.clone(), Arc::clone(&cancel_flag));
    }

    let result = stream_chat_inner(&app, &cancel_flag, &request_id, &url, api_key.as_deref(), body).await;

    if let Ok(mut guard) = streams.lock() {
        guard.remove(&request_id);
    }
    result
}

async fn stream_chat_inner(
    app: &AppHandle,
    cancel_flag: &AtomicBool,
    request_id: &str,
    url: &str,
    api_key: Option<&str>,
    body: serde_json::Value,
) -> Result<(), String> {
    let client = shared_http_client()?;
    let mut req = client.post(url).json(&body);
    if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
        req = req.bearer_auth(key);
    }
    let resp = req.send().await.map_err(|e| format!("Network error: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let err_text = resp.text().await.unwrap_or_default();
        let detail = if err_text.trim().is_empty() {
            format!("HTTP {}", status.as_u16())
        } else if let Ok(v) = serde_json::from_str::<serde_json::Value>(&err_text) {
            let msg = v
                .pointer("/error/message")
                .or_else(|| v.get("message"))
                .and_then(|x| x.as_str())
                .unwrap_or(err_text.trim());
            format!("HTTP {}: {}", status.as_u16(), msg.chars().take(280).collect::<String>())
        } else {
            format!("HTTP {}: {}", status.as_u16(), err_text.trim().chars().take(280).collect::<String>())
        };
        return Err(detail);
    }

    let mut byte_stream = resp.bytes_stream();
    let mut carry: Vec<u8> = Vec::new();
    while let Some(chunk_res) = byte_stream.next().await {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err("__ABORTED__".to_string());
        }
        let chunk = chunk_res.map_err(|e| format!("Stream read error: {e}"))?;
        carry.extend_from_slice(&chunk);
        // Decode valid UTF-8 prefix and keep any split multi-byte sequence for the next chunk.
        let valid_len = match std::str::from_utf8(&carry) {
            Ok(_) => carry.len(),
            Err(e) => {
                if e.error_len().is_some() {
                    carry.len()
                } else {
                    e.valid_up_to()
                }
            }
        };
        if valid_len > 0 {
            let text = String::from_utf8_lossy(&carry[..valid_len]).to_string();
            carry.drain(..valid_len);
            let _ = app.emit(
                "chat-stream-chunk",
                ChatStreamChunkEvent {
                    request_id: request_id.to_string(),
                    text,
                },
            );
        }
    }
    if !carry.is_empty() && !cancel_flag.load(Ordering::Relaxed) {
        let text = String::from_utf8_lossy(&carry).to_string();
        let _ = app.emit(
            "chat-stream-chunk",
            ChatStreamChunkEvent {
                request_id: request_id.to_string(),
                text,
            },
        );
    }
    Ok(())
}

pub fn cancel_chat_stream(streams: &ChatStreamMap, request_id: &str) {
    if let Ok(guard) = streams.lock()
        && let Some(flag) = guard.get(request_id)
    {
        flag.store(true, Ordering::Relaxed);
    }
}

pub async fn check_health(port: u16) -> bool {
    check_health_url(&format!("http://127.0.0.1:{port}/health"), None).await
}

pub async fn check_health_url(url: &str, api_key: Option<&str>) -> bool {
    let Ok(client) = shared_http_client() else {
        return false;
    };
    let mut req = client
        .get(url)
        .timeout(std::time::Duration::from_millis(1200));
    if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
        req = req.bearer_auth(key);
    }
    matches!(req.send().await, Ok(r) if r.status().is_success())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MagnitudeModelEntry {
    pub model_id: String,
    pub display_name: String,
    pub quant: String,
    pub size_gb: f64,
    pub loaded: bool,
    pub est_tps: Option<f64>,
    pub folder_path: Option<String>,
    pub supported: bool,
    pub unsupported_reason: Option<String>,
}

pub fn magnitude_sync_and_list(exe_path: &str, dirs: &[String]) -> Result<Vec<MagnitudeModelEntry>, String> {
    for d in dirs {
        let trimmed = d.trim();
        if trimmed.is_empty() || !Path::new(trimmed).is_dir() {
            continue;
        }
        let mut add_cmd = Command::new(exe_path);
        add_cmd.args(["models", "folders", "add", trimmed]);
        #[cfg(windows)]
        add_cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = add_cmd.output();
    }

    let mut cmd = Command::new(exe_path);
    cmd.args(["models", "list", "--json"]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd
        .output()
        .map_err(|e| format!("Failed to run magnitude models list: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "magnitude models list failed.".to_string()
        } else {
            err
        });
    }
    let text = String::from_utf8_lossy(&out.stdout);
    parse_magnitude_models_json(&text)
}

pub fn parse_magnitude_models_json(raw: &str) -> Result<Vec<MagnitudeModelEntry>, String> {
    let val: serde_json::Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("Invalid JSON from magnitude models list: {e}"))?;
    let mut out = Vec::new();
    if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            let model_id = item
                .get("modelId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if model_id.is_empty() {
                continue;
            }
            let display_name = item
                .pointer("/presentation/displayName")
                .and_then(|v| v.as_str())
                .unwrap_or(&model_id)
                .to_string();
            let quant = item
                .pointer("/servingState/metadata/quantization")
                .or_else(|| item.pointer("/presentation/variantLabel"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let size_gb = item
                .get("storageBytes")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0)
                / (1024.0 * 1024.0 * 1024.0);
            let res_tag = item
                .pointer("/acquisitionState/residencyState/_tag")
                .and_then(|v| v.as_str())
                .unwrap_or("Unloaded");
            let loaded = res_tag.eq_ignore_ascii_case("Loaded") || res_tag.eq_ignore_ascii_case("Active");
            let est_tps = item
                .pointer("/servingState/assessment/residency/performance/samples/0/estimatedTokensPerSecond")
                .and_then(|v| v.as_f64());
            let folder_path = item
                .pointer("/origin/source/path")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            out.push(MagnitudeModelEntry {
                model_id,
                display_name,
                quant,
                size_gb,
                loaded,
                est_tps,
                folder_path,
                supported: true,
                unsupported_reason: None,
            });
        }
    }
    if let Some(arr) = val.get("unsupported").and_then(|v| v.as_array()) {
        for item in arr {
            let model_id = item
                .get("modelId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if model_id.is_empty() {
                continue;
            }
            let display_name = item
                .get("displayName")
                .and_then(|v| v.as_str())
                .unwrap_or(&model_id)
                .to_string();
            let folder_path = item
                .pointer("/origin/source/path")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let reason = item
                .get("detail")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            out.push(MagnitudeModelEntry {
                model_id,
                display_name,
                quant: String::new(),
                size_gb: 0.0,
                loaded: false,
                est_tps: None,
                folder_path,
                supported: false,
                unsupported_reason: reason,
            });
        }
    }
    Ok(out)
}

pub fn magnitude_load_model(
    app: &AppHandle,
    exe_path: &str,
    model_id: &str,
    ctx_size: Option<u32>,
) -> Result<(), String> {
    if let Some(ctx) = ctx_size {
        let mut ctx_cmd = Command::new(exe_path);
        ctx_cmd.args(["models", "context", model_id, &ctx.to_string()]);
        #[cfg(windows)]
        ctx_cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = ctx_cmd.output();
    }

    let mut cmd = Command::new(exe_path);
    cmd.args(["models", "load", model_id])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let _ = app.emit("server-log", format!("[magnitude] loading {model_id}..."));
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to run magnitude models load: {e}"))?;

    if let Some(stdout) = child.stdout.take() {
        let a = app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let _ = a.emit("server-log", line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let a = app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                let _ = a.emit("server-log", line);
            }
        });
    }

    let status = child
        .wait()
        .map_err(|e| format!("Error waiting for magnitude models load: {e}"))?;
    if !status.success() {
        return Err(format!("magnitude models load exited with {status}"));
    }
    Ok(())
}

pub fn list_ollama_models(exe_path: Option<&str>) -> Vec<String> {
    let bin = exe_path.unwrap_or("ollama");
    let mut cmd = Command::new(bin);
    cmd.arg("list");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let Ok(out) = cmd.output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .skip(1)
        .filter_map(|line| line.split_whitespace().next())
        .map(|s| s.to_string())
        .collect()
}

pub async fn fetch_openai_models(base_url: &str, api_key: Option<&str>) -> Result<Vec<String>, String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Base URL is empty.".to_string());
    }
    let models_url = format!("{trimmed}/models");
    let client = shared_http_client()?;
    let mut req = client
        .get(&models_url)
        .timeout(std::time::Duration::from_secs(4));
    if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
        req = req.bearer_auth(key);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Could not reach {models_url}: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("GET {models_url} returned HTTP {status}"));
    }
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid JSON from {models_url}: {e}"))?;
    let mut ids = Vec::new();
    if let Some(arr) = body.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                ids.push(id.to_string());
            }
        }
    } else if let Some(arr) = body.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").or_else(|| item.get("name")).and_then(|v| v.as_str()) {
                ids.push(id.to_string());
            }
        }
    }
    Ok(ids)
}

pub fn spawn_server(
    app: AppHandle,
    procs: Arc<Mutex<ChildProcesses>>,
    exe_path: String,
    args: Vec<String>,
) -> Result<(), String> {
    spawn_server_with_env(app, procs, exe_path, args, Vec::new())
}

pub fn spawn_server_with_env(
    app: AppHandle,
    procs: Arc<Mutex<ChildProcesses>>,
    exe_path: String,
    args: Vec<String>,
    env_vars: Vec<(String, String)>,
) -> Result<(), String> {
    let mut guard = procs.lock().map_err(|_| "Process lock poisoned.")?;
    if let Some(mut existing) = guard.server.take() {
        kill_process_tree(&mut existing);
    }

    let mut cmd = Command::new(&exe_path);
    cmd.args(&args).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in env_vars {
        if !k.trim().is_empty() {
            cmd.env(k, v);
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(|e| format!("Failed to spawn server ({exe_path}): {e}"))?;

    if let Some(stdout) = child.stdout.take() {
        let a = app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                emit_tps_if_present(&a, &line);
                let _ = a.emit("server-log", line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let a = app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                emit_tps_if_present(&a, &line);
                let _ = a.emit("server-log", line);
            }
        });
    }

    guard.server = Some(child);
    drop(guard);

    thread::spawn(move || loop {
        thread::sleep(std::time::Duration::from_millis(350));
        let mut g = match procs.lock() { Ok(g) => g, Err(_) => break };
        let exited = match g.server.as_mut() {
            Some(c) => match c.try_wait() {
                Ok(Some(status)) => { g.server = None; Some(format!("{status}")) }
                Ok(None) => None,
                Err(e) => { g.server = None; Some(format!("error: {e}")) }
            },
            None => break,
        };
        drop(g);
        if let Some(code) = exited {
            let _ = app.emit("server-exit", code);
            break;
        }
    });

    Ok(())
}

pub fn stop_server(procs: &Arc<Mutex<ChildProcesses>>) -> Result<(), String> {
    let mut guard = procs.lock().map_err(|_| "Process lock poisoned.")?;
    if let Some(mut c) = guard.server.take() {
        kill_process_tree(&mut c);
    }
    Ok(())
}

pub fn run_fit_params(
    exe_path: &str,
    model_path: &str,
    ctx_size: u32,
    target_mib: u32,
    kv_type: &str,
    flash_attn: bool,
    single_slot: bool,
) -> FitParamsResult {
    let mut base_args = vec![
        "-m".to_string(),
        model_path.to_string(),
        "-c".to_string(),
        ctx_size.to_string(),
        "-fitt".to_string(),
        target_mib.to_string(),
        "-fa".to_string(),
        if flash_attn { "on" } else { "off" }.to_string(),
    ];
    if single_slot {
        base_args.push("-np".to_string());
        base_args.push("1".to_string());
    }
    if !kv_type.is_empty() && kv_type != "f16" {
        base_args.push("-ctk".to_string());
        base_args.push(kv_type.to_string());
        base_args.push("-ctv".to_string());
        base_args.push(kv_type.to_string());
    }

    let mut cmd = Command::new(exe_path);
    cmd.args(&base_args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            let arg_text = if stdout.trim().is_empty() {
                stderr.as_str()
            } else {
                stdout.as_str()
            };
            let ngl = extract_flag_i32(arg_text, "-ngl")
                .or_else(|| extract_flag_i32(arg_text, "--n-gpu-layers"));
            let n_cpu_moe = extract_flag_u32(arg_text, "-ncmoe")
                .or_else(|| extract_flag_u32(arg_text, "--n-cpu-moe"));
            let ctx = extract_flag_u32(arg_text, "-c")
                .or_else(|| extract_flag_u32(arg_text, "--ctx-size"));

            let mut est = FitMemoryEstimate::default();
            let mut fitp_out = String::new();
            if out.status.success() {
                let mut cmd2 = Command::new(exe_path);
                cmd2.args(&base_args);
                cmd2.args(["-fitp", "on"]);
                #[cfg(windows)]
                cmd2.creation_flags(CREATE_NO_WINDOW);
                if let Ok(o2) = cmd2.output()
                    && o2.status.success()
                {
                    fitp_out = String::from_utf8_lossy(&o2.stdout).to_string();
                    est = parse_fit_print(&fitp_out);
                }
            }

            let combined = if fitp_out.trim().is_empty() {
                format!("{stdout}\n{stderr}").trim().to_string()
            } else {
                format!("{}\n{}", stdout.trim(), fitp_out.trim())
            };

            FitParamsResult {
                ok: out.status.success(),
                ngl,
                n_cpu_moe,
                ctx_size: ctx,
                vram_model_mib: est.vram_model_mib,
                vram_kv_mib: est.vram_kv_mib,
                vram_compute_mib: est.vram_compute_mib,
                host_model_mib: est.host_model_mib,
                host_compute_mib: est.host_compute_mib,
                raw_output: combined,
                error: if out.status.success() { None } else { Some(stderr.trim().to_string()) },
            }
        }
        Err(e) => FitParamsResult {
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
            error: Some(format!("Failed to execute llama-fit-params: {e}")),
        },
    }
}

#[derive(Default, Debug, PartialEq, Eq)]
struct FitMemoryEstimate {
    vram_model_mib: Option<u32>,
    vram_kv_mib: Option<u32>,
    vram_compute_mib: Option<u32>,
    host_model_mib: Option<u32>,
    host_compute_mib: Option<u32>,
}

fn parse_fit_print(stdout: &str) -> FitMemoryEstimate {
    let mut est = FitMemoryEstimate::default();
    for line in stdout.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 4 {
            continue;
        }
        let (Ok(model), Ok(kv), Ok(comp)) = (
            cols[1].parse::<u32>(),
            cols[2].parse::<u32>(),
            cols[3].parse::<u32>(),
        ) else {
            continue;
        };
        if cols[0].eq_ignore_ascii_case("host") {
            est.host_model_mib = Some(model);
            est.host_compute_mib = Some(comp);
        } else {
            est.vram_model_mib = Some(est.vram_model_mib.unwrap_or(0) + model);
            est.vram_kv_mib = Some(est.vram_kv_mib.unwrap_or(0) + kv);
            est.vram_compute_mib = Some(est.vram_compute_mib.unwrap_or(0) + comp);
        }
    }
    est
}

fn extract_flag_i32(text: &str, flag: &str) -> Option<i32> {
    let tokens: Vec<&str> = text.split_whitespace().collect();
    for i in 0..tokens.len().saturating_sub(1) {
        if tokens[i] == flag {
            let cleaned = tokens[i + 1].trim_matches(|c: char| !c.is_ascii_digit() && c != '-');
            if let Ok(v) = cleaned.parse::<i32>() {
                return Some(v);
            }
        }
    }
    None
}

fn extract_flag_u32(text: &str, flag: &str) -> Option<u32> {
    extract_flag_i32(text, flag).and_then(|v| u32::try_from(v).ok())
}

pub fn run_bench(exe_path: &str, label: String, mut args: Vec<String>) -> BenchResult {
    let mut display_args = args.clone();
    // Strip verbose model path from display table.
    if let Some(m_idx) = display_args.iter().position(|a| a == "-m")
        && m_idx + 1 < display_args.len()
    {
        display_args.drain(m_idx..=m_idx + 1);
    }

    args.push("-o".to_string());
    args.push("json".to_string());

    let mut cmd = Command::new(exe_path);
    cmd.args(&args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            let mut pp_tps = None;
            let mut tg_tps = None;
            if let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&text) {
                for row in arr {
                    let avg = row.get("avg_ts").and_then(|v| v.as_f64());
                    let n_prompt = row.get("n_prompt").and_then(|v| v.as_u64()).unwrap_or(0);
                    let n_gen = row.get("n_gen").and_then(|v| v.as_u64()).unwrap_or(0);
                    if n_prompt > 0 && n_gen == 0 { pp_tps = avg; }
                    if n_gen > 0 && n_prompt == 0 { tg_tps = avg; }
                }
            }
            BenchResult { ok: true, label, pp_tps, tg_tps, args: display_args, error: None }
        }
        Ok(out) => BenchResult {
            ok: false,
            label,
            pp_tps: None,
            tg_tps: None,
            args: display_args,
            error: Some(String::from_utf8_lossy(&out.stderr).trim().to_string()),
        },
        Err(e) => BenchResult {
            ok: false,
            label,
            pp_tps: None,
            tg_tps: None,
            args: display_args,
            error: Some(format!("Failed to run llama-bench: {e}")),
        },
    }
}

pub fn spawn_quantize(
    app: AppHandle,
    procs: Arc<Mutex<ChildProcesses>>,
    exe_path: String,
    args: Vec<String>,
) -> Result<(), String> {
    let mut guard = procs.lock().map_err(|_| "Process lock poisoned.")?;
    if guard.quantize.is_some() {
        return Err("Quantization is already running.".to_string());
    }

    let mut cmd = Command::new(&exe_path);
    cmd.args(&args).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(|e| format!("Failed to spawn llama-quantize: {e}"))?;

    if let Some(stdout) = child.stdout.take() {
        let a = app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(ev) = parse_quantize_progress(&line) {
                    let _ = a.emit("quantize-progress", ev);
                }
                let _ = a.emit("quantize-log", line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let a = app.clone();
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Some(ev) = parse_quantize_progress(&line) {
                    let _ = a.emit("quantize-progress", ev);
                }
                let _ = a.emit("quantize-log", line);
            }
        });
    }

    guard.quantize = Some(child);
    drop(guard);

    thread::spawn(move || loop {
        thread::sleep(std::time::Duration::from_millis(300));
        let mut g = match procs.lock() { Ok(g) => g, Err(_) => break };
        let exited = match g.quantize.as_mut() {
            Some(c) => match c.try_wait() {
                Ok(Some(status)) => { g.quantize = None; Some(status.success()) }
                Ok(None) => None,
                Err(_) => { g.quantize = None; Some(false) }
            },
            None => break,
        };
        drop(g);
        if let Some(ok) = exited {
            let _ = app.emit("quantize-exit", ok);
            break;
        }
    });

    Ok(())
}

pub fn stop_quantize(procs: &Arc<Mutex<ChildProcesses>>) -> Result<(), String> {
    let mut guard = procs.lock().map_err(|_| "Process lock poisoned.")?;
    if let Some(mut c) = guard.quantize.take() {
        kill_process_tree(&mut c);
    }
    Ok(())
}

fn emit_tps_if_present(app: &AppHandle, line: &str) {
    let lower = line.to_lowercase();
    if lower.contains("eval time") && lower.contains("tokens per second") && !lower.contains("prompt eval")
        && let Some(idx) = lower.find("tokens per second")
        && let Some(num) = line[..idx].trim().split_whitespace().last()
        && let Ok(val) = num.parse::<f64>()
    {
        let _ = app.emit("server-tps", val);
    }
}

pub fn parse_quantize_progress(line: &str) -> Option<QuantizeProgressEvent> {
    let open = line.find('[')?;
    let close = line[open..].find(']')? + open;
    let inside = &line[open + 1..close];
    let (left, right) = inside.split_once('/')?;
    let current: u32 = left.trim().parse().ok()?;
    let total: u32 = right.trim().parse().ok()?;
    if total == 0 || current > total { return None; }
    Some(QuantizeProgressEvent { current, total, pct: (current as f32 / total as f32) * 100.0 })
}

pub async fn download_llamacpp_vulkan(app: AppHandle) -> Result<String, String> {
    let client = shared_http_client()?;

    let _ = app.emit("download-progress", DownloadProgress {
        phase: "Fetching latest ggml-org/llama.cpp release...".to_string(),
        asset_name: String::new(), downloaded_bytes: 0, total_bytes: 0, done: false, error: None, installed_dir: None,
    });

    let release: serde_json::Value = client
        .get("https://api.github.com/repos/ggml-org/llama.cpp/releases/latest")
        .send().await.map_err(|e| format!("GitHub API error: {e}"))?
        .error_for_status().map_err(|e| format!("GitHub HTTP error: {e}"))?
        .json().await.map_err(|e| format!("GitHub JSON error: {e}"))?;

    let assets = release.get("assets").and_then(|v| v.as_array())
        .ok_or_else(|| "No release assets found.".to_string())?;
    let asset = assets.iter()
        .find(|a| a.get("name").and_then(|n| n.as_str()).is_some_and(|n| n.ends_with("-bin-win-vulkan-x64.zip")))
        .ok_or_else(|| "No *-bin-win-vulkan-x64.zip asset found.".to_string())?;

    let asset_name = asset.get("name").and_then(|n| n.as_str()).unwrap_or("llama-vulkan.zip").to_string();
    let dl_url = asset.get("browser_download_url").and_then(|u| u.as_str()).ok_or_else(|| "Missing asset URL.".to_string())?.to_string();
    let expected_size = asset.get("size").and_then(|s| s.as_u64()).unwrap_or(0);

    let bin_dir = vise_bin_dir();
    std::fs::create_dir_all(&bin_dir).map_err(|e| format!("Create bin dir error: {e}"))?;
    let zip_path = bin_dir.join(&asset_name);

    let resp = client.get(&dl_url).send().await.map_err(|e| format!("Download failed: {e}"))?
        .error_for_status().map_err(|e| format!("Download HTTP error: {e}"))?;
    let total_bytes = resp.content_length().unwrap_or(expected_size);
    let mut file = std::fs::File::create(&zip_path).map_err(|e| format!("Create zip error: {e}"))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Stream interrupted: {e}"))?;
        file.write_all(&bytes).map_err(|e| format!("Write error: {e}"))?;
        downloaded += bytes.len() as u64;
        if last_emit.elapsed().as_millis() >= 120 || downloaded == total_bytes {
            last_emit = Instant::now();
            let _ = app.emit("download-progress", DownloadProgress {
                phase: "Downloading Vulkan build...".to_string(),
                asset_name: asset_name.clone(), downloaded_bytes: downloaded, total_bytes, done: false, error: None, installed_dir: None,
            });
        }
    }
    drop(file);

    let _ = app.emit("download-progress", DownloadProgress {
        phase: "Extracting binaries...".to_string(),
        asset_name: asset_name.clone(), downloaded_bytes: downloaded, total_bytes, done: false, error: None, installed_dir: None,
    });

    let bin_clone = bin_dir.clone();
    let zip_clone = zip_path.clone();
    tokio::task::spawn_blocking(move || extract_flat_safe(&zip_clone, &bin_clone))
        .await.map_err(|e| format!("Extract thread error: {e}"))??;
    let _ = std::fs::remove_file(&zip_path);
    let installed_str = bin_dir.to_string_lossy().to_string();

    let _ = app.emit("download-progress", DownloadProgress {
        phase: "Done".to_string(), asset_name, downloaded_bytes: downloaded, total_bytes, done: true, error: None, installed_dir: Some(installed_str.clone()),
    });
    Ok(installed_str)
}

fn extract_flat_safe(zip_path: &Path, target_dir: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("Open zip error: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip: {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("Zip entry error: {e}"))?;
        if entry.is_dir() { continue; }
        let enclosed = entry.enclosed_name().ok_or_else(|| "Unsafe path in zip.".to_string())?;
        if enclosed.components().any(|c| matches!(c, Component::ParentDir | Component::Prefix(_))) {
            return Err("Unsafe path in zip.".to_string());
        }
        let Some(fname) = enclosed.file_name() else { continue; };
        let out_path = target_dir.join(fname);
        let mut out_file = std::fs::File::create(&out_path).map_err(|e| format!("Extract error: {e}"))?;
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).map_err(|e| format!("Read zip entry error: {e}"))?;
        out_file.write_all(&buf).map_err(|e| format!("Write extracted file error: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_llama_quantize_tensor_progress() {
        let ev = parse_quantize_progress("[  42/ 291] blk.5.attn_q.weight - [ 4096, 4096]").unwrap();
        assert_eq!(ev.current, 42);
        assert_eq!(ev.total, 291);
        assert!(parse_quantize_progress("[10/0]").is_none());
    }

    #[test]
    fn extracts_fit_params_flags() {
        let out = "suggested: -ngl 36 -ncmoe 12 -c 16384";
        assert_eq!(extract_flag_i32(out, "-ngl"), Some(36));
        assert_eq!(extract_flag_u32(out, "-ncmoe"), Some(12));
        assert_eq!(extract_flag_u32(out, "-c"), Some(16384));

        // Real b13638 llama-fit-params output when the whole model fits on GPU.
        assert_eq!(extract_flag_i32("-c 16384 -ngl -1", "-ngl"), Some(-1));
        assert_eq!(extract_flag_u32("-c 16384 -ngl -1", "-c"), Some(16384));
    }

    #[test]
    fn parses_fit_print_memory_table() {
        let stdout = "Vulkan0 4455 1226 344 \nHost 333 0 48 \n";
        let est = parse_fit_print(stdout);
        assert_eq!(est.vram_model_mib, Some(4455));
        assert_eq!(est.vram_kv_mib, Some(1226));
        assert_eq!(est.vram_compute_mib, Some(344));
        assert_eq!(est.host_model_mib, Some(333));
        assert_eq!(est.host_compute_mib, Some(48));
    }

    #[test]
    fn project_file_reader_blocks_escape_paths() {
        let base = std::env::temp_dir().join("vise_proj_sec_test");
        let root = base.join("workspace");
        let outside = base.join("secret.txt");
        let inside = root.join("main.rs");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(&inside, "fn main() {}").unwrap();
        std::fs::write(&outside, "nope").unwrap();

        let files = list_project_files(&root, Some("main"), 10);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].rel_path, "main.rs");
        assert!(read_project_file_safe(&root, &inside).is_ok());
        assert!(read_project_file_safe(&root, &outside).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn parses_magnitude_models_list_json() {
        let raw = r#"{
          "models": [{
            "modelId": "local:qwen4-35b-a3b-iq2_m:abc123",
            "presentation": { "displayName": "Qwen4 35B A3B", "variantLabel": "IQ3_XXS" },
            "storageBytes": 26612994336,
            "origin": { "source": { "path": "D:\\models" } },
            "servingState": {
              "metadata": { "quantization": "IQ3_XXS" },
              "assessment": { "residency": { "performance": { "samples": [{ "estimatedTokensPerSecond": 1.41 }] } } }
            },
            "acquisitionState": { "residencyState": { "_tag": "Unloaded" } }
          }],
          "unsupported": [{
            "modelId": "local:qwen3-8b:def456",
            "displayName": "Qwen3 8B",
            "origin": { "source": { "path": "D:\\models" } },
            "detail": "no registered model family"
          }]
        }"#;
        let list = parse_magnitude_models_json(raw).unwrap();
        assert_eq!(list.len(), 2);
        assert!(list[0].supported);
        assert_eq!(list[0].model_id, "local:qwen4-35b-a3b-iq2_m:abc123");
        assert!(!list[0].loaded);
        assert!(list[0].est_tps.is_some());
        assert!(!list[1].supported);
        assert_eq!(list[1].unsupported_reason.as_deref(), Some("no registered model family"));
    }

    #[test]
    fn line_diff_and_workspace_mutations_work_safely() {
        let base = std::env::temp_dir().join("vise_edit_tools_test");
        let root = base.join("proj");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&root).unwrap();

        // Escape and .git must be blocked.
        assert!(preview_workspace_change(&root, "write", "../evil.txt", Some("x"), None, None, None).is_err());
        assert!(preview_workspace_change(&root, "write", ".git/config", Some("x"), None, None, None).is_err());

        // Write new file.
        let p_write = preview_workspace_change(&root, "write", "main.cpp", Some("int a = 1;\nint b = 2;\nint c = 3;\n"), None, None, None).unwrap();
        assert_eq!(p_write.rel_path, "main.cpp");
        assert_eq!(p_write.added, 3);
        assert_eq!(p_write.removed, 0);
        assert!(!root.join("main.cpp").exists());

        let applied = apply_workspace_change(&root, "write", "main.cpp", Some("int a = 1;\nint b = 2;\nint c = 3;\n"), None, None, None).unwrap();
        assert_eq!(applied.added, 3);
        assert!(root.join("main.cpp").exists());

        // Edit file.
        let edited = apply_workspace_change(&root, "edit", "main.cpp", None, Some("int b = 2;"), Some("int b = 20;\nint d = 40;"), None).unwrap();
        assert_eq!(edited.added, 2);
        assert_eq!(edited.removed, 1);

        // Move file inside root.
        let moved = apply_workspace_change(&root, "move", "main.cpp", None, None, None, Some("src/main.cpp")).unwrap();
        assert_eq!(moved.to_rel_path.as_deref(), Some("src/main.cpp"));
        assert!(root.join("src/main.cpp").exists());
        assert!(!root.join("main.cpp").exists());

        // Move outside root must fail.
        assert!(apply_workspace_change(&root, "move", "src/main.cpp", None, None, None, Some("../outside.cpp")).is_err());

        // Ambiguous edit matching multiple occurrences must fail loudly.
        std::fs::write(root.join("dup.txt"), "foo\nbar\nfoo\n").unwrap();
        assert!(apply_workspace_change(&root, "edit", "dup.txt", None, Some("foo"), Some("baz"), None).is_err());

        // Move onto an existing file must fail instead of clobbering.
        assert!(apply_workspace_change(&root, "move", "dup.txt", None, None, None, Some("src/main.cpp")).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn workspace_search_finds_matches_and_skips_ignored_dirs() {
        let base = std::env::temp_dir().join("vise_search_test");
        let root = base.join("ws");
        let ignored = root.join("node_modules");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&ignored).unwrap();
        std::fs::write(root.join("app.ts"), "export const magicNeedle = 42;\n").unwrap();
        std::fs::write(ignored.join("dep.ts"), "export const magicNeedle = 99;\n").unwrap();
        std::fs::write(root.join("bin.dat"), b"magicNeedle\0binary").unwrap();

        let hits = search_project_text(&root, "MAGICNEEDLE", 20);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].rel_path, "app.ts");
        assert_eq!(hits[0].line, 1);
        assert!(search_project_text(&root, "   ", 10).is_empty());

        let _ = std::fs::remove_dir_all(&base);
    }
}
