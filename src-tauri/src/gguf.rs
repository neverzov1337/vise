use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpec {
    pub id: String,
    pub name: String,
    pub quant: String,
    pub file_path: Option<String>,
    pub size_gb: f64,
    pub is_reference: bool,
    pub source_label: String,
    pub arch: String,
    pub is_moe: bool,
    pub block_count: u32,
    pub kv_layer_ratio: f64,
    pub kv_heads: u32,
    pub head_dim: u32,
    pub expert_count: u32,
    pub expert_used_count: u32,
    pub context_length: u32,
    pub active_note: String,
    #[serde(default)]
    pub shard_count: u32,
    #[serde(default)]
    pub total_size_gb: f64,
    #[serde(default)]
    pub lazy_shard_gb: f64,
    #[serde(default = "default_gguf_format")]
    pub format: String,
    #[serde(default)]
    pub is_drafter: bool,
}

fn default_gguf_format() -> String {
    "gguf".to_string()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LlmfitRecommendation {
    pub name: String,
    #[serde(default)]
    pub best_quant: Option<String>,
    #[serde(default)]
    pub quantization: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub use_case: Option<String>,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub context_length: Option<u32>,
    #[serde(default)]
    pub usable_context: Option<u32>,
    #[serde(default)]
    pub disk_size_gb: Option<f64>,
    #[serde(default)]
    pub memory_required_gb: Option<f64>,
    #[serde(default)]
    pub memory_available_gb: Option<f64>,
    #[serde(default)]
    pub estimated_tps: Option<f64>,
    #[serde(default)]
    pub fit_label: Option<String>,
    #[serde(default)]
    pub is_moe: bool,
    #[serde(default)]
    pub parameter_count: Option<String>,
    #[serde(default)]
    pub params_b: Option<f64>,
    #[serde(default)]
    pub run_mode: Option<String>,
    #[serde(default)]
    pub score: Option<f64>,
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(default)]
    pub license: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LlmfitResponse {
    #[serde(default)]
    pub models: Vec<LlmfitRecommendation>,
    #[serde(default)]
    pub system: Option<serde_json::Value>,
}

pub fn run_llmfit_recommend(llmfit_exe: &Path, limit: u32, max_context: Option<u32>) -> Result<LlmfitResponse, String> {
    let mut cmd = Command::new(llmfit_exe);
    cmd.args(["recommend", "--json", "--limit", &limit.to_string()]);
    if let Some(ctx) = max_context {
        cmd.args(["--max-context", &ctx.to_string()]);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().map_err(|e| format!("Failed to run llmfit.exe: {e}"))?;
    if !out.status.success() {
        return Err(format!("llmfit error: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    serde_json::from_str::<LlmfitResponse>(&text)
        .map_err(|e| format!("Failed to parse llmfit JSON: {e}"))
}

pub fn discover_local_models() -> Vec<ModelSpec> {
    discover_local_models_in(&[])
}

pub fn discover_local_models_in(extra_dirs: &[String]) -> Vec<ModelSpec> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for dir in extra_dirs {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            roots.push(PathBuf::from(trimmed));
        }
    }
    if let Some(env_dirs) = std::env::var_os("VISE_MODELS_DIR") {
        for p in std::env::split_paths(&env_dirs) {
            roots.push(p);
        }
    }
    if let Some(profile) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let p = PathBuf::from(profile);
        roots.push(p.join("models"));
        roots.push(p.join("Desktop").join("models"));
        roots.push(p.join("Downloads"));
        roots.push(p.join(".lmstudio").join("models"));
        roots.push(p.join(".magnitude").join("models"));
        roots.push(p.join(".cache").join("huggingface").join("hub"));
    }
    #[cfg(windows)]
    {
        for drive in ['C', 'D', 'E', 'F'] {
            let candidate = PathBuf::from(format!("{drive}:\\models"));
            if candidate.is_dir() {
                roots.push(candidate);
            }
        }
    }

    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for root in roots {
        if !root.is_dir() {
            continue;
        }
        collect_models(&root, 0, 4, &mut seen, &mut found);
    }
    found.sort_by(|a, b| {
        a.is_drafter
            .cmp(&b.is_drafter)
            .then_with(|| b.size_gb.partial_cmp(&a.size_gb).unwrap_or(std::cmp::Ordering::Equal))
    });
    found
}

fn is_drafter_filename(fname_lower: &str) -> bool {
    fname_lower.starts_with("dflash-")
        || fname_lower.starts_with("mtp-")
        || fname_lower.contains("/dflash-")
        || fname_lower.contains("/mtp-")
}

fn collect_models(dir: &Path, depth: usize, max_depth: usize, seen: &mut HashSet<PathBuf>, out: &mut Vec<ModelSpec>) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return; };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if matches!(name, "node_modules" | "target" | ".git") {
                continue;
            }
            collect_models(&path, depth + 1, max_depth, seen, out);
        } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("gguf")) {
            let fname = path.file_name().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
            // Skip secondary split GGUF shards (e.g. -00002-of-00002.gguf) so only shard 1 appears.
            if fname.contains("-of-") && !fname.contains("-00001-of-") {
                continue;
            }
            let canon = path.canonicalize().unwrap_or_else(|_| path.clone());
            if seen.insert(canon)
                && let Ok(spec) = parse_gguf_header(&path)
            {
                out.push(spec);
            }
        } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("basalt")) {
            let canon = path.canonicalize().unwrap_or_else(|_| path.clone());
            if seen.insert(canon)
                && let Ok(spec) = parse_basalt_file(&path)
            {
                out.push(spec);
            }
        }
    }
}

