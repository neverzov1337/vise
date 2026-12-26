use crate::engine::{self, McpServerConfig};
use crate::gguf::{self, ModelSpec};
use crate::hardware;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FitEstimate {
    pub model_name: String,
    pub quant: String,
    pub ctx_size: u32,
    pub kv_type: String,
    pub flash_attn: bool,
    pub n_gpu_layers: u32,
    pub n_cpu_moe: u32,
    pub vram_total_gb: f64,
    pub ram_total_gb: f64,
    pub os_ram_gb: f64,
    pub llama_ram_gb: f64,
    pub pagefile_available_gb: f64,
    pub weights_gpu_gb: f64,
    pub weights_cpu_gb: f64,
    pub kv_cache_gb: f64,
    pub compute_buf_gb: f64,
    pub vram_used_gb: f64,
    pub ram_used_gb: f64,
    pub estimated_tps: Option<f64>,
    pub verdict: String,
    pub verdict_title: String,
    pub verdict_detail: String,
    pub is_paged: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolDescriptor {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalMcpToolResult {
    pub ok: bool,
    pub text: String,
    pub error: Option<String>,
}

#[derive(Clone, Debug)]
pub struct FitRequest {
    pub ctx_size: u32,
    pub kv_type: String,
    pub flash_attn: bool,
    pub n_gpu_layers: u32,
    pub n_cpu_moe: u32,
    pub ubatch_size: u32,
    pub os_vram_reserve_gb: f64,
    pub os_ram_reserve_gb: f64,
    pub llama_ram_gb: f64,
    pub pagefile_available_gb: f64,
    pub mmap_enabled: bool,
    pub cpu_only: bool,
}

fn kv_bytes_per_elem(kv: &str) -> f64 {
    match kv {
        "f16" => 2.0,
        "f8_e4m3" => 1.0,
        "q8_0" => 34.0 / 32.0,
        _ => 18.0 / 32.0,
    }
}

pub fn estimate_fit(
    model: &ModelSpec,
    req: &FitRequest,
    vram_total_gb: f64,
    ram_total_gb: f64,
    gpu_bw_gbps: Option<f64>,
) -> FitEstimate {
    let blocks = model.block_count.max(1) as f64;
    let (weights_gpu_gb, weights_cpu_gb) = if req.cpu_only {
        (0.0, model.size_gb)
    } else if model.is_moe {
        let always_gpu_frac = if model.expert_count > 0 && model.expert_used_count > 0 {
            ((model.expert_used_count as f64 / model.expert_count as f64) * 1.6 + 0.14).clamp(0.18, 0.45)
        } else {
            0.22
        };
        let expert_frac = 1.0 - always_gpu_frac;
        let cpu_ratio = (req.n_cpu_moe.min(model.block_count) as f64) / blocks;
        let cpu_gb = model.size_gb * expert_frac * cpu_ratio;
        ( (model.size_gb - cpu_gb).max(0.0), cpu_gb )
    } else {
        let gpu_ratio = (req.n_gpu_layers.min(model.block_count) as f64) / blocks;
        let gpu_gb = model.size_gb * gpu_ratio;
        (gpu_gb, (model.size_gb - gpu_gb).max(0.0))
    };

    let kv_bytes = 2.0
        * model.block_count as f64
        * model.kv_layer_ratio
        * model.kv_heads as f64
        * model.head_dim as f64
        * req.ctx_size as f64
        * kv_bytes_per_elem(&req.kv_type);
    let kv_cache_gb = kv_bytes / (1024.0 * 1024.0 * 1024.0);

    let ubatch_factor = (req.ubatch_size as f64 / 512.0).max(0.25);
    let compute_buf_gb = if req.cpu_only {
        0.0
    } else if req.flash_attn {
        0.35 + 0.15 * ubatch_factor
    } else {
        0.72 + 0.28 * ubatch_factor
    };

    let os_vram = if req.cpu_only { 0.0 } else { req.os_vram_reserve_gb };
    let vram_used_gb = if req.cpu_only {
        0.0
    } else {
        os_vram + weights_gpu_gb + kv_cache_gb + compute_buf_gb
    };
    let ram_kv_gb = if req.cpu_only { kv_cache_gb } else { 0.0 };
    let ram_used_gb = req.os_ram_reserve_gb + weights_cpu_gb + ram_kv_gb;

    let efficiency = 0.55;
    let ddr_bw = 50.0;
    let estimated_tps = if req.cpu_only {
        Some(((ddr_bw / model.size_gb.max(0.2)) * efficiency * 0.3).max(0.1))
    } else if let Some(bw) = gpu_bw_gbps.filter(|b| *b > 0.0) {
        if model.is_moe && weights_cpu_gb > 0.05 {
            let active_frac = if model.expert_count > 0 && model.expert_used_count > 0 {
                (0.16 + (model.expert_used_count as f64 / model.expert_count as f64) * 0.84).min(1.0)
            } else {
                0.22
            };
            let active_gb = (model.size_gb * active_frac).max(0.4);
            let expert_t = active_gb / ddr_bw;
            let gpu_t = active_gb / (bw * efficiency);
            Some(((1.0 / (expert_t + gpu_t)) * 0.8).max(0.1))
        } else if weights_cpu_gb > 0.05 {
            Some((1.0 / (weights_gpu_gb / (bw * efficiency) + weights_cpu_gb / ddr_bw)).max(0.1))
        } else {
            Some(((bw / model.size_gb.max(0.2)) * efficiency).max(0.1))
        }
    } else {
        None
    };

    let pf_usable = (req.pagefile_available_gb * 0.75).min(ram_total_gb * 0.75).max(0.0);
    let can_page_mmap = req.mmap_enabled
        && weights_cpu_gb <= (ram_total_gb - 1.5).max(1.0)
        && ram_used_gb <= ram_total_gb + pf_usable;

    let (verdict, verdict_title, verdict_detail, is_paged) =
        if !req.cpu_only && vram_total_gb > 0.0 && vram_used_gb > vram_total_gb {
            (
                "overflow_vram",
                "Over VRAM",
                format!(
                    "Over by {:.2} GB. Raise CPU offload or lower context.",
                    vram_used_gb - vram_total_gb
                ),
                false,
            )
        } else if ram_total_gb > 0.0 && ram_used_gb > ram_total_gb {
            if can_page_mmap {
                (
                    "paged",
                    "Tight (mmap)",
                    format!(
                        "{:.1} GB over physical RAM; cold weights spill to SSD/pagefile ({:.1} GB free).",
                        ram_used_gb - ram_total_gb,
                        req.pagefile_available_gb
                    ),
                    true,
                )
            } else {
                (
                    "overflow_ram",
                    "Too Large",
                    format!(
                        "Needs {:.1} GB of {:.1} GB RAM. Lower context, enable mmap, or pick a smaller model.",
                        ram_used_gb, ram_total_gb
                    ),
                    false,
                )
            }
        } else if weights_cpu_gb > 0.05 {
            (
                "hybrid",
                "GPU + RAM",
                format!(
                    "{weights_gpu_gb:.2} GB on GPU, {weights_cpu_gb:.2} GB in RAM."
                ),
                false,
            )
        } else {
            (
                "vram",
                "Fits GPU",
                format!(
                    "{:.2} GB free headroom on your GPU.",
                    (vram_total_gb - vram_used_gb).max(0.0)
                ),
                false,
            )
        };

    FitEstimate {
        model_name: model.name.clone(),
        quant: model.quant.clone(),
        ctx_size: req.ctx_size,
        kv_type: req.kv_type.clone(),
        flash_attn: req.flash_attn,
        n_gpu_layers: req.n_gpu_layers,
        n_cpu_moe: req.n_cpu_moe,
        vram_total_gb,
        ram_total_gb,
        os_ram_gb: req.os_ram_reserve_gb,
        llama_ram_gb: req.llama_ram_gb,
        pagefile_available_gb: req.pagefile_available_gb,
        weights_gpu_gb,
        weights_cpu_gb,
        kv_cache_gb,
        compute_buf_gb,
        vram_used_gb,
        ram_used_gb,
        estimated_tps,
        verdict: verdict.to_string(),
        verdict_title: verdict_title.to_string(),
        verdict_detail,
        is_paged,
    }
}

pub fn build_server_args_for_model(
    model: &ModelSpec,
    ctx_size: u32,
    kv_type: &str,
    flash_attn: bool,
    n_gpu_layers: u32,
    n_cpu_moe: u32,
    threads: usize,
    port: u16,
    mmap_enabled: bool,
) -> Vec<String> {
    let model_arg = model
        .file_path
        .clone()
        .unwrap_or_else(|| format!("{}-{}.gguf", model.name, model.quant));
    let is_qwen4 = model.name.to_lowercase().contains("qwen4")
        || model.arch.to_lowercase().contains("qwen4");
    let mut args = vec![
        "-m".to_string(),
        model_arg,
        "-ngl".to_string(),
        if model.is_moe { "99".to_string() } else { n_gpu_layers.to_string() },
    ];
    if model.is_moe && n_cpu_moe > 0 {
        args.push("--n-cpu-moe".to_string());
        args.push(n_cpu_moe.to_string());
    }
    args.push("-t".to_string());
    args.push(threads.max(1).to_string());
    args.push("-c".to_string());
    args.push(ctx_size.to_string());
    args.push("-b".to_string());
    args.push(if is_qwen4 { "1024" } else { "2048" }.to_string());
    args.push("-ub".to_string());
    args.push(if is_qwen4 { "512" } else { "2048" }.to_string());
    args.push("-np".to_string());
    args.push("1".to_string());
    args.push("--kv-unified".to_string());
    args.push("--flash-attn".to_string());
    args.push(if flash_attn { "on" } else { "off" }.to_string());
    if kv_type != "f16" {
        args.push("--cache-type-k".to_string());
        args.push(kv_type.to_string());
        args.push("--cache-type-v".to_string());
        args.push(kv_type.to_string());
    }
    args.push("--jinja".to_string());
    if !mmap_enabled {
        args.push("--no-mmap".to_string());
    } else if is_qwen4 {
        args.push("--load-mode".to_string());
        args.push("mmap".to_string());
        args.push("--lazy-mode".to_string());
        args.push("on".to_string());
        args.push("-ot".to_string());
        args.push("per_layer_token_embd=CPU".to_string());
    }
    args.push("--metrics".to_string());
    args.push("--port".to_string());
    args.push(port.to_string());
    args
}

pub fn format_cli_string(exe: &str, args: &[String]) -> String {
    let q = |s: &str| {
        if s.contains(' ') {
            format!("\"{s}\"")
        } else {
            s.to_string()
        }
    };
    let mut parts = vec![q(exe)];
    parts.extend(args.iter().map(|a| q(a)));
    parts.join(" ")
}

fn vise_tool_definitions() -> Value {
    json!([
        {
            "name": "vise_status",
            "description": "Inspect live hardware (GPU, VRAM, RAM, OS vs llama-server RAM, pagefile) and local llama-server health.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "port": { "type": "integer", "description": "llama-server HTTP port (default 8080)." }
                }
            }
        },
        {
            "name": "vise_list_models",
            "description": "List discovered local GGUF model files with parsed architecture, quant, size, and MoE metadata.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "vise_estimate_fit",
            "description": "Estimate VRAM, RAM (excluding running llama-server working set), mmap paging headroom, and speed for a local GGUF.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "model_path": { "type": "string", "description": "Absolute path to .gguf model file." },
                    "ctx_size": { "type": "integer", "description": "Context window tokens (default 8192)." },
                    "kv_type": { "type": "string", "description": "KV cache type: f16, f8_e4m3, q8_0, q4_0." },
                    "n_gpu_layers": { "type": "integer", "description": "Layers on GPU for dense models." },
                    "n_cpu_moe": { "type": "integer", "description": "MoE expert layers kept in RAM." },
                    "flash_attn": { "type": "boolean", "description": "Enable flash attention." },
                    "mmap": { "type": "boolean", "description": "Whether mmap paging is enabled (default true)." }
                },
                "required": ["model_path"]
            }
        },
        {
            "name": "vise_server_command",
            "description": "Build the recommended llama-server.exe command line and args for a local GGUF model.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "model_path": { "type": "string", "description": "Absolute path to .gguf model file." },
                    "ctx_size": { "type": "integer" },
                    "kv_type": { "type": "string" },
                    "n_gpu_layers": { "type": "integer" },
                    "n_cpu_moe": { "type": "integer" },
                    "flash_attn": { "type": "boolean" },
                    "port": { "type": "integer" }
                },
                "required": ["model_path"]
            }
        },
        {
            "name": "vise_chat",
            "description": "Send a prompt to the running local llama-server OpenAI-compatible endpoint and return the response.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": { "type": "string", "description": "User prompt text." },
                    "system": { "type": "string", "description": "Optional system prompt." },
                    "port": { "type": "integer", "description": "Server port (default 8080)." },
                    "max_tokens": { "type": "integer", "description": "Max completion tokens (default 1024)." },
                    "temperature": { "type": "number", "description": "Sampling temperature (default 0.3)." }
                },
                "required": ["prompt"]
            }
        },
        {
            "name": "vise_list_project_files",
            "description": "Safely list files inside a project directory (skipping .git, node_modules, target, dist).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root_path": { "type": "string", "description": "Absolute project folder path." },
                    "query": { "type": "string", "description": "Optional filename filter." }
                },
                "required": ["root_path"]
            }
        },
        {
            "name": "vise_read_project_file",
            "description": "Safely read a file contained inside root_path (blocks path traversal).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root_path": { "type": "string" },
                    "file_path": { "type": "string" }
                },
                "required": ["root_path", "file_path"]
            }
        },
        {
            "name": "vise_search_project_text",
            "description": "Search text inside a project folder (case-insensitive, skips binary and build dirs).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root_path": { "type": "string" },
                    "query": { "type": "string" },
                    "limit": { "type": "integer" }
                },
                "required": ["root_path", "query"]
            }
        }
    ])
}

