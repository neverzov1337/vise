# Vise

Native desktop LLM workspace built on **Tauri 2 (Rust + React/TypeScript)** for local chat, VRAM/RAM memory squeezing, speculative decoding, CLI/MCP automation, and multi-engine inference.

The UI is 100% English in a monochrome obsidian/graphite aesthetic with a matching light theme.

![Vise Chat](docs/screenshots/chat.png)

## Quick Start

1. Download **`Vise-v0.5.1-windows-x64.zip`** (or standalone `vise.exe` + `vise-cli.exe`) from the [Releases](https://github.com/neverzov1337/vise/releases/latest) page.
2. Run `vise.exe`.
3. Open **Settings -> Inference Engine** to pick your backend (or click **Update llama.cpp** to install the latest `ggml-org/llama.cpp` Vulkan build into `%LOCALAPPDATA%\Vise\bin`).
4. Point Vise at any `.gguf` or `.basalt` folder (auto-scans `~/models`, `~/Downloads`, `~/.lmstudio/models`, `~/.magnitude/models`, `~/.cache/huggingface/hub`, `VISE_MODELS_DIR`, drive `:\models` roots, and custom folders).

## Screenshots

| Squeezer & Live Memory Caliper | Multi-Engine Settings |
|---|---|
| ![Vise Squeezer](docs/screenshots/squeezer.png) | ![Vise Engines](docs/screenshots/engines.png) |

## Supported Engines

Switch engines anytime under **Settings -> Inference Engine**:

| Engine | Mode | Default Endpoint | Notes |
|---|---|---|---|
| **llama.cpp** | Managed binary | `http://127.0.0.1:8080/v1` | Full Squeezer controls, GGUF header parser, `llama-fit-params`, `llama-bench`, `llama-quantize`, speculative drafters (`MTP`, `DFlash`, `DFlash2`, `N-gram`), one-click Vulkan updater |
| **Basalt** | Managed binary | `http://127.0.0.1:8080/v1` | Launches `basalt serve <model.basalt> --host 127.0.0.1 --port <port>`. Supports [`jesdga95/basalt`](https://github.com/jesdga95/basalt) (NVIDIA Blackwell CUDA, NVFP4/MXFP8) and community ROCm fork [`losingle/basalt`](https://github.com/losingle/basalt) |
| **Magnitude** | Managed binary | `http://127.0.0.1:10100/inference/v1` | Launches `magnitude serve` with `MAGNITUDE_PORT`. Auto-detects `%LOCALAPPDATA%\Programs\Magnitude CLI\magnitude.exe` |
| **Ollama** | Connect / External | `http://127.0.0.1:11434/v1` | Auto-fetches models via `/v1/models` |
| **LM Studio** | Connect / External | `http://127.0.0.1:1234/v1` | Auto-fetches loaded models via `/v1/models` |
| **vLLM** | Connect / External | `http://127.0.0.1:8000/v1` | OpenAI-compatible streaming with optional Bearer key |
| **SGLang** | Connect / External | `http://127.0.0.1:30000/v1` | OpenAI-compatible streaming with optional Bearer key |
| **Custom OpenAI** | Connect / External | Any URL | Local or remote OpenAI-compatible `/v1` API with optional Bearer key and live model fetch |

## Key Features
- **Minimal Squeezer**: 4 presets (`Turbo`, `Balanced`, `Long Context`, `Auto Fit`), 4 core controls (`Model`, `Context`, `GPU Layers` / `Experts in RAM`, `Cache Precision: Full / F8 / Q8 / Q4`), `Auto-Fit` (`llama-fit-params`), `Speed Test` (`llama-bench -o json` with `%` delta badges), and a collapsible `Advanced` drawer (`Backend`, `Threads`, `Batch`, `Ubatch`, `VRAM Margin`, `Flash Attention`, `Single Slot`, `Unified Cache`, `Jinja`, `Runtime Auto-Fit`, `Disable mmap`, `High Priority`, `Lazy Engram (Qwen4)`, **Speculative Decoding** with auto-discovered `dflash-*`/`mtp-*` drafters, CLI copy, `.bat` export, logs).
- **Chat Workspace**: Antigravity-inspired calm layout with folder-bound `Projects`, `@` file mentions (canonical path traversal protection, 200 KB cap), right-side `FileDrawer`, `Ctrl+K` Command Palette, slash commands (`/squeeze`, `/models`, `/settings`, `/new`, `/clear`), sticky auto-scroll with jump-to-bottom button, reasoning `<think>` folding (`delta.reasoning_content`), and multi-round OpenAI `tool_calls`.
- **Live Hardware Telemetry**: 1.5s `sysinfo` CPU/RAM polling plus zero-spawn Windows PDH (`pdh.dll`) dedicated VRAM counter. Subtracts active local engine RAM (`llama-server`, `basalt`, `magnitude`, `ollama_llama_server`) so Squeezer never double-counts loaded models, and displays `Tight (mmap)` paging headroom.
- **Model Library & Quantizer**: GGUF v2/v3 header parser (including split shards and auto-tagging standalone `dflash-*.gguf` / `mtp-*.gguf` files as drafters), `.basalt` package discovery, `llmfit` catalog integration, and `llama-quantize` runner with live `[current/total]` progress.
- **CLI & MCP Server (`vise-cli`)**: Standalone binary exposing `status`, `models`, `squeeze`, `ask`, and `mcp` (8 stdio MCP tools).

## CLI & MCP Server

```powershell
vise-cli.exe status
vise-cli.exe models
vise-cli.exe squeeze path\to\model.gguf --ctx 8192 --kv q8_0
vise-cli.exe ask "Write a quick sort in Rust"
```

### Connecting Vise as an MCP Server (stdio, `2024-11-05`)

Add to Cursor, Claude Desktop, VS Code, or Antigravity:

```json
{
  "mcpServers": {
    "vise": {
      "command": "C:\\path\\to\\vise-cli.exe",
      "args": ["mcp"]
    }
  }
}
```

Exposed MCP tools (8):
| Tool | Description |
|---|---|
| `vise_status` | Live GPU, VRAM, RAM (OS vs engine working set), pagefile, and server health |
| `vise_list_models` | Discovered local `.gguf` and `.basalt` models with parsed metadata |
| `vise_estimate_fit` | VRAM/RAM/mmap fit and roofline tok/s estimate for any local model |
| `vise_server_command` | Recommended `llama-server` command line and flags |
| `vise_chat` | Send a prompt to the running local OpenAI-compatible endpoint |
| `vise_list_project_files` | Safe file listing inside a project folder (skips `.git`, `node_modules`, `target`, `dist`) |
| `vise_read_project_file` | Safe file read with canonical root path-traversal protection |
| `vise_search_project_text` | Case-insensitive text search across project files (skips binaries and build dirs) |

Vise Chat includes a one-click **Agent Mode** selector directly in the composer bar (and `Ctrl+K` Command Palette):

| Mode | Tools | File Mutations |
|---|---|---|
| **Ask** | Off | Chat only |
| **Plan** | Read-only (`list_files`, `read_file`, `search_text`) | Proposes a step-by-step plan without touching files |
| **Review** | All 6 workspace tools + external MCP | Pauses on inline **`Allow / Deny`** diff card (`main.cpp +10 -5`) before every write/edit/move |
| **Auto** | All 6 workspace tools + external MCP | Auto-applies edits inside the project folder (still blocks `..` and `.git/`) and logs full `file +N -M` diffs |

You can also attach external stdio MCP servers under **Settings -> External MCP Servers** (with automatic Windows `.cmd`/`.bat`/`npx`/`npm`/`pnpm`/`yarn`/`uvx` handling).

## Measured Benchmarks (Reference Hardware)

Measured on **AMD Radeon RX 6700 XT (12 GB, RDNA2, Vulkan)** + **Ryzen 7 5700X / 16 GB DDR4 / SATA SSD** with `llama.cpp b13638`:

### `Qwen4-35B-A3B-UD-IQ2_M` (Hybrid: `-ngl 99 -ncmoe 18 -c 8192 -ctk q8_0 -ctv q8_0 -fa on --load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU`)
Deterministic coding prompt (`temperature=0`, `max_tokens=256`, warmed):

| Mode | Ready | `pp` (tok/s) | `tg` (tok/s) | Delta | Draft Acceptance | Mean Len |
|---|---:|---:|---:|---:|---:|---:|
| Baseline (no speculation) | 96.3s (cold) | 8.44 | 20.04 | 0% | - | - |
| Built-in MTP (`draft-mtp`, `n=2`) | 45.0s | 7.08 | **20.97** | **+4.6%** | **72.1%** (150/208) | **2.44** |
| External DFlash (`Q4_K_M`, `n=3`) | 47.2s | 8.61 | 19.78 | -1.3% | 40.6% (140/345) | 2.22 |
| External DFlash (`Q4_K_M`, `n=6`) | 43.0s | 9.05 | 12.51 | -37.6% | 19.2% (136/709) | 2.14 |

Takeaway: speculative decoding delivers huge speedups when all weights stay in VRAM (e.g. Blackwell / high-VRAM GPUs). On a VRAM + DDR4 hybrid MoE split, wide draft windows (`n=6`) read too many distinct experts from DDR4 per verify step and reduce throughput.

### `Qwen3-8B-abliterated-Q4_K_M.gguf` (4.68 GB, `llama-bench -p 512 -n 128`)
| Profile | Depth | `pp512` (tok/s) | `tg128` (tok/s) |
|---|---:|---:|---:|
| `fa=auto, f16, ub=512` (default) | 0 | 626.5 | 61.14 |
| `fa=off, f16, ub=2048, b=2048` (**Turbo**) | 0 | **809.5 - 810.8** | **62.13 - 62.35** |
| `fa=on, f8_e4m3, ub=2048` (**F8** KV) | 0 | 629.9 | 60.15 |
| `fa=on, q8_0, ub=2048` (**Balanced**) | 0 | 624.9 | 59.61 |
| `fa=on, q8_0, ub=512` | 0 | 508.0 | 47.09 |
| `fa=off, f16, ub=512` | 4096 | **616.5** | 42.38 |
| `fa=on, q8_0, ub=2048` | 4096 | 130.0 | **54.56** |

### `Qwen2.5-3B-Instruct-abliterated.Q4_K_M.gguf` (1.80 GB)
| Profile | `pp512` (tok/s) | `tg128` (tok/s) |
|---|---:|---:|
| `fa=auto, f16, ub=512` | 1401.3 | **119.96** |
| `fa=off, f16, ub=512` | **1947.6** | 119.51 |

## Build & Test
```powershell
npm ci
npm run build
cargo test --manifest-path src-tauri\Cargo.toml
npm run tauri build
```

Outputs:
- `src-tauri\target\release\vise.exe`
- `src-tauri\target\release\vise-cli.exe`

## License
MIT License. See [LICENSE](LICENSE).