pub fn parse_basalt_file(path: &Path) -> Result<ModelSpec, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("Cannot open .basalt file: {e}"))?;
    let size_gb = meta.len() as f64 / (1024.0 * 1024.0 * 1024.0);
    let name = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "basalt-model".to_string());
    let quant = {
        let inferred = infer_quant_from_filename(&name);
        if inferred == "GGUF" {
            if name.to_uppercase().contains("NVFP4") {
                "NVFP4".to_string()
            } else if name.to_uppercase().contains("MXFP8") {
                "MXFP8".to_string()
            } else {
                "BASALT".to_string()
            }
        } else {
            inferred
        }
    };
    let full_path = path.to_string_lossy().to_string();
    Ok(ModelSpec {
        id: format!("basalt:{full_path}"),
        name,
        quant,
        file_path: Some(full_path),
        size_gb,
        is_reference: false,
        source_label: "Local Basalt".to_string(),
        arch: "basalt".to_string(),
        is_moe: false,
        block_count: 32,
        kv_layer_ratio: 1.0,
        kv_heads: 8,
        head_dim: 128,
        expert_count: 0,
        expert_used_count: 0,
        context_length: 32768,
        active_note: "Self-contained .basalt package (Basalt engine)".to_string(),
        shard_count: 1,
        total_size_gb: size_gb,
        lazy_shard_gb: 0.0,
        format: "basalt".to_string(),
        is_drafter: false,
    })
}

pub fn infer_quant_from_filename(name: &str) -> String {
    let upper = name.to_uppercase();
    for q in [
        "UD-Q8_K_XL", "UD-Q6_K_XL", "UD-Q5_K_XL", "UD-Q4_K_XL", "UD-Q3_K_XL", "UD-Q2_K_XL",
        "UD-IQ4_XS", "UD-IQ3_XXS", "UD-IQ3_S", "UD-IQ2_XXS", "UD-IQ2_XS", "UD-IQ2_M",
        "Q8_K_XL", "Q8_0", "Q6_K", "Q5_K_M", "Q5_K_S", "Q5_1", "Q5_0",
        "Q4_K_M", "Q4_K_S", "Q4_0",
        "IQ4_XS", "IQ4_NL", "Q3_K_L", "Q3_K_M", "Q3_K_S", "IQ3_M", "IQ3_XS", "IQ3_S", "IQ3_XXS",
        "Q2_K_S", "Q2_K", "IQ2_M", "IQ2_XS", "IQ2_S", "IQ2_XXS", "IQ1_M", "IQ1_S",
        "MXFP4", "F16", "BF16",
    ] {
        if upper.contains(q) {
            return q.to_string();
        }
    }
    "GGUF".to_string()
}