pub async fn query_local_chat(
    port: u16,
    prompt: &str,
    system: Option<&str>,
    max_tokens: u32,
    temperature: f64,
) -> Result<Value, String> {
    let mut messages = Vec::new();
    if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
        messages.push(json!({ "role": "system", "content": sys.trim() }));
    }
    messages.push(json!({ "role": "user", "content": prompt }));
    let url = format!("http://127.0.0.1:{port}/v1/chat/completions");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP init error: {e}"))?;
    let resp = client
        .post(&url)
        .json(&json!({
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": false
        }))
        .send()
        .await
        .map_err(|e| format!("Could not reach llama-server on :{port}: {e}"))?;
    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid response JSON (HTTP {status}): {e}"))?;
    if !status.is_success() {
        return Err(format!("llama-server HTTP {status}: {body}"));
    }
    Ok(body)
}

fn tool_text_ok(val: Value) -> Value {
    let text = serde_json::to_string_pretty(&val).unwrap_or_else(|_| val.to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn tool_text_err(msg: String) -> Value {
    json!({
        "content": [{ "type": "text", "text": msg }],
        "isError": true
    })
}

fn run_fit_from_args(args: &Value) -> Result<(ModelSpec, FitEstimate), String> {
    let model_path = args
        .get("model_path")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing required argument: model_path".to_string())?;
    let spec = gguf::parse_gguf_header(Path::new(model_path))?;
    let hw = hardware::scan_hardware();
    let tel = hardware::quick_telemetry_snapshot();
    let is_qwen4 = spec.name.to_lowercase().contains("qwen4") || spec.arch.to_lowercase().contains("qwen4");
    let ctx_size = args.get("ctx_size").and_then(|v| v.as_u64()).map(|n| n as u32).unwrap_or(8192);
    let kv_type = args
        .get("kv_type")
        .and_then(|v| v.as_str())
        .unwrap_or(if is_qwen4 { "q8_0" } else { "f16" })
        .to_string();
    let flash_attn = args.get("flash_attn").and_then(|v| v.as_bool()).unwrap_or(is_qwen4 || kv_type != "f16");
    let n_gpu_layers = args
        .get("n_gpu_layers")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32)
        .unwrap_or(spec.block_count);
    let n_cpu_moe = args
        .get("n_cpu_moe")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32)
        .unwrap_or(if is_qwen4 { 18 } else if spec.is_moe { spec.block_count / 2 } else { 0 });
    let mmap_enabled = args.get("mmap").and_then(|v| v.as_bool()).unwrap_or(true);
    let vram_total = hw.gpus.first().map(|g| g.vram_gb).unwrap_or(0.0);
    let os_ram = tel
        .as_ref()
        .map(|t| t.os_ram_used_gb)
        .unwrap_or((hw.ram_total_gb - hw.ram_available_gb).max(0.5));
    let llama_ram = tel.as_ref().map(|t| t.llama_ram_gb).unwrap_or(0.0);
    let pf_avail = tel.as_ref().map(|t| t.pagefile_available_gb).unwrap_or(0.0);
    let req = FitRequest {
        ctx_size,
        kv_type,
        flash_attn,
        n_gpu_layers,
        n_cpu_moe,
        ubatch_size: if is_qwen4 { 512 } else { 2048 },
        os_vram_reserve_gb: 1.0,
        os_ram_reserve_gb: os_ram,
        llama_ram_gb: llama_ram,
        pagefile_available_gb: pf_avail,
        mmap_enabled,
        cpu_only: vram_total <= 0.0,
    };
    let est = estimate_fit(&spec, &req, vram_total, hw.ram_total_gb, hw.gpu_bandwidth_gbps);
    Ok((spec, est))
}

