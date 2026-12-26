use serde_json::json;
use std::path::Path;
use vise_lib::mcp::{self, FitRequest};
use vise_lib::{engine, gguf, hardware};

fn print_help() {
    println!(
        "vise-cli {}\n\
Local LLM memory caliper, launcher helper, and MCP server.\n\n\
USAGE:\n\
  vise-cli mcp                                   Start stdio MCP server (2024-11-05)\n\
  vise-cli status [--port 8080] [--json]         Show hardware, live RAM/VRAM, and server status\n\
  vise-cli models [--json]                       List discovered local GGUF models\n\
  vise-cli squeeze <model.gguf> [options]        Estimate VRAM/RAM fit & recommended flags\n\
  vise-cli ask <prompt> [options]                Send a prompt to local llama-server\n\n\
SQUEEZE OPTIONS:\n\
  --ctx <tokens>     Context size (default 8192)\n\
  --kv <type>        f16 | f8_e4m3 | q8_0 | q4_0\n\
  --ngl <layers>     GPU layers for dense models\n\
  --ncmoe <layers>   MoE expert layers kept in RAM\n\
  --no-mmap          Disable mmap paging simulation\n\
  --port <port>      Server port for generated command (default 8080)\n\
  --json             JSON output\n\n\
ASK OPTIONS:\n\
  --port <port>      Server port (default 8080)\n\
  --system <text>    Optional system prompt\n\
  --max-tokens <n>   Max output tokens (default 1024)\n\
  --temp <float>     Sampling temperature (default 0.3)\n",
        env!("CARGO_PKG_VERSION")
    );
}

fn flag_value(args: &[String], flag: &str) -> Option<String> {
    let prefix = format!("{flag}=");
    for i in 0..args.len() {
        if args[i] == flag {
            return args.get(i + 1).cloned();
        }
        if let Some(rest) = args[i].strip_prefix(&prefix) {
            return Some(rest.to_string());
        }
    }
    None
}

fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|a| a == flag)
}

fn positional_args(args: &[String], value_flags: &[&str]) -> Vec<String> {
    let mut out = Vec::new();
    let mut skip_next = false;
    for a in args {
        if skip_next {
            skip_next = false;
            continue;
        }
        if value_flags.contains(&a.as_str()) {
            skip_next = true;
            continue;
        }
        if value_flags.iter().any(|f| a.starts_with(&format!("{f}="))) {
            continue;
        }
        if a.starts_with("--") {
            continue;
        }
        out.push(a.clone());
    }
    out
}

fn cmd_status(args: &[String]) -> i32 {
    let cfg = engine::load_settings();
    let port: u16 = flag_value(args, "--port")
        .and_then(|s| s.parse().ok())
        .unwrap_or(cfg.port);
    let as_json = has_flag(args, "--json");
    let mut hw = hardware::scan_hardware();
    if hw.tools.llama_server.is_none() { hw.tools.llama_server = cfg.llama_server_path; }
    if hw.tools.llama_bench.is_none() { hw.tools.llama_bench = cfg.llama_bench_path; }
    if hw.tools.llama_fit_params.is_none() { hw.tools.llama_fit_params = cfg.llama_fit_params_path; }
    if hw.tools.llama_quantize.is_none() { hw.tools.llama_quantize = cfg.llama_quantize_path; }
    if hw.tools.llmfit.is_none() { hw.tools.llmfit = cfg.llmfit_path; }
    if hw.tools.basalt.is_none() { hw.tools.basalt = cfg.basalt_path; }
    if hw.tools.magnitude.is_none() { hw.tools.magnitude = cfg.magnitude_path; }
    if hw.tools.ollama.is_none() { hw.tools.ollama = cfg.ollama_path; }
    let tel = hardware::quick_telemetry_snapshot();
    let rt = match tokio::runtime::Runtime::new() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Runtime error: {e}");
            return 1;
        }
    };
    let healthy = rt.block_on(engine::check_health(port));

    if as_json {
        let out = json!({
            "serverHealthy": healthy,
            "port": port,
            "hardware": hw,
            "telemetry": tel
        });
        println!("{}", serde_json::to_string_pretty(&out).unwrap_or_default());
    } else {
        println!("Vise CLI {}", env!("CARGO_PKG_VERSION"));
        println!("Server :{port} : {}", if healthy { "ONLINE" } else { "offline" });
        if let Some(gpu) = hw.gpus.first() {
            println!("GPU          : {} ({:.1} GB VRAM, {})", gpu.name, gpu.vram_gb, gpu.recommended_backend);
        }
        println!("CPU          : {} ({}C / {}T)", hw.cpu_name, hw.physical_cores, hw.logical_threads);
        if let Some(t) = tel {
            println!(
                "RAM          : {:.1} / {:.1} GB used (OS {:.1} GB, llama-server {:.1} GB)",
                t.ram_used_gb, t.ram_total_gb, t.os_ram_used_gb, t.llama_ram_gb
            );
            println!(
                "Pagefile     : {:.1} GB free / {:.1} GB total",
                t.pagefile_available_gb, t.pagefile_total_gb
            );
            if let Some(v) = t.vram_used_gb {
                println!("Live VRAM    : {:.1} GB used", v);
            }
        }
        println!("llama-server : {}", hw.tools.llama_server.as_deref().unwrap_or("not found"));
        println!("vise-cli     : {}", hw.tools.vise_cli.as_deref().unwrap_or("self"));
    }
    0
}

