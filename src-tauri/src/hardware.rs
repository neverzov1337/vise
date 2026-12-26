use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use sysinfo::{Disks, System};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vram_bytes: u64,
    pub vram_gb: f64,
    pub vendor: String,
    pub recommended_backend: String,
    pub vram_source: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskEntry {
    pub mount: String,
    pub available_gb: f64,
    pub total_gb: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedTools {
    pub llama_server: Option<String>,
    pub llama_bench: Option<String>,
    pub llama_fit_params: Option<String>,
    pub llama_quantize: Option<String>,
    pub llmfit: Option<String>,
    pub vise_cli: Option<String>,
    #[serde(default)]
    pub basalt: Option<String>,
    #[serde(default)]
    pub magnitude: Option<String>,
    #[serde(default)]
    pub ollama: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub cpu_name: String,
    pub physical_cores: usize,
    pub logical_threads: usize,
    pub ram_total_gb: f64,
    pub ram_available_gb: f64,
    pub gpus: Vec<GpuInfo>,
    pub disks: Vec<DiskEntry>,
    pub tools: DetectedTools,
    pub gpu_bandwidth_gbps: Option<f64>,
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySample {
    pub cpu_pct: f32,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub ram_available_gb: f64,
    pub os_ram_used_gb: f64,
    pub llama_ram_gb: f64,
    pub llama_pid: Option<u32>,
    pub pagefile_total_gb: f64,
    pub pagefile_available_gb: f64,
    pub vram_used_gb: Option<f64>,
    pub timestamp_ms: u64,
}

pub fn vise_bin_dir() -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        PathBuf::from(local).join("Vise").join("bin")
    } else if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        dir.join("bin")
    } else {
        PathBuf::from("bin")
    }
}

/// GPU memory bandwidth lookup aligned with llmfit-core (MIT).
pub fn gpu_memory_bandwidth_gbps(name: &str) -> Option<f64> {
    let n = name.to_lowercase();
    if n.contains("laptop") || n.contains("mobile") || n.contains("max-q") {
        return None;
    }
    if n.contains("5090") { return Some(1792.0); }
    if n.contains("5080") { return Some(960.0); }
    if n.contains("5070 ti") { return Some(896.0); }
    if n.contains("5070") { return Some(672.0); }
    if n.contains("5060 ti") { return Some(448.0); }
    if n.contains("5060") { return Some(256.0); }
    if n.contains("4090") { return Some(1008.0); }
    if n.contains("4080 super") { return Some(736.0); }
    if n.contains("4080") { return Some(717.0); }
    if n.contains("4070 ti super") { return Some(672.0); }
    if n.contains("4070 ti") || n.contains("4070 super") || n.contains("4070") { return Some(504.0); }
    if n.contains("4060 ti") { return Some(288.0); }
    if n.contains("4060") { return Some(272.0); }
    if n.contains("3090 ti") { return Some(1008.0); }
    if n.contains("3090") { return Some(936.0); }
    if n.contains("3080 ti") { return Some(912.0); }
    if n.contains("3080") { return Some(760.0); }
    if n.contains("3070 ti") { return Some(608.0); }
    if n.contains("3070") || n.contains("3060 ti") { return Some(448.0); }
    if n.contains("3060") { return Some(360.0); }
    if n.contains("7900 xtx") { return Some(960.0); }
    if n.contains("7900 xt") { return Some(800.0); }
    if n.contains("7900 gre") { return Some(576.0); }
    if n.contains("7800 xt") { return Some(624.0); }
    if n.contains("6950 xt") { return Some(576.0); }
    if n.contains("6900 xt") || n.contains("6800 xt") || n.contains("6800") { return Some(512.0); }
    if n.contains("6750 xt") { return Some(432.0); }
    if n.contains("6700 xt") { return Some(384.0); }
    None
}