fn dispatch_tool(name: &str, args: &Value, rt: &tokio::runtime::Runtime) -> Value {
    match name {
        "vise_status" => {
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(8080) as u16;
            let hw = hardware::scan_hardware();
            let tel = hardware::quick_telemetry_snapshot();
            let healthy = rt.block_on(engine::check_health(port));
            tool_text_ok(json!({
                "serverHealthy": healthy,
                "port": port,
                "hardware": hw,
                "telemetry": tel
            }))
        }
        "vise_list_models" => {
            let models = gguf::discover_local_models();
            tool_text_ok(json!({ "models": models }))
        }
        "vise_estimate_fit" => match run_fit_from_args(args) {
            Ok((spec, est)) => tool_text_ok(json!({ "model": spec, "fit": est })),
            Err(e) => tool_text_err(e),
        },
        "vise_server_command" => match run_fit_from_args(args) {
            Ok((spec, est)) => {
                let hw = hardware::scan_hardware();
                let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(8080) as u16;
                let mmap_enabled = args.get("mmap").and_then(|v| v.as_bool()).unwrap_or(true);
                let server_args = build_server_args_for_model(
                    &spec,
                    est.ctx_size,
                    &est.kv_type,
                    est.flash_attn,
                    est.n_gpu_layers,
                    est.n_cpu_moe,
                    hw.physical_cores,
                    port,
                    mmap_enabled,
                );
                let exe = hw.tools.llama_server.unwrap_or_else(|| "llama-server.exe".to_string());
                let command = format_cli_string(&exe, &server_args);
                tool_text_ok(json!({ "exe": exe, "args": server_args, "command": command, "fit": est }))
            }
            Err(e) => tool_text_err(e),
        },
        "vise_chat" => {
            let Some(prompt) = args.get("prompt").and_then(|v| v.as_str()) else {
                return tool_text_err("Missing required argument: prompt".to_string());
            };
            let system = args.get("system").and_then(|v| v.as_str());
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(8080) as u16;
            let max_tokens = args.get("max_tokens").and_then(|v| v.as_u64()).unwrap_or(1024) as u32;
            let temperature = args.get("temperature").and_then(|v| v.as_f64()).unwrap_or(0.3);
            match rt.block_on(query_local_chat(port, prompt, system, max_tokens, temperature)) {
                Ok(body) => {
                    let content = body
                        .pointer("/choices/0/message/content")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let timings = body.get("timings").cloned().unwrap_or(Value::Null);
                    tool_text_ok(json!({ "content": content, "timings": timings }))
                }
                Err(e) => tool_text_err(e),
            }
        }
        "vise_list_project_files" => {
            let Some(root) = args.get("root_path").and_then(|v| v.as_str()) else {
                return tool_text_err("Missing required argument: root_path".to_string());
            };
            let query = args.get("query").and_then(|v| v.as_str());
            let files = engine::list_project_files(Path::new(root), query, 80);
            tool_text_ok(json!({ "files": files }))
        }
        "vise_read_project_file" => {
            let Some(root) = args.get("root_path").and_then(|v| v.as_str()) else {
                return tool_text_err("Missing required argument: root_path".to_string());
            };
            let Some(fp) = args.get("file_path").and_then(|v| v.as_str()) else {
                return tool_text_err("Missing required argument: file_path".to_string());
            };
            let resolved = {
                let p = PathBuf::from(fp);
                if p.is_absolute() { p } else { PathBuf::from(root).join(p) }
            };
            match engine::read_project_file_safe(Path::new(root), &resolved) {
                Ok(att) => tool_text_ok(json!(att)),
                Err(e) => tool_text_err(e),
            }
        }
        "vise_search_project_text" => {
            let Some(root) = args.get("root_path").and_then(|v| v.as_str()) else {
                return tool_text_err("Missing required argument: root_path".to_string());
            };
            let Some(query) = args.get("query").and_then(|v| v.as_str()) else {
                return tool_text_err("Missing required argument: query".to_string());
            };
            let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(30) as usize;
            let hits = engine::search_project_text(Path::new(root), query, limit.min(100));
            tool_text_ok(json!({ "hits": hits }))
        }
        other => tool_text_err(format!("Unknown tool: {other}")),
    }
}