/// Safe GGUF v2/v3 header reader extracting architecture, layer count, KV dims, and MoE expert counts.
pub fn parse_gguf_header(path: &Path) -> Result<ModelSpec, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("Cannot open file: {e}"))?;
    let size_gb = meta.len() as f64 / (1024.0 * 1024.0 * 1024.0);
    let fallback_name = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "custom-model".to_string());
    let quant = infer_quant_from_filename(&fallback_name);

    let mut file = File::open(path).map_err(|e| format!("Read error: {e}"))?;
    let mut magic = [0u8; 4];
    file.read_exact(&mut magic).map_err(|_| "File too small for GGUF header.".to_string())?;
    if &magic != b"GGUF" {
        return Err("Invalid GGUF magic bytes.".to_string());
    }

    let version = read_u32(&mut file)?;
    if !(2..=3).contains(&version) {
        return Err(format!("Unsupported GGUF version: v{version}"));
    }

    let _tensor_count = read_u64(&mut file)?;
    let kv_count = read_u64(&mut file)?.min(2048);

    let mut model_name: Option<String> = None;
    let mut arch = "unknown".to_string();
    let mut block_count: Option<u32> = None;
    let mut expert_count: Option<u32> = None;
    let mut expert_used_count: Option<u32> = None;
    let mut context_length: Option<u32> = None;
    let mut kv_heads: Option<u32> = None;
    let mut key_length: Option<u32> = None;
    let mut split_count: Option<u32> = None;

    for _ in 0..kv_count {
        let Ok(key) = read_string(&mut file, 512) else { break; };
        let Ok(vtype) = read_u32(&mut file) else { break; };
        match vtype {
            8 => {
                if let Ok(val) = read_string(&mut file, 65_536) {
                    if key == "general.name" && !val.trim().is_empty() {
                        model_name = Some(val);
                    } else if key == "general.architecture" && !val.trim().is_empty() {
                        arch = val;
                    }
                } else {
                    break;
                }
            }
            2 => {
                let Ok(v) = read_u16(&mut file) else { break; };
                if key == "split.count" { split_count = Some(v as u32); }
            }
            4 | 5 => {
                let Ok(v) = read_u32(&mut file) else { break; };
                if key.ends_with(".block_count") { block_count = Some(v); }
                else if key.ends_with(".expert_count") { expert_count = Some(v); }
                else if key.ends_with(".expert_used_count") { expert_used_count = Some(v); }
                else if key.ends_with(".context_length") { context_length = Some(v); }
                else if key.ends_with(".attention.head_count_kv") { kv_heads = Some(v); }
                else if key.ends_with(".attention.key_length") { key_length = Some(v); }
                else if key == "split.count" { split_count = Some(v); }
            }
            9 => { if skip_array(&mut file).is_err() { break; } }
            other => { if skip_scalar(&mut file, other).is_err() { break; } }
        }
    }

    let ec = expert_count.unwrap_or(0);
    let euc = expert_used_count.unwrap_or(0);
    let is_moe = ec > 1 || arch.to_lowercase().contains("moe");
    let kv_layer_ratio = if arch.to_lowercase().contains("qwen35") || arch.to_lowercase().contains("qwen4") { 0.25 } else { 1.0 };
    let full_path = path.to_string_lossy().to_string();
    let (shard_count, total_size_gb, lazy_shard_gb) = detect_split_sizes(path, size_gb, split_count.unwrap_or(1), &arch);

    Ok(ModelSpec {
        id: format!("local:{full_path}"),
        name: model_name.unwrap_or(fallback_name),
        quant,
        file_path: Some(full_path),
        size_gb,
        is_reference: false,
        source_label: "Local disk".to_string(),
        arch: arch.clone(),
        is_moe,
        block_count: block_count.unwrap_or(32).max(1),
        kv_layer_ratio,
        kv_heads: kv_heads.unwrap_or(8).max(1),
        head_dim: key_length.unwrap_or(128).max(16),
        expert_count: ec,
        expert_used_count: euc,
        context_length: context_length.unwrap_or(32768),
        active_note: if is_moe && lazy_shard_gb > 0.1 {
            format!("MoE ({euc}/{ec} active), {shard_count} shards ({lazy_shard_gb:.1} GB lazy SSD table)")
        } else if is_moe {
            format!("MoE ({euc}/{ec} active experts), parsed from GGUF header")
        } else {
            format!("Dense, arch {arch}, parsed from GGUF header")
        },
        shard_count,
        total_size_gb,
        lazy_shard_gb,
        format: "gguf".to_string(),
        is_drafter: is_drafter_filename(
            &path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase(),
        ),
    })
}