pub fn scan_hardware() -> HardwareInfo {
    let mut warnings = Vec::new();

    let (cpu_name, physical_cores, logical_threads, ram_total_gb, ram_available_gb) =
        match System::new_all() {
            Ok(mut sys) => {
                sys.refresh_memory();
                let cpu_name = sys
                    .cpus()
                    .first()
                    .map(|c| c.brand().trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "Unknown CPU".to_string());
                let logical_threads = sys.cpus().len().max(1);
                let physical_cores = System::physical_core_count()
                    .unwrap_or((logical_threads / 2).max(1))
                    .max(1);
                let total = sys.total_memory() as f64 / (1024.0 * 1024.0 * 1024.0);
                let avail = sys.available_memory() as f64 / (1024.0 * 1024.0 * 1024.0);
                (cpu_name, physical_cores, logical_threads, total, avail)
            }
            Err(e) => {
                warnings.push(format!("sysinfo CPU/RAM error: {e}"));
                ("Unknown CPU".to_string(), 4, 8, 0.0, 0.0)
            }
        };

    let disks = match Disks::new_with_refreshed_list() {
        Ok(list) => list
            .iter()
            .map(|d| DiskEntry {
                mount: d.mount_point().to_string_lossy().to_string(),
                available_gb: d.available_space() as f64 / (1024.0 * 1024.0 * 1024.0),
                total_gb: d.total_space() as f64 / (1024.0 * 1024.0 * 1024.0),
            })
            .collect(),
        Err(e) => {
            warnings.push(format!("sysinfo disks error: {e}"));
            Vec::new()
        }
    };

    let gpus = detect_gpus_windows(&mut warnings);
    let gpu_bandwidth_gbps = gpus
        .iter()
        .max_by_key(|g| g.vram_bytes)
        .and_then(|g| gpu_memory_bandwidth_gbps(&g.name));
    let tools = detect_tools();

    HardwareInfo {
        cpu_name,
        physical_cores,
        logical_threads,
        ram_total_gb,
        ram_available_gb,
        gpus,
        disks,
        tools,
        gpu_bandwidth_gbps,
        warning: if warnings.is_empty() { None } else { Some(warnings.join(" | ")) },
    }
}

pub fn sample_telemetry(sys: &mut System, gpu_probe: &mut Option<GpuVramProbe>) -> TelemetrySample {
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let _ = sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing().with_memory(),
    );
    let cpu_pct = sys.global_cpu_usage().clamp(0.0, 100.0);
    let total = sys.total_memory() as f64 / (1024.0 * 1024.0 * 1024.0);
    let avail = sys.available_memory() as f64 / (1024.0 * 1024.0 * 1024.0);
    let used = (total - avail).max(0.0);

    let mut llama_bytes: u64 = 0;
    let mut llama_pid: Option<u32> = None;
    let mut best_llama_bytes: u64 = 0;
    for (pid, proc_info) in sys.processes() {
        let name = proc_info.name().to_string_lossy().to_lowercase();
        if matches!(
            name.as_str(),
            "llama-server.exe"
                | "llama-server"
                | "basalt.exe"
                | "basalt"
                | "magnitude.exe"
                | "magnitude"
                | "ollama_llama_server.exe"
                | "ollama_llama_server"
        ) {
            let mem = proc_info.memory();
            llama_bytes = llama_bytes.saturating_add(mem);
            if mem >= best_llama_bytes {
                best_llama_bytes = mem;
                llama_pid = Some(pid.as_u32());
            }
        }
    }
    let llama_ram_gb = llama_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    // Subtract active llama-server working set so Squeezer never double-counts the loaded model.
    let os_ram_used_gb = (used - llama_ram_gb).max(0.5);
    let (pagefile_total_gb, pagefile_available_gb) = query_pagefile_gb(sys);

    let vram_used_gb = gpu_probe
        .get_or_insert_with(GpuVramProbe::new)
        .sample_dedicated_gb();
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    TelemetrySample {
        cpu_pct,
        ram_used_gb: used,
        ram_total_gb: total,
        ram_available_gb: avail,
        os_ram_used_gb,
        llama_ram_gb,
        llama_pid,
        pagefile_total_gb,
        pagefile_available_gb,
        vram_used_gb,
        timestamp_ms: now_ms,
    }
}