pub fn handle_jsonrpc_message(msg: &Value, rt: &tokio::runtime::Runtime) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = msg.get("params").unwrap_or(&Value::Null);

    // Notifications (no id) receive no response.
    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }
    let resp_id = id.unwrap_or(Value::Null);

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {
                "tools": { "listChanged": false }
            },
            "serverInfo": {
                "name": "vise",
                "version": env!("CARGO_PKG_VERSION")
            }
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": vise_tool_definitions() })),
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").unwrap_or(&Value::Null);
            Ok(dispatch_tool(name, args, rt))
        }
        _ => Err((-32601, format!("Method not found: {method}"))),
    };

    Some(match result {
        Ok(res) => json!({ "jsonrpc": "2.0", "id": resp_id, "result": res }),
        Err((code, message)) => json!({
            "jsonrpc": "2.0",
            "id": resp_id,
            "error": { "code": code, "message": message }
        }),
    })
}

pub fn serve_mcp_stdio() -> Result<(), String> {
    let rt = tokio::runtime::Runtime::new().map_err(|e| format!("Tokio init error: {e}"))?;
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();

    for line in stdin.lock().lines() {
        let line = line.map_err(|e| format!("stdin read error: {e}"))?;
        let trimmed = line.trim_start_matches('\u{feff}').trim();
        if trimmed.is_empty() {
            continue;
        }
        let msg: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                });
                writeln!(out, "{err}").map_err(|we| format!("stdout write error: {we}"))?;
                let _ = out.flush();
                continue;
            }
        };
        if let Some(resp) = handle_jsonrpc_message(&msg, &rt) {
            writeln!(out, "{resp}").map_err(|e| format!("stdout write error: {e}"))?;
            out.flush().map_err(|e| format!("stdout flush error: {e}"))?;
        }
    }
    Ok(())
}