fn detect_split_sizes(path: &Path, shard1_gb: f64, meta_splits: u32, arch: &str) -> (u32, f64, f64) {
    let fname = match path.file_name().and_then(|s| s.to_str()) {
        Some(f) => f,
        None => return (meta_splits.max(1), shard1_gb, 0.0),
    };
    let lower = fname.to_lowercase();
    if !lower.contains("-00001-of-") {
        return (1, shard1_gb, 0.0);
    }
    let Some(parent) = path.parent() else {
        return (meta_splits.max(1), shard1_gb, 0.0);
    };
    let Some(idx) = lower.find("-00001-of-") else {
        return (meta_splits.max(1), shard1_gb, 0.0);
    };
    let prefix = &fname[..idx];
    let suffix = &fname[idx + "-00001-of-".len()..];
    let total_str: String = suffix.chars().take_while(|c| c.is_ascii_digit()).collect();
    let count = total_str.parse::<u32>().unwrap_or(meta_splits.max(1)).max(1);
    let mut total_bytes = (shard1_gb * 1024.0 * 1024.0 * 1024.0) as u64;
    let mut extra_bytes: u64 = 0;
    for i in 2..=count.min(16) {
        let shard_name = format!("{prefix}-{i:05}-of-{suffix}");
        let sp = parent.join(shard_name);
        if let Ok(m) = std::fs::metadata(&sp) {
            total_bytes = total_bytes.saturating_add(m.len());
            extra_bytes = extra_bytes.saturating_add(m.len());
        }
    }
    let extra_gb = extra_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    let total_gb = total_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    let is_lazy = arch.to_lowercase().contains("qwen4");
    (count, total_gb, if is_lazy { extra_gb } else { 0.0 })
}

fn read_u16(r: &mut File) -> Result<u16, String> {
    let mut b = [0u8; 2];
    r.read_exact(&mut b).map_err(|e| format!("EOF u16: {e}"))?;
    Ok(u16::from_le_bytes(b))
}

fn read_u32(r: &mut File) -> Result<u32, String> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b).map_err(|e| format!("EOF u32: {e}"))?;
    Ok(u32::from_le_bytes(b))
}

fn read_u64(r: &mut File) -> Result<u64, String> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b).map_err(|e| format!("EOF u64: {e}"))?;
    Ok(u64::from_le_bytes(b))
}

fn read_string(r: &mut File, max_len: usize) -> Result<String, String> {
    let len = read_u64(r)? as usize;
    if len > max_len { return Err("GGUF string exceeds limit.".to_string()); }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).map_err(|e| format!("EOF str: {e}"))?;
    Ok(String::from_utf8_lossy(&buf).to_string())
}

fn skip_bytes(r: &mut File, n: u64) -> io::Result<()> {
    let mut limited = r.take(n);
    io::copy(&mut limited, &mut io::sink())?;
    Ok(())
}