#[cfg(windows)]
#[repr(C)]
struct MemoryStatusEx {
    dw_length: u32,
    dw_memory_load: u32,
    ull_total_phys: u64,
    ull_avail_phys: u64,
    ull_total_page_file: u64,
    ull_avail_page_file: u64,
    ull_total_virtual: u64,
    ull_avail_virtual: u64,
    ull_avail_extended_virtual: u64,
}

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
}

#[cfg(windows)]
#[link(name = "shell32")]
unsafe extern "system" {
    fn SetCurrentProcessExplicitAppUserModelID(app_id: *const u16) -> i32;
}

#[cfg(windows)]
pub fn set_app_user_model_id(id: &str) {
    let mut wide: Vec<u16> = id.encode_utf16().collect();
    wide.push(0);
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(wide.as_ptr());
    }
}

#[cfg(not(windows))]
pub fn set_app_user_model_id(_id: &str) {}

fn query_pagefile_gb(sys: &System) -> (f64, f64) {
    #[cfg(windows)]
    {
        let mut ms = MemoryStatusEx {
            dw_length: std::mem::size_of::<MemoryStatusEx>() as u32,
            dw_memory_load: 0,
            ull_total_phys: 0,
            ull_avail_phys: 0,
            ull_total_page_file: 0,
            ull_avail_page_file: 0,
            ull_total_virtual: 0,
            ull_avail_virtual: 0,
            ull_avail_extended_virtual: 0,
        };
        let ok = unsafe { GlobalMemoryStatusEx(&mut ms) };
        if ok != 0 {
            let pf_total = ms.ull_total_page_file.saturating_sub(ms.ull_total_phys) as f64
                / (1024.0 * 1024.0 * 1024.0);
            let commit_free = ms.ull_avail_page_file as f64 / (1024.0 * 1024.0 * 1024.0);
            let phys_free = ms.ull_avail_phys as f64 / (1024.0 * 1024.0 * 1024.0);
            let pf_avail = (commit_free - phys_free).max(0.0);
            return (pf_total, pf_avail);
        }
    }
    let total = sys.total_swap() as f64 / (1024.0 * 1024.0 * 1024.0);
    let avail = sys.free_swap() as f64 / (1024.0 * 1024.0 * 1024.0);
    (total, avail)
}

pub fn quick_telemetry_snapshot() -> Option<TelemetrySample> {
    let mut sys = System::new_all().ok()?;
    let mut probe = Some(GpuVramProbe::new());
    Some(sample_telemetry(&mut sys, &mut probe))
}

#[cfg(windows)]
pub struct GpuVramProbe {
    query: isize,
    counter: isize,
}

#[cfg(windows)]
unsafe impl Send for GpuVramProbe {}

#[cfg(windows)]
#[repr(C)]
struct PdhFmtCounterValue {
    c_status: u32,
    _pad: u32,
    large_value: i64,
}

#[cfg(windows)]
#[repr(C)]
struct PdhFmtCounterValueItemW {
    sz_name: *const u16,
    fmt_value: PdhFmtCounterValue,
}

#[cfg(windows)]
#[link(name = "pdh")]
unsafe extern "system" {
    fn PdhOpenQueryW(sz_data_source: *const u16, dw_user_data: usize, ph_query: *mut isize) -> i32;
    fn PdhAddEnglishCounterW(
        h_query: isize,
        sz_full_counter_path: *const u16,
        dw_user_data: usize,
        ph_counter: *mut isize,
    ) -> i32;
    fn PdhCollectQueryData(h_query: isize) -> i32;
    fn PdhGetFormattedCounterArrayW(
        h_counter: isize,
        dw_format: u32,
        lpdw_buffer_size: *mut u32,
        lpdw_item_count: *mut u32,
        item_buffer: *mut PdhFmtCounterValueItemW,
    ) -> i32;
    fn PdhCloseQuery(h_query: isize) -> i32;
}

#[cfg(windows)]
impl GpuVramProbe {
    pub fn new() -> Self {
        const PATH: &str = "\\GPU Adapter Memory(*)\\Dedicated Usage\0";
        let wide: Vec<u16> = PATH.encode_utf16().collect();
        let mut query: isize = 0;
        let mut counter: isize = 0;
        unsafe {
            if PdhOpenQueryW(std::ptr::null(), 0, &mut query) != 0 || query == 0 {
                return Self { query: 0, counter: 0 };
            }
            if PdhAddEnglishCounterW(query, wide.as_ptr(), 0, &mut counter) != 0 || counter == 0 {
                let _ = PdhCloseQuery(query);
                return Self { query: 0, counter: 0 };
            }
        }
        Self { query, counter }
    }