// Lightweight stdio MCP client for connecting external MCP servers inside Vise Chat.
fn build_mcp_command(server: &McpServerConfig) -> Command {
    let raw = server.command.trim();
    #[cfg(windows)]
    {
        let lower = raw.to_lowercase();
        let needs_cmd = lower.ends_with(".cmd")
            || lower.ends_with(".bat")
            || matches!(lower.as_str(), "npx" | "npm" | "pnpm" | "yarn" | "uvx");
        if needs_cmd {
            let mut cmd = Command::new("cmd.exe");
            cmd.args(["/C", raw]);
            cmd.args(&server.args);
            cmd.creation_flags(CREATE_NO_WINDOW);
            return cmd;
        }
    }
    let mut cmd = Command::new(raw);
    cmd.args(&server.args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn write_json_line(stdin: &mut impl Write, val: &Value) -> Result<(), String> {
    let line = serde_json::to_string(val).map_err(|e| format!("JSON error: {e}"))?;
    writeln!(stdin, "{line}")
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("Failed writing to MCP server: {e}"))
}

fn wait_for_id(
    rx: &mpsc::Receiver<Result<Value, String>>,
    expected_id: i64,
    deadline: std::time::Instant,
    server_name: &str,
    timeout_secs: u64,
) -> Result<Value, String> {
    loop {
        let now = std::time::Instant::now();
        if now >= deadline {
            return Err(format!("MCP server '{server_name}' timed out after {timeout_secs}s."));
        }
        let rem = deadline - now;
        match rx.recv_timeout(rem) {
            Ok(Ok(val)) => {
                if val.get("id").and_then(|v| v.as_i64()) == Some(expected_id) {
                    return Ok(val);
                }
            }
            Ok(Err(e)) => return Err(e),
            Err(_) => {
                return Err(format!("MCP server '{server_name}' timed out after {timeout_secs}s."));
            }
        }
    }
}

fn mcp_roundtrip(server: &McpServerConfig, request: Value, timeout_secs: u64) -> Result<Value, String> {
    if server.command.trim().is_empty() {
        return Err("MCP server command is empty.".to_string());
    }
    let mut cmd = build_mcp_command(server);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn MCP server '{}': {e}", server.name))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "MCP stdin unavailable.".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "MCP stdout unavailable.".to_string())?;
    let stderr = child.stderr.take();

    let stderr_buf = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let stderr_clone = std::sync::Arc::clone(&stderr_buf);
    if let Some(err_stream) = stderr {
        thread::spawn(move || {
            for line in BufReader::new(err_stream).lines().take(20).map_while(Result::ok) {
                if let Ok(mut buf) = stderr_clone.lock()
                    && buf.len() < 1200
                {
                    if !buf.is_empty() {
                        buf.push(' ');
                    }
                    buf.push_str(line.trim());
                }
            }
        });
    }

    let (tx, rx) = mpsc::channel::<Result<Value, String>>();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let trimmed = line.trim_start_matches('\u{feff}').trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(trimmed)
                && val.get("id").is_some()
            {
                let _ = tx.send(Ok(val));
            }
        }
        let _ = tx.send(Err("MCP server closed stdout before responding.".to_string()));
    });

    let deadline = std::time::Instant::now() + Duration::from_secs(timeout_secs);
    let target_id = request.get("id").and_then(|v| v.as_i64()).unwrap_or(2);
    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "vise-desktop", "version": env!("CARGO_PKG_VERSION") }
        }
    });
    let initialized_notif = json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized",
        "params": {}
    });

    let res = (|| {
        write_json_line(&mut stdin, &init_req)?;
        let init_resp = wait_for_id(&rx, 1, deadline, &server.name, timeout_secs)?;
        if let Some(err) = init_resp.get("error") {
            return Err(format!("MCP initialize error: {err}"));
        }
        write_json_line(&mut stdin, &initialized_notif)?;
        write_json_line(&mut stdin, &request)?;
        wait_for_id(&rx, target_id, deadline, &server.name, timeout_secs)
    })();

    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();
    match res {
        Ok(v) => Ok(v),
        Err(msg) => {
            let err_tail = stderr_buf.lock().map(|s| s.clone()).unwrap_or_default();
            if err_tail.is_empty() {
                Err(msg)
            } else {
                Err(format!("{msg} (stderr: {err_tail})"))
            }
        }
    }
}