fn cmd_models(args: &[String]) -> i32 {
    let cfg = engine::load_settings();
    let models = gguf::discover_local_models_in(&cfg.extra_model_dirs);
    if has_flag(args, "--json") {
        println!("{}", serde_json::to_string_pretty(&models).unwrap_or_default());
        return 0;
    }
    if models.is_empty() {
        println!("No local .gguf models discovered.");
        return 0;
    }
    for m in models {
        let extra = if m.lazy_shard_gb > 0.1 {
            format!(" (+{:.1} GB lazy)", m.lazy_shard_gb)
        } else {
            String::new()
        };
        println!(
            "{:<34} {:<10} {:>6.2} GB{}  {}",
            m.name,
            m.quant,
            m.size_gb,
            extra,
            m.file_path.as_deref().unwrap_or("")
        );
    }
    0
}

fn cmd_squeeze(args: &[String]) -> i32 {
    const VALUE_FLAGS: &[&str] = &["--ctx", "--kv", "--ngl", "--ncmoe", "--port"];
    let Some(model_path) = positional_args(args, VALUE_FLAGS).into_iter().next() else {
        eprintln!("Usage: vise-cli squeeze <model.gguf> [--ctx 8192] [--kv q8_0] [--ncmoe 18] [--ngl 36]");
        return 2;
    };
    let spec = match gguf::parse_gguf_header(Path::new(&model_path)) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("GGUF error: {e}");
            return 1;
        }
    };
    let hw = hardware::scan_hardware();
    let tel = hardware::quick_telemetry_snapshot();
    let is_qwen4 = spec.name.to_lowercase().contains("qwen4") || spec.arch.to_lowercase().contains("qwen4");
    let ctx_size: u32 = flag_value(args, "--ctx").and_then(|s| s.parse().ok()).unwrap_or(8192);
    let kv_type = flag_value(args, "--kv").unwrap_or_else(|| if is_qwen4 { "q8_0".to_string() } else { "f16".to_string() });
    let n_gpu_layers: u32 = flag_value(args, "--ngl").and_then(|s| s.parse().ok()).unwrap_or(spec.block_count);
    let n_cpu_moe: u32 = flag_value(args, "--ncmoe")
        .and_then(|s| s.parse().ok())
        .unwrap_or(if is_qwen4 { 18 } else if spec.is_moe { spec.block_count / 2 } else { 0 });
    let port: u16 = flag_value(args, "--port").and_then(|s| s.parse().ok()).unwrap_or(8080);
    let mmap_enabled = !has_flag(args, "--no-mmap");
    let flash_attn = is_qwen4 || kv_type != "f16";
    let vram_total = hw.gpus.first().map(|g| g.vram_gb).unwrap_or(0.0);
    let os_ram = tel.as_ref().map(|t| t.os_ram_used_gb).unwrap_or((hw.ram_total_gb - hw.ram_available_gb).max(0.5));
    let llama_ram = tel.as_ref().map(|t| t.llama_ram_gb).unwrap_or(0.0);
    let pf_avail = tel.as_ref().map(|t| t.pagefile_available_gb).unwrap_or(0.0);

    let fit = mcp::estimate_fit(
        &spec,
        &FitRequest {
            ctx_size,
            kv_type: kv_type.clone(),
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
        },
        vram_total,
        hw.ram_total_gb,
        hw.gpu_bandwidth_gbps,
    );
    let server_args = mcp::build_server_args_for_model(
        &spec,
        ctx_size,
        &kv_type,
        flash_attn,
        n_gpu_layers,
        n_cpu_moe,
        hw.physical_cores,
        port,
        mmap_enabled,
    );
    let exe = hw.tools.llama_server.unwrap_or_else(|| "llama-server.exe".to_string());
    let command = mcp::format_cli_string(&exe, &server_args);

    if has_flag(args, "--json") {
        let out = json!({ "model": spec, "fit": fit, "command": command, "args": server_args });
        println!("{}", serde_json::to_string_pretty(&out).unwrap_or_default());
    } else {
        println!("{} [{}] -> {}", fit.model_name, fit.quant, fit.verdict_title);
        println!("VRAM : {:.2} / {:.2} GB (weights {:.2}, KV {:.2}, compute {:.2})", fit.vram_used_gb, fit.vram_total_gb, fit.weights_gpu_gb, fit.kv_cache_gb, fit.compute_buf_gb);
        println!("RAM  : {:.2} / {:.2} GB (OS {:.2}, spill {:.2}, excl. server {:.2}, pagefile free {:.1})", fit.ram_used_gb, fit.ram_total_gb, fit.os_ram_gb, fit.weights_cpu_gb, fit.llama_ram_gb, fit.pagefile_available_gb);
        if let Some(tps) = fit.estimated_tps {
            println!("Est. : ~{tps:.1} tok/s");
        }
        println!("Note : {}", fit.verdict_detail);
        println!("\nCommand:\n{command}");
    }
    0
}