fn skip_scalar(r: &mut File, vtype: u32) -> Result<(), String> {
    let bytes = match vtype {
        0 | 1 | 7 => 1,
        2 | 3 => 2,
        4 | 5 | 6 => 4,
        10 | 11 | 12 => 8,
        _ => return Err("Unknown GGUF scalar type.".to_string()),
    };
    skip_bytes(r, bytes).map_err(|e| format!("skip scalar: {e}"))
}

fn skip_array(r: &mut File) -> Result<(), String> {
    let elem_type = read_u32(r)?;
    let count = read_u64(r)?;
    if count > 2_000_000 { return Err("GGUF array too large.".to_string()); }
    if elem_type == 8 {
        for _ in 0..count {
            let len = read_u64(r)?;
            if len > 1_000_000 { return Err("GGUF array string too long.".to_string()); }
            skip_bytes(r, len).map_err(|e| format!("skip arr str: {e}"))?;
        }
        Ok(())
    } else {
        let elem_size: u64 = match elem_type {
            0 | 1 | 7 => 1,
            2 | 3 => 2,
            4 | 5 | 6 => 4,
            10 | 11 | 12 => 8,
            _ => return Err("Unknown GGUF array type.".to_string()),
        };
        skip_bytes(r, elem_size.saturating_mul(count)).map_err(|e| format!("skip arr: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn infers_quant_from_filename() {
        assert_eq!(infer_quant_from_filename("mlabonne_Qwen3-8B-abliterated-Q4_K_M"), "Q4_K_M");
        assert_eq!(infer_quant_from_filename("Qwen3-Coder-30B-UD-Q4_K_XL"), "UD-Q4_K_XL");
        assert_eq!(infer_quant_from_filename("Devstral-Small-2-24B-IQ4_XS"), "IQ4_XS");
        assert_eq!(infer_quant_from_filename("Qwen4-35B-A3B-UD-IQ2_M-00001-of-00002"), "UD-IQ2_M");
        assert_eq!(infer_quant_from_filename("Model-IQ2_M"), "IQ2_M");
    }

    #[test]
    fn detects_split_gguf_shards() {
        let base = std::env::temp_dir().join("vise_split_gguf_test");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let s1 = base.join("Qwen4-35B-UD-IQ2_M-00001-of-00002.gguf");
        let s2 = base.join("Qwen4-35B-UD-IQ2_M-00002-of-00002.gguf");
        std::fs::write(&s1, vec![0u8; 1024]).unwrap();
        std::fs::write(&s2, vec![0u8; 2048]).unwrap();
        let (cnt, tot, lazy) = detect_split_sizes(&s1, 1024.0 / (1024.0 * 1024.0 * 1024.0), 2, "qwen4exp");
        let _ = std::fs::remove_dir_all(&base);
        assert_eq!(cnt, 2);
        assert!(tot > lazy && lazy > 0.0);
    }

    #[test]
    fn rejects_invalid_magic_header() {
        let tmp = std::env::temp_dir().join("vise_bad_test.gguf");
        std::fs::write(&tmp, b"NOPE12345678").unwrap();
        let res = parse_gguf_header(&tmp);
        let _ = std::fs::remove_file(&tmp);
        assert!(res.is_err());
    }

    #[test]
    fn parses_basalt_and_detects_drafter_filenames() {
        let tmp = std::env::temp_dir().join("Qwen4-35B-A3B-NVFP4.basalt");
        std::fs::write(&tmp, vec![0u8; 4096]).unwrap();
        let spec = parse_basalt_file(&tmp).unwrap();
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(spec.format, "basalt");
        assert_eq!(spec.quant, "NVFP4");
        assert!(!spec.is_drafter);
        assert!(is_drafter_filename("dflash-qwen4-35b-a3b-q4_k_m.gguf"));
        assert!(is_drafter_filename("mtp-qwen4-35b-a3b-q8_0.gguf"));
        assert!(!is_drafter_filename("qwen4-35b-a3b-ud-iq2_m-00001-of-00002.gguf"));
    }
}