pub fn list_external_mcp_tools(server: &McpServerConfig) -> Result<Vec<McpToolDescriptor>, String> {
    let req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/list",
        "params": {}
    });
    let resp = mcp_roundtrip(server, req, 15)?;
    if let Some(err) = resp.get("error") {
        return Err(format!("MCP error: {err}"));
    }
    let arr = resp
        .pointer("/result/tools")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "MCP server returned invalid tools list.".to_string())?;
    let mut out = Vec::new();
    for item in arr {
        let Some(name) = item.get("name").and_then(|v| v.as_str()) else { continue; };
        let desc = item
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let schema = item
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
        out.push(McpToolDescriptor {
            name: name.to_string(),
            description: desc,
            input_schema: schema,
        });
    }
    Ok(out)
}

pub fn call_external_mcp_tool(
    server: &McpServerConfig,
    tool_name: &str,
    arguments: Value,
) -> ExternalMcpToolResult {
    let req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": arguments
        }
    });
    match mcp_roundtrip(server, req, 30) {
        Ok(resp) => {
            if let Some(err) = resp.get("error") {
                return ExternalMcpToolResult {
                    ok: false,
                    text: String::new(),
                    error: Some(err.to_string()),
                };
            }
            let is_err = resp
                .pointer("/result/isError")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let mut texts = Vec::new();
            if let Some(arr) = resp.pointer("/result/content").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                        texts.push(t.to_string());
                    }
                }
            }
            let combined = texts.join("\n");
            ExternalMcpToolResult {
                ok: !is_err,
                text: combined.clone(),
                error: if is_err { Some(combined) } else { None },
            }
        }
        Err(e) => ExternalMcpToolResult {
            ok: false,
            text: String::new(),
            error: Some(e),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn qwen4_spec() -> ModelSpec {
        ModelSpec {
            id: "test:qwen4".to_string(),
            name: "Qwen4-35B-A3B".to_string(),
            quant: "UD-IQ2_M".to_string(),
            file_path: Some("D:\\models\\Qwen4-35B-A3B-UD-IQ2_M-00001-of-00002.gguf".to_string()),
            size_gb: 14.06,
            is_reference: false,
            source_label: "Local disk".to_string(),
            arch: "qwen4exp".to_string(),
            is_moe: true,
            block_count: 41,
            kv_layer_ratio: 0.25,
            kv_heads: 2,
            head_dim: 256,
            expert_count: 256,
            expert_used_count: 8,
            context_length: 1_048_576,
            active_note: "MoE test".to_string(),
            shard_count: 2,
            total_size_gb: 24.79,
            lazy_shard_gb: 10.73,
            format: "gguf".to_string(),
            is_drafter: false,
        }
    }

    #[test]
    fn qwen4_fits_without_double_counting_server_ram() {
        let spec = qwen4_spec();
        // Simulating screenshot: total live RAM 15.1 GB minus running llama-server 8.13 GB = 6.97 GB OS apps.
        let req = FitRequest {
            ctx_size: 8192,
            kv_type: "q8_0".to_string(),
            flash_attn: true,
            n_gpu_layers: 41,
            n_cpu_moe: 18,
            ubatch_size: 512,
            os_vram_reserve_gb: 1.0,
            os_ram_reserve_gb: 6.97,
            llama_ram_gb: 8.13,
            pagefile_available_gb: 12.0,
            mmap_enabled: true,
            cpu_only: false,
        };
        let fit = estimate_fit(&spec, &req, 11.98, 15.93, Some(384.0));
        assert_eq!(fit.verdict, "hybrid");
        assert!(!fit.is_paged);
        assert!(fit.ram_used_gb < 15.93, "ram_used_gb={}", fit.ram_used_gb);
        assert!(fit.vram_used_gb < 11.98, "vram_used_gb={}", fit.vram_used_gb);
    }

    #[test]
    fn heavy_background_apps_use_mmap_tight_instead_of_too_large() {
        let spec = qwen4_spec();
        let req = FitRequest {
            ctx_size: 8192,
            kv_type: "q8_0".to_string(),
            flash_attn: true,
            n_gpu_layers: 41,
            n_cpu_moe: 18,
            ubatch_size: 512,
            os_vram_reserve_gb: 1.0,
            os_ram_reserve_gb: 12.2,
            llama_ram_gb: 0.0,
            pagefile_available_gb: 13.0,
            mmap_enabled: true,
            cpu_only: false,
        };
        let fit = estimate_fit(&spec, &req, 11.98, 15.93, Some(384.0));
        assert_eq!(fit.verdict, "paged");
        assert!(fit.is_paged);
        assert_eq!(fit.verdict_title, "Tight (mmap)");
    }

    #[test]
    fn disabled_mmap_overflow_stays_too_large() {
        let spec = qwen4_spec();
        let req = FitRequest {
            ctx_size: 8192,
            kv_type: "q8_0".to_string(),
            flash_attn: true,
            n_gpu_layers: 41,
            n_cpu_moe: 18,
            ubatch_size: 512,
            os_vram_reserve_gb: 1.0,
            os_ram_reserve_gb: 12.5,
            llama_ram_gb: 0.0,
            pagefile_available_gb: 13.0,
            mmap_enabled: false,
            cpu_only: false,
        };
        let fit = estimate_fit(&spec, &req, 11.98, 15.93, Some(384.0));
        assert_eq!(fit.verdict, "overflow_ram");
        assert_eq!(fit.verdict_title, "Too Large");
    }

    #[test]
    fn mcp_jsonrpc_initialize_list_and_errors() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let init = handle_jsonrpc_message(
            &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }),
            &rt,
        )
        .unwrap();
        assert_eq!(init.pointer("/result/protocolVersion").and_then(|v| v.as_str()), Some("2024-11-05"));
        assert_eq!(init.pointer("/result/serverInfo/name").and_then(|v| v.as_str()), Some("vise"));

        let notif = handle_jsonrpc_message(
            &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            &rt,
        );
        assert!(notif.is_none());

        let tools = handle_jsonrpc_message(
            &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
            &rt,
        )
        .unwrap();
        let arr = tools.pointer("/result/tools").and_then(|v| v.as_array()).unwrap();
        assert!(arr.len() >= 7);

        let unknown = handle_jsonrpc_message(
            &json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "nope", "arguments": {} } }),
            &rt,
        )
        .unwrap();
        assert_eq!(unknown.pointer("/result/isError").and_then(|v| v.as_bool()), Some(true));

        let bad_method = handle_jsonrpc_message(
            &json!({ "jsonrpc": "2.0", "id": 4, "method": "bogus/method" }),
            &rt,
        )
        .unwrap();
        assert_eq!(bad_method.pointer("/error/code").and_then(|v| v.as_i64()), Some(-32601));
    }

    #[test]
    fn mcp_read_file_blocks_escape() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let base = std::env::temp_dir().join("vise_mcp_sec_test");
        let root = base.join("proj");
        let outside = base.join("secret.txt");
        let inside = root.join("hello.txt");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(&inside, "hi mcp").unwrap();
        std::fs::write(&outside, "secret").unwrap();

        let ok = handle_jsonrpc_message(
            &json!({
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": {
                    "name": "vise_read_project_file",
                    "arguments": { "root_path": root.to_string_lossy(), "file_path": "hello.txt" }
                }
            }),
            &rt,
        )
        .unwrap();
        assert_eq!(ok.pointer("/result/isError").and_then(|v| v.as_bool()), Some(false));

        let blocked = handle_jsonrpc_message(
            &json!({
                "jsonrpc": "2.0",
                "id": 11,
                "method": "tools/call",
                "params": {
                    "name": "vise_read_project_file",
                    "arguments": { "root_path": root.to_string_lossy(), "file_path": "../secret.txt" }
                }
            }),
            &rt,
        )
        .unwrap();
        assert_eq!(blocked.pointer("/result/isError").and_then(|v| v.as_bool()), Some(true));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn server_args_respect_mmap_false_for_qwen4() {
        let spec = qwen4_spec();
        let no_mmap_args = build_server_args_for_model(&spec, 8192, "q8_0", true, 41, 18, 8, 8080, false);
        assert!(no_mmap_args.contains(&"--no-mmap".to_string()));
        assert!(!no_mmap_args.contains(&"--lazy-mode".to_string()));
        assert!(!no_mmap_args.contains(&"--load-mode".to_string()));

        let mmap_args = build_server_args_for_model(&spec, 8192, "q8_0", true, 41, 18, 8, 8080, true);
        assert!(!mmap_args.contains(&"--no-mmap".to_string()));
        assert!(mmap_args.contains(&"--load-mode".to_string()));
        assert!(mmap_args.contains(&"--lazy-mode".to_string()));
    }
}