fn cmd_ask(args: &[String]) -> i32 {
    const VALUE_FLAGS: &[&str] = &["--port", "--system", "--max-tokens", "--temp"];
    let prompt = positional_args(args, VALUE_FLAGS).join(" ").trim().to_string();
    if prompt.is_empty() {
        eprintln!("Usage: vise-cli ask <prompt> [--port 8080] [--system \"...\"]");
        return 2;
    }
    let port: u16 = flag_value(args, "--port").and_then(|s| s.parse().ok()).unwrap_or(8080);
    let system = flag_value(args, "--system");
    let max_tokens: u32 = flag_value(args, "--max-tokens").and_then(|s| s.parse().ok()).unwrap_or(1024);
    let temp: f64 = flag_value(args, "--temp").and_then(|s| s.parse().ok()).unwrap_or(0.3);
    let rt = match tokio::runtime::Runtime::new() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Runtime error: {e}");
            return 1;
        }
    };
    match rt.block_on(mcp::query_local_chat(port, &prompt, system.as_deref(), max_tokens, temp)) {
        Ok(body) => {
            let content = body
                .pointer("/choices/0/message/content")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            println!("{content}");
            if let Some(tps) = body.pointer("/timings/predicted_per_second").and_then(|v| v.as_f64()) {
                eprintln!("\n[{tps:.1} tok/s]");
            }
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args.first().map(|s| s.as_str()) {
        Some("mcp") => match mcp::serve_mcp_stdio() {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("MCP server error: {e}");
                1
            }
        },
        Some("status") => cmd_status(&args[1..]),
        Some("models") => cmd_models(&args[1..]),
        Some("squeeze") => cmd_squeeze(&args[1..]),
        Some("ask") => cmd_ask(&args[1..]),
        Some("-h") | Some("--help") | Some("help") | None => {
            print_help();
            0
        }
        Some(other) => {
            eprintln!("Unknown command: {other}\n");
            print_help();
            2
        }
    };
    std::process::exit(code);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn cli_parses_flags_before_positional_and_equals_syntax() {
        let a = s(&["--ctx", "16384", "--kv=q4_0", "--no-mmap", "D:\\models\\test.gguf"]);
        assert_eq!(flag_value(&a, "--ctx").as_deref(), Some("16384"));
        assert_eq!(flag_value(&a, "--kv").as_deref(), Some("q4_0"));
        assert!(has_flag(&a, "--no-mmap"));
        assert_eq!(
            positional_args(&a, &["--ctx", "--kv", "--ngl", "--ncmoe", "--port"]),
            vec!["D:\\models\\test.gguf"]
        );

        let ask = s(&["--port=9090", "Explain", "this"]);
        assert_eq!(flag_value(&ask, "--port").as_deref(), Some("9090"));
        assert_eq!(
            positional_args(&ask, &["--port", "--system", "--max-tokens", "--temp"]),
            vec!["Explain", "this"]
        );
    }
}