    pub fn sample_dedicated_gb(&self) -> Option<f64> {
        if self.query == 0 || self.counter == 0 {
            return None;
        }
        const PDH_FMT_LARGE: u32 = 0x0000_0400;
        const PDH_MORE_DATA: i32 = 0x8000_07D2u32 as i32;
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let mut buf_size: u32 = 0;
            let mut item_count: u32 = 0;
            let rc = PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_LARGE,
                &mut buf_size,
                &mut item_count,
                std::ptr::null_mut(),
            );
            if rc != PDH_MORE_DATA || buf_size == 0 {
                return None;
            }
            let words = (buf_size as usize).div_ceil(8) + 2;
            let mut buf: Vec<u64> = vec![0u64; words];
            let ptr = buf.as_mut_ptr() as *mut PdhFmtCounterValueItemW;
            if PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_LARGE,
                &mut buf_size,
                &mut item_count,
                ptr,
            ) != 0
            {
                return None;
            }
            let items = std::slice::from_raw_parts(ptr, item_count as usize);
            let mut total_bytes: u64 = 0;
            for item in items {
                let st = item.fmt_value.c_status;
                if (st == 0 || st == 1) && item.fmt_value.large_value > 0 {
                    total_bytes = total_bytes.saturating_add(item.fmt_value.large_value as u64);
                }
            }
            Some(total_bytes as f64 / (1024.0 * 1024.0 * 1024.0))
        }
    }
}

#[cfg(windows)]
impl Drop for GpuVramProbe {
    fn drop(&mut self) {
        if self.query != 0 {
            unsafe {
                let _ = PdhCloseQuery(self.query);
            }
        }
    }
}

#[cfg(not(windows))]
pub struct GpuVramProbe;
#[cfg(not(windows))]
impl GpuVramProbe {
    pub fn new() -> Self { Self }
    pub fn sample_dedicated_gb(&self) -> Option<f64> { None }
}

fn detect_gpus_windows(warnings: &mut Vec<String>) -> Vec<GpuInfo> {
    let script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$classPath = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
$rows = @()
Get-ChildItem -Path $classPath | Where-Object { $_.PSChildName -match '^\d{4}$' } | ForEach-Object {
    $p = Get-ItemProperty -Path $_.PSPath
    $desc = $p.DriverDesc
    if (-not $desc) { return }
    if ($desc -match 'Microsoft Basic|Parsec|Remote|Virtual') { return }
    $qw = $p.'HardwareInformation.qwMemorySize'
    $mem = 0
    $src = 'unavailable'
    if ($qw -is [byte[]] -and $qw.Length -ge 8) {
        $mem = [BitConverter]::ToUInt64($qw, 0)
        $src = 'registry_qw'
    } elseif ($qw -gt 0) {
        $mem = [uint64]$qw
        $src = 'registry_qw'
    } elseif ($p.'HardwareInformation.MemorySize' -is [byte[]] -and $p.'HardwareInformation.MemorySize'.Length -ge 4) {
        $mem = [uint64][BitConverter]::ToUInt32($p.'HardwareInformation.MemorySize', 0)
        $src = 'registry_u32'
    } elseif ($p.'HardwareInformation.MemorySize' -gt 0) {
        $mem = [uint64]$p.'HardwareInformation.MemorySize'
        $src = 'registry_u32'
    }
    $rows += "$desc|$mem|$src"
}
$rows -join "`n"
"#;

    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            let mut result = Vec::new();
            for line in text.lines() {
                let line = line.trim();
                if line.is_empty() { continue; }
                let mut parts = line.splitn(3, '|');
                let name = parts.next().unwrap_or("").trim().to_string();
                let mem: u64 = parts.next().unwrap_or("0").trim().parse().unwrap_or(0);
                let src = match parts.next().unwrap_or("").trim() {
                    "registry_qw" => "registry qwMemorySize",
                    "registry_u32" => "registry MemorySize (4 GB cap)",
                    _ => "unavailable",
                };
                if !name.is_empty() {
                    let lower = name.to_lowercase();
                    let (vendor, rec) = if lower.contains("nvidia") || lower.contains("geforce") || lower.contains("rtx") || lower.contains("gtx") {
                        ("NVIDIA", "CUDA")
                    } else if lower.contains("amd") || lower.contains("radeon") {
                        ("AMD", "Vulkan")
                    } else if lower.contains("intel") || lower.contains("arc") {
                        ("Intel", "Vulkan")
                    } else {
                        ("Unknown", "Vulkan")
                    };
                    result.push(GpuInfo {
                        name,
                        vram_bytes: mem,
                        vram_gb: mem as f64 / (1024.0 * 1024.0 * 1024.0),
                        vendor: vendor.to_string(),
                        recommended_backend: rec.to_string(),
                        vram_source: src.to_string(),
                    });
                }
            }
            if result.is_empty() {
                warnings.push("No discrete GPU found in Windows registry.".to_string());
            }
            result
        }
        Ok(out) => {
            warnings.push(format!("GPU probe failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
            Vec::new()
        }
        Err(e) => {
            warnings.push(format!("PowerShell unavailable for GPU probe: {e}"));
            Vec::new()
        }
    }
}

pub fn detect_tools() -> DetectedTools {
    let mut search_dirs: Vec<PathBuf> = Vec::new();
    if let Some(custom) = std::env::var_os("VISE_BIN_DIR") {
        let p = PathBuf::from(custom);
        if p.is_dir() {
            search_dirs.push(p);
        }
    }
    search_dirs.push(vise_bin_dir());
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        search_dirs.push(dir.to_path_buf());
        search_dirs.push(dir.join("bin"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        search_dirs.push(cwd.clone());
        search_dirs.push(cwd.join("bin"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let lp = PathBuf::from(local);
        search_dirs.push(lp.join("Programs").join("Ollama"));
        search_dirs.push(lp.join("Programs").join("Magnitude CLI"));
        search_dirs.push(lp.join("Programs").join("Magnitude"));
    }
    if let Some(profile) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let p = PathBuf::from(profile);
        search_dirs.push(p.join(".magnitude").join("cli").join("current"));
        search_dirs.push(p.join(".magnitude").join("cli"));
        search_dirs.push(p.join(".local").join("bin"));
        search_dirs.push(p.join("scoop").join("shims"));
        search_dirs.push(p.join("Downloads"));
        search_dirs.push(p.join("Desktop"));
    }

    DetectedTools {
        llama_server: find_binary_any(&["llama-server.exe", "llama-server"], &search_dirs),
        llama_bench: find_binary_any(&["llama-bench.exe", "llama-bench"], &search_dirs),
        llama_fit_params: find_binary_any(&["llama-fit-params.exe", "llama-fit-params"], &search_dirs),
        llama_quantize: find_binary_any(&["llama-quantize.exe", "llama-quantize"], &search_dirs),
        llmfit: find_binary_any(&["llmfit.exe", "llmfit"], &search_dirs),
        vise_cli: find_binary_any(&["vise-cli.exe", "vise-cli"], &search_dirs),
        basalt: find_binary_any(&["basalt.exe", "basalt"], &search_dirs),
        magnitude: find_binary_any(&["magnitude.exe", "magnitude"], &search_dirs),
        ollama: find_binary_any(&["ollama.exe", "ollama"], &search_dirs),
    }
}

fn find_binary_any(names: &[&str], extra_dirs: &[PathBuf]) -> Option<String> {
    for name in names {
        if let Some(found) = find_binary(name, extra_dirs) {
            return Some(found);
        }
    }
    None
}

fn find_binary(name: &str, extra_dirs: &[PathBuf]) -> Option<String> {
    for dir in extra_dirs {
        let candidate = dir.join(name);
        if is_file(&candidate) {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(name);
            if is_file(&candidate) {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn is_file(path: &Path) -> bool {
    path.is_file()
}
