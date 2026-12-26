export type ViewId = "chat" | "squeezer" | "models" | "settings";
export type ThemeMode = "dark" | "light";
export type Backend = "Vulkan" | "CUDA" | "ROCm/HIP" | "CPU";
export type KvType = "f16" | "f8_e4m3" | "q8_0" | "q4_0";
export type SqueezePreset = "fast" | "balanced" | "max_ctx" | "squeeze";
export type SpecType = "none" | "draft-mtp" | "draft-dflash" | "draft-dflash2" | "ngram-mod";
export type AgentMode = "ask" | "plan" | "review" | "auto";

export const AGENT_MODE_META: Record<AgentMode, { label: string; desc: string }> = {
  ask: { label: "Ask", desc: "Chat only, no file or tool calls" },
  plan: { label: "Plan", desc: "Read project files and propose a plan" },
  review: { label: "Review", desc: "Edit files with Allow / Deny diff preview" },
  auto: { label: "Auto", desc: "Auto-apply file edits inside project folder" },
};
export type EngineKind =
  | "llamacpp"
  | "basalt"
  | "magnitude"
  | "ollama"
  | "lmstudio"
  | "vllm"
  | "sglang"
  | "openai_custom";

export interface EngineMeta {
  label: string;
  shortDesc: string;
  defaultPort: number;
  apiPrefix: string;
  healthPath: string;
  managedBinary: boolean;
}

export const ENGINE_META: Record<EngineKind, EngineMeta> = {
  llamacpp: {
    label: "llama.cpp",
    shortDesc: "GGUF + Squeezer (Vulkan / CUDA / ROCm / CPU)",
    defaultPort: 8080,
    apiPrefix: "/v1",
    healthPath: "/health",
    managedBinary: true,
  },
  basalt: {
    label: "Basalt",
    shortDesc: "NVFP4/MXFP8 Blackwell CUDA & ROCm fork (.basalt)",
    defaultPort: 8080,
    apiPrefix: "/v1",
    healthPath: "/health",
    managedBinary: true,
  },
  magnitude: {
    label: "Magnitude",
    shortDesc: "VRAM/RAM/SSD tiered MoE runner (Vulkan / CUDA / Metal)",
    defaultPort: 10100,
    apiPrefix: "/inference/v1",
    healthPath: "/health",
    managedBinary: true,
  },
  ollama: {
    label: "Ollama",
    shortDesc: "Local Ollama daemon (OpenAI-compatible /v1)",
    defaultPort: 11434,
    apiPrefix: "/v1",
    healthPath: "/v1/models",
    managedBinary: false,
  },
  lmstudio: {
    label: "LM Studio",
    shortDesc: "Connect to LM Studio local server",
    defaultPort: 1234,
    apiPrefix: "/v1",
    healthPath: "/v1/models",
    managedBinary: false,
  },
  vllm: {
    label: "vLLM",
    shortDesc: "Connect to vLLM OpenAI-compatible server",
    defaultPort: 8000,
    apiPrefix: "/v1",
    healthPath: "/health",
    managedBinary: false,
  },
  sglang: {
    label: "SGLang",
    shortDesc: "Connect to SGLang OpenAI-compatible server",
    defaultPort: 30000,
    apiPrefix: "/v1",
    healthPath: "/health",
    managedBinary: false,
  },
  openai_custom: {
    label: "Custom OpenAI",
    shortDesc: "Any local or remote OpenAI-compatible endpoint",
    defaultPort: 8080,
    apiPrefix: "/v1",
    healthPath: "/models",
    managedBinary: false,
  },
};

export function resolveEnginePort(engine: EngineKind, settingsPort: number): number {
  const meta = ENGINE_META[engine];
  if (engine === "llamacpp" || engine === "basalt" || engine === "openai_custom") {
    return settingsPort || meta.defaultPort;
  }
  return settingsPort === 8080 ? meta.defaultPort : settingsPort;
}

export function resolveEngineBaseUrl(
  engine: EngineKind,
  port: number,
  remoteBaseUrl?: string | null
): string {
  if (engine === "openai_custom") {
    const raw = (remoteBaseUrl ?? "").trim().replace(/\/+$/, "");
    return raw || `http://127.0.0.1:${port}/v1`;
  }
  const meta = ENGINE_META[engine];
  const effectivePort = resolveEnginePort(engine, port);
  return `http://127.0.0.1:${effectivePort}${meta.apiPrefix}`;
}

export function resolveEngineHealthUrl(
  engine: EngineKind,
  port: number,
  remoteBaseUrl?: string | null
): string {
  if (engine === "openai_custom") {
    const base = resolveEngineBaseUrl(engine, port, remoteBaseUrl);
    return `${base}/models`;
  }
  const meta = ENGINE_META[engine];
  const base = resolveEngineBaseUrl(engine, port, remoteBaseUrl);
  const origin = base.replace(/\/(inference\/)?v1$/, "");
  return `${origin}${meta.healthPath}`;
}

export interface GpuInfo {
  name: string;
  vramBytes: number;
  vramGb: number;
  vendor: string;
  recommendedBackend: string;
  vramSource: string;
}

export interface DiskEntry {
  mount: string;
  availableGb: number;
  totalGb: number;
}

export interface DetectedTools {
  llamaServer: string | null;
  llamaBench: string | null;
  llamaFitParams: string | null;
  llamaQuantize: string | null;
  llmfit: string | null;
  viseCli?: string | null;
  basalt?: string | null;
  magnitude?: string | null;
  ollama?: string | null;
}

export interface MagnitudeModelEntry {
  modelId: string;
  displayName: string;
  quant: string;
  sizeGb: number;
  loaded: boolean;
  estTps: number | null;
  folderPath: string | null;
  supported: boolean;
  unsupportedReason: string | null;
}

export interface HardwareInfo {
  cpuName: string;
  physicalCores: number;
  logicalThreads: number;
  ramTotalGb: number;
  ramAvailableGb: number;
  gpus: GpuInfo[];
  disks: DiskEntry[];
  tools: DetectedTools;
  gpuBandwidthGbps: number | null;
  warning: string | null;
}

export interface TelemetrySample {
  cpuPct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  ramAvailableGb: number;
  osRamUsedGb?: number;
  llamaRamGb?: number;
  llamaPid?: number | null;
  pagefileTotalGb?: number;
  pagefileAvailableGb?: number;
  vramUsedGb?: number | null;
  timestampMs: number;
}

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  enabled: boolean;
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ExternalMcpToolResult {
  ok: boolean;
  text: string;
  error: string | null;
}

export interface WorkspaceSearchHit {
  relPath: string;
  fullPath: string;
  line: number;
  preview: string;
}

export interface FileChangePreview {
  action: "write" | "edit" | "move";
  relPath: string;
  toRelPath?: string | null;
  added: number;
  removed: number;
  diffLines: string[];
  isNewFile: boolean;
}

export interface PendingToolApproval {
  id: string;
  action: "write" | "edit" | "move";
  relPath: string;
  toRelPath?: string | null;
  added: number;
  removed: number;
  diffLines: string[];
  onDecision: (allow: boolean) => void;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  arguments: string;
  result: string;
  ok: boolean;
  action?: "write" | "edit" | "move";
  relPath?: string;
  toRelPath?: string | null;
  added?: number;
  removed?: number;
  diffLines?: string[];
  autoApplied?: boolean;
}

export interface UserSettings {
  activeEngine?: EngineKind;
  llamaServerPath: string | null;
  llamaBenchPath: string | null;
  llamaFitParamsPath: string | null;
  llamaQuantizePath: string | null;
  llmfitPath: string | null;
  basaltPath?: string | null;
  magnitudePath?: string | null;
  ollamaPath?: string | null;
  remoteBaseUrl?: string | null;
  remoteApiKey?: string | null;
  remoteModelId?: string | null;
  extraModelDirs?: string[];
  theme: ThemeMode | null;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  port: number;
  notifyOnServerReady?: boolean;
  agentToolsEnabled?: boolean;
  agentMode?: AgentMode;
  mcpServers?: McpServerConfig[];
}

export interface ModelSpec {
  id: string;
  name: string;
  quant: string;
  filePath: string | null;
  sizeGb: number;
  isReference: boolean;
  sourceLabel: string;
  arch: string;
  isMoe: boolean;
  blockCount: number;
  kvLayerRatio: number;
  kvHeads: number;
  headDim: number;
  expertCount: number;
  expertUsedCount: number;
  contextLength: number;
  activeNote: string;
  shardCount?: number;
  totalSizeGb?: number;
  lazyShardGb?: number;
  format?: "gguf" | "basalt";
  isDrafter?: boolean;
}

export interface LlmfitRecommendation {
  name: string;
  best_quant?: string | null;
  quantization?: string | null;
  category?: string | null;
  use_case?: string | null;
  capabilities: string[];
  context_length?: number | null;
  usable_context?: number | null;
  disk_size_gb?: number | null;
  memory_required_gb?: number | null;
  memory_available_gb?: number | null;
  estimated_tps?: number | null;
  fit_label?: string | null;
  is_moe: boolean;
  parameter_count?: string | null;
  params_b?: number | null;
  run_mode?: string | null;
  score?: number | null;
  notes: string[];
  license?: string | null;
}

export interface LlmfitResponse {
  models: LlmfitRecommendation[];
  system?: {
    gpu_name?: string;
    gpu_vram_gb?: number;
    available_ram_gb?: number;
    gpus?: Array<{ memory_bandwidth_gbps?: number }>;
  } | null;
}

export interface ChatAttachment {
  name: string;
  path: string;
  content: string;
  bytes: number;
}

export interface ProjectFileEntry {
  relPath: string;
  fullPath: string;
  bytes: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  attachments?: Array<{ name: string; bytes: number }>;
  toolCalls?: ToolCallRecord[];
  tps?: number | null;
  ttftMs?: number | null;
  tokens?: number | null;
  elapsedMs?: number | null;
  modelName?: string;
  error?: string;
}

export interface ChatThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  modelId: string | null;
  messages: ChatMessage[];
}

export interface ChatProject {
  id: string;
  name: string;
  rootPath?: string | null;
  collapsed?: boolean;
  showAll?: boolean;
  chats: ChatThread[];
}

export interface DownloadProgress {
  phase: string;
  assetName: string;
  downloadedBytes: number;
  totalBytes: number;
  done: boolean;
  error: string | null;
  installedDir: string | null;
}

export interface QuantizeProgressEvent {
  current: number;
  total: number;
  pct: number;
}

export interface BenchResult {
  ok: boolean;
  label: string;
  ppTps: number | null;
  tgTps: number | null;
  args: string[];
  error: string | null;
}

export interface FitParamsResult {
  ok: boolean;
  ngl: number | null;
  nCpuMoe: number | null;
  ctxSize: number | null;
  vramModelMib: number | null;
  vramKvMib: number | null;
  vramComputeMib: number | null;
  hostModelMib: number | null;
  hostComputeMib: number | null;
  rawOutput: string;
  error: string | null;
}

export interface LaunchConfig {
  backend: Backend;
  preset: SqueezePreset;
  ctxSize: number;
  kvType: KvType;
  flashAttn: boolean;
  singleSlot: boolean;
  kvUnified: boolean;
  jinja: boolean;
  ngramSpec: boolean;
  specType?: SpecType;
  draftModelPath?: string | null;
  draftMax?: number;
  draftGpuLayers?: number;
  useFitFlag: boolean;
  noMmap: boolean;
  mlock: boolean;
  highPriority?: boolean;
  lazyEngram?: boolean;
  batchSize: number;
  ubatchSize: number;
  nGpuLayers: number;
  nCpuMoe: number;
  threads: number;
  threadsBatch: number;
  osVramReserveGb: number;
  osRamReserveGb: number;
  port: number;
}

export type FitVerdict = "vram" | "hybrid" | "paged" | "overflow_vram" | "overflow_ram";

export interface MemoryContext {
  llamaRamGb?: number;
  pagefileAvailGb?: number;
}

export interface MemoryPlan {
  vramTotalGb: number;
  ramTotalGb: number;
  osVramGb: number;
  osRamGb: number;
  llamaRamGb: number;
  pagefileAvailGb: number;
  weightsGpuGb: number;
  weightsCpuGb: number;
  kvCacheGb: number;
  computeBufGb: number;
  vramUsedGb: number;
  ramUsedGb: number;
  estimatedTps: number | null;
  tpsBasis: string;
  verdict: FitVerdict;
  verdictTitle: string;
  verdictDetail: string;
  isPaged: boolean;
}

export const DEFAULT_SYSTEM_PROMPT =
  "You are a concise, precise local coding and technical assistant. Give direct, working answers.";

export const PRESET_META: Record<SqueezePreset, { label: string; desc: string }> = {
  fast: { label: "Turbo", desc: "Fastest replies for short chats" },
  balanced: { label: "Balanced", desc: "Longer chats, half KV memory" },
  max_ctx: { label: "Long Context", desc: "32K+ context, compact cache" },
  squeeze: { label: "Auto Fit", desc: "Squeeze tightly into VRAM/RAM" },
};

/* Quant bytes-per-param table aligned with llmfit-core (MIT) */
export function quantBytesPerParam(quant: string): number {
  const q = quant.toUpperCase();
  if (q.includes("F16") || q.includes("BF16")) return 2.0;
  if (q.includes("Q8_0") || q.includes("FP8")) return 1.0;
  if (q.includes("Q6_K")) return 0.75;
  if (q.includes("Q5_K")) return 0.625;
  if (q.includes("MXFP4")) return 0.53;
  if (q.includes("NVFP4")) return 0.56;
  if (q.includes("Q4_K") || q.includes("Q4_0")) return 0.5;
  if (q.includes("IQ4_XS")) return 0.45;
  if (q.includes("Q3_K")) return 0.375;
  if (q.includes("IQ3_M") || q.includes("IQ3_XS")) return 0.35;
  if (q.includes("Q2_K") || q.includes("IQ2")) return 0.25;
  return 0.5;
}

/* Known consumer GPU bandwidths aligned with llmfit-core (MIT) */
export function inferGpuBandwidthGbps(name: string): number | null {
  const n = name.toLowerCase();
  if (n.includes("6700 xt")) return 384;
  if (n.includes("6750 xt")) return 432;
  if (n.includes("6800") || n.includes("6900") || n.includes("6950")) return 512;
  if (n.includes("7800 xt")) return 624;
  if (n.includes("7900 xtx")) return 960;
  if (n.includes("7900 xt")) return 800;
  if (n.includes("7900 gre")) return 576;
  if (n.includes("7600")) return 288;
  if (n.includes("5090")) return 1792;
  if (n.includes("5080")) return 960;
  if (n.includes("5070 ti")) return 896;
  if (n.includes("5070")) return 672;
  if (n.includes("4090")) return 1008;
  if (n.includes("4080")) return 717;
  if (n.includes("4070 ti")) return 504;
  if (n.includes("4070")) return 504;
  if (n.includes("4060 ti")) return 288;
  if (n.includes("4060")) return 272;
  if (n.includes("3090")) return 936;
  if (n.includes("3080")) return 760;
  if (n.includes("3070")) return 448;
  if (n.includes("3060 ti")) return 448;
  if (n.includes("3060")) return 360;
  return null;
}

export const REFERENCE_CATALOG: ModelSpec[] = [
  {
    id: "ref:qwen35-9b-q5",
    name: "Qwen3.5-9B",
    quant: "Q5_K_M",
    filePath: null,
    sizeGb: 6.6,
    isReference: true,
    sourceLabel: "Reference estimate",
    arch: "qwen35",
    isMoe: false,
    blockCount: 32,
    kvLayerRatio: 0.25,
    kvHeads: 4,
    headDim: 256,
    expertCount: 0,
    expertUsedCount: 0,
    contextLength: 262144,
    activeNote: "Dense 9B, hybrid attention (low KV cache)",
  },
  {
    id: "ref:devstral-small-2-24b-iq4",
    name: "Devstral-Small-2-24B",
    quant: "IQ4_XS",
    filePath: null,
    sizeGb: 12.8,
    isReference: true,
    sourceLabel: "Reference estimate",
    arch: "mistral3",
    isMoe: false,
    blockCount: 40,
    kvLayerRatio: 1.0,
    kvHeads: 8,
    headDim: 128,
    expertCount: 0,
    expertUsedCount: 0,
    contextLength: 262144,
    activeNote: "Dense 24B, coding agent",
  },
  {
    id: "ref:glm-47-flash-iq4",
    name: "GLM-4.7-Flash",
    quant: "IQ4_XS",
    filePath: null,
    sizeGb: 16.3,
    isReference: true,
    sourceLabel: "Reference estimate",
    arch: "glm4-moe",
    isMoe: true,
    blockCount: 47,
    kvLayerRatio: 1.0,
    kvHeads: 4,
    headDim: 128,
    expertCount: 64,
    expertUsedCount: 4,
    contextLength: 131072,
    activeNote: "MoE ~30B / ~3B active",
  },
  {
    id: "ref:qwen3-coder-30b-a3b-iq4",
    name: "Qwen3-Coder-30B-A3B",
    quant: "IQ4_XS",
    filePath: null,
    sizeGb: 16.4,
    isReference: true,
    sourceLabel: "Reference estimate",
    arch: "qwen3moe",
    isMoe: true,
    blockCount: 48,
    kvLayerRatio: 1.0,
    kvHeads: 4,
    headDim: 128,
    expertCount: 128,
    expertUsedCount: 8,
    contextLength: 262144,
    activeNote: "MoE ~30.5B / ~3.3B active",
  },
];

export function defaultConfigForModel(
  model: ModelSpec,
  backend: Backend,
  physicalCores: number,
  port = 8080,
  preset: SqueezePreset = "fast"
): LaunchConfig {
  const isQwen4 =
    model.name.toLowerCase().includes("qwen4") ||
    model.arch.toLowerCase().includes("qwen4");
  const base: LaunchConfig = {
    backend,
    preset: isQwen4 ? "balanced" : preset,
    ctxSize: isQwen4 ? 8192 : model.sizeGb <= 6.0 ? 16384 : model.sizeGb <= 9.5 ? 16384 : 8192,
    kvType: isQwen4 ? "q8_0" : "f16",
    flashAttn: isQwen4,
    singleSlot: true,
    kvUnified: true,
    jinja: true,
    ngramSpec: false,
    specType: "none",
    draftModelPath: null,
    draftMax: 2,
    draftGpuLayers: 99,
    useFitFlag: false,
    noMmap: false,
    mlock: false,
    lazyEngram: isQwen4,
    batchSize: isQwen4 ? 1024 : 2048,
    ubatchSize: isQwen4 ? 512 : 2048,
    nGpuLayers: model.blockCount,
    nCpuMoe: isQwen4 ? 18 : model.isMoe ? Math.max(1, Math.floor(model.blockCount / 2)) : 0,
    threads: Math.max(1, physicalCores),
    threadsBatch: Math.max(1, physicalCores),
    osVramReserveGb: 1.0,
    osRamReserveGb: 4.0,
    port,
  };
  return isQwen4 ? base : applyPreset(base, preset, model);
}

export function applyPreset(
  cfg: LaunchConfig,
  preset: SqueezePreset,
  model: ModelSpec
): LaunchConfig {
  if (preset === "fast") {
    return {
      ...cfg,
      preset,
      flashAttn: false,
      singleSlot: true,
      kvUnified: true,
      kvType: "f16",
      ngramSpec: false,
      batchSize: 2048,
      ubatchSize: 2048,
      useFitFlag: false,
      nGpuLayers: model.blockCount,
    };
  }
  if (preset === "balanced") {
    return {
      ...cfg,
      preset,
      flashAttn: true,
      singleSlot: true,
      kvUnified: true,
      kvType: "q8_0",
      ngramSpec: false,
      batchSize: 2048,
      ubatchSize: 2048,
      useFitFlag: false,
    };
  }
  if (preset === "max_ctx") {
    return {
      ...cfg,
      preset,
      ctxSize: Math.max(cfg.ctxSize, 32768),
      flashAttn: true,
      singleSlot: true,
      kvUnified: true,
      kvType: "q4_0",
      ngramSpec: false,
      batchSize: 1024,
      ubatchSize: 512,
      useFitFlag: false,
    };
  }
  // squeeze
  return {
    ...cfg,
    preset,
    ctxSize: Math.min(cfg.ctxSize, 16384),
    flashAttn: true,
    singleSlot: true,
    kvUnified: true,
    kvType: "q4_0",
    ngramSpec: false,
    batchSize: 1024,
    ubatchSize: 256,
    useFitFlag: true,
  };
}

function kvBytesPerElem(kv: KvType): number {
  // Exact llmfit-core constants (models.rs:1153-1166)
  if (kv === "f16") return 2.0;
  if (kv === "f8_e4m3") return 1.0;
  if (kv === "q8_0") return 34.0 / 32.0;
  return 18.0 / 32.0;
}

/* Memory + roofline TPS estimate using llmfit-core's empirical efficiency=0.55 & DDR4=50 GB/s */
export function estimateMemory(
  model: ModelSpec,
  cfg: LaunchConfig,
  vramTotalGb: number,
  ramTotalGb: number,
  gpuBandwidthGbps: number | null,
  memCtx?: MemoryContext
): MemoryPlan {
  const blocks = Math.max(1, model.blockCount);
  let weightsGpuGb = 0;
  let weightsCpuGb = 0;

  if (cfg.backend === "CPU") {
    weightsCpuGb = model.sizeGb;
  } else if (model.isMoe) {
    const alwaysGpuFrac =
      model.expertCount > 0 && model.expertUsedCount > 0
        ? Math.min(0.45, Math.max(0.18, (model.expertUsedCount / model.expertCount) * 1.6 + 0.14))
        : 0.22;
    const expertFrac = 1.0 - alwaysGpuFrac;
    const cpuRatio = Math.min(cfg.nCpuMoe, model.blockCount) / blocks;
    weightsCpuGb = model.sizeGb * expertFrac * cpuRatio;
    weightsGpuGb = Math.max(0, model.sizeGb - weightsCpuGb);
  } else {
    const gpuRatio = Math.min(cfg.nGpuLayers, model.blockCount) / blocks;
    weightsGpuGb = model.sizeGb * gpuRatio;
    weightsCpuGb = Math.max(0, model.sizeGb - weightsGpuGb);
  }

  const kvBytes =
    2.0 *
    model.blockCount *
    model.kvLayerRatio *
    model.kvHeads *
    model.headDim *
    cfg.ctxSize *
    kvBytesPerElem(cfg.kvType);
  const kvCacheGb = kvBytes / (1024 * 1024 * 1024);

  // llmfit-core runtime overhead baseline is 0.5 GiB; scale slightly with ubatch & non-FA buffers.
  const ubatchFactor = Math.max(0.25, cfg.ubatchSize / 512);
  const computeBufGb =
    cfg.backend === "CPU" ? 0 : cfg.flashAttn ? 0.35 + 0.15 * ubatchFactor : 0.72 + 0.28 * ubatchFactor;
  const osVramGb = cfg.backend === "CPU" ? 0 : cfg.osVramReserveGb;
  const osRamGb = cfg.osRamReserveGb;
  const llamaRamGb = Math.max(0, memCtx?.llamaRamGb ?? 0);
  const pagefileAvailGb = Math.max(0, memCtx?.pagefileAvailGb ?? 0);

  const vramUsedGb =
    cfg.backend === "CPU" ? 0 : osVramGb + weightsGpuGb + kvCacheGb + computeBufGb;
  const ramKvGb = cfg.backend === "CPU" ? kvCacheGb : 0;
  const ramUsedGb = osRamGb + weightsCpuGb + ramKvGb;

  // llmfit-core roofline decode estimate (efficiency=0.55, DDR4 fallback=50 GB/s)
  let estimatedTps: number | null = null;
  let tpsBasis = "Bandwidth unavailable";
  const efficiency = 0.55;
  const ddrBw = 50.0;
  if (cfg.backend === "CPU") {
    estimatedTps = Math.max(0.1, (ddrBw / Math.max(0.2, model.sizeGb)) * efficiency * 0.3);
    tpsBasis = "DDR4 ~50 GB/s CPU-only (est.)";
  } else if (gpuBandwidthGbps && gpuBandwidthGbps > 0) {
    if (model.isMoe && weightsCpuGb > 0.05) {
      const activeFrac =
        model.expertCount > 0 && model.expertUsedCount > 0
          ? Math.min(1, 0.16 + (model.expertUsedCount / model.expertCount) * 0.84)
          : 0.22;
      const activeGb = Math.max(0.4, model.sizeGb * activeFrac);
      const expertReadTime = activeGb / ddrBw;
      const gpuComputeTime = activeGb / (gpuBandwidthGbps * efficiency);
      estimatedTps = Math.max(0.1, (1 / (expertReadTime + gpuComputeTime)) * 0.8);
      tpsBasis = "MoE RAM-offload roofline (est.)";
    } else if (weightsCpuGb > 0.05) {
      const gpuRate = gpuBandwidthGbps * efficiency;
      const ddrRate = ddrBw;
      estimatedTps = Math.max(0.1, 1 / (weightsGpuGb / gpuRate + weightsCpuGb / ddrRate));
      tpsBasis = `Split ${gpuBandwidthGbps.toFixed(0)} + 50 GB/s (est.)`;
    } else {
      estimatedTps = Math.max(0.1, (gpuBandwidthGbps / Math.max(0.2, model.sizeGb)) * efficiency);
      tpsBasis = `${gpuBandwidthGbps.toFixed(0)} GB/s VRAM roofline (est.)`;
    }
  }

  const mmapEnabled = (!cfg.noMmap || Boolean(cfg.lazyEngram)) && !cfg.mlock;
  const pfUsable = Math.max(0, Math.min(pagefileAvailGb * 0.75, ramTotalGb * 0.75));
  const canPageMmap =
    mmapEnabled &&
    weightsCpuGb <= Math.max(1.0, ramTotalGb - 1.5) &&
    ramUsedGb <= ramTotalGb + pfUsable;

  let verdict: FitVerdict = "vram";
  let verdictTitle = "Fits GPU";
  let verdictDetail = "";
  let isPaged = false;

  if (cfg.backend !== "CPU" && vramTotalGb > 0 && vramUsedGb > vramTotalGb) {
    verdict = "overflow_vram";
    verdictTitle = "Over VRAM";
    verdictDetail = `Over by ${(vramUsedGb - vramTotalGb).toFixed(2)} GB. Click Auto-Fit or lower GPU layers.`;
  } else if (ramTotalGb > 0 && ramUsedGb > ramTotalGb) {
    if (canPageMmap) {
      verdict = "paged";
      verdictTitle = "Tight (mmap)";
      verdictDetail = `${(ramUsedGb - ramTotalGb).toFixed(1)} GB over physical RAM; cold weights spill to SSD/pagefile (${pagefileAvailGb.toFixed(1)} GB free).`;
      isPaged = true;
    } else {
      verdict = "overflow_ram";
      verdictTitle = "Too Large";
      verdictDetail = `Needs ${ramUsedGb.toFixed(1)} GB of ${ramTotalGb.toFixed(1)} GB RAM. Lower context, enable mmap, or pick a smaller model.`;
    }
  } else if (weightsCpuGb > 0.05) {
    verdict = "hybrid";
    verdictTitle = "GPU + RAM";
    verdictDetail = `${weightsGpuGb.toFixed(2)} GB on GPU, ${weightsCpuGb.toFixed(2)} GB in RAM.`;
  } else {
    verdict = "vram";
    verdictTitle = "Fits GPU";
    verdictDetail = `${Math.max(0, vramTotalGb - vramUsedGb).toFixed(2)} GB free headroom on your GPU.`;
  }

  return {
    vramTotalGb,
    ramTotalGb,
    osVramGb,
    osRamGb,
    llamaRamGb,
    pagefileAvailGb,
    weightsGpuGb,
    weightsCpuGb,
    kvCacheGb,
    computeBufGb,
    vramUsedGb,
    ramUsedGb,
    estimatedTps,
    tpsBasis,
    verdict,
    verdictTitle,
    verdictDetail,
    isPaged,
  };
}

export function buildServerArgs(model: ModelSpec, cfg: LaunchConfig): string[] {
  const modelArg = model.filePath ?? `${model.name}-${model.quant}.gguf`;
  const args = ["-m", modelArg];

  if (cfg.useFitFlag && cfg.backend !== "CPU") {
    args.push("--fit", "on", "--fit-target", String(Math.round(cfg.osVramReserveGb * 1024)));
  } else {
    args.push(
      "-ngl",
      cfg.backend === "CPU" ? "0" : model.isMoe ? "99" : String(cfg.nGpuLayers)
    );
  }

  if (model.isMoe && cfg.backend !== "CPU" && cfg.nCpuMoe > 0 && !cfg.useFitFlag) {
    args.push("--n-cpu-moe", String(cfg.nCpuMoe));
  }
  args.push("-t", String(cfg.threads));
  if (cfg.threadsBatch !== cfg.threads) {
    args.push("-tb", String(cfg.threadsBatch));
  }

  args.push("-c", String(cfg.ctxSize));
  args.push("-b", String(cfg.batchSize), "-ub", String(cfg.ubatchSize));

  if (cfg.singleSlot) {
    args.push("-np", "1");
  }
  if (cfg.kvUnified) {
    args.push("--kv-unified");
  }
  args.push("--flash-attn", cfg.flashAttn ? "on" : "off");
  if (cfg.kvType !== "f16") {
    args.push("--cache-type-k", cfg.kvType, "--cache-type-v", cfg.kvType);
  }
  if (cfg.jinja) {
    args.push("--jinja");
  }
  const effectiveSpec: SpecType =
    cfg.specType && cfg.specType !== "none"
      ? cfg.specType
      : cfg.ngramSpec
        ? "ngram-mod"
        : "none";
  if (effectiveSpec === "ngram-mod") {
    args.push("--spec-type", "ngram-mod");
  } else if (effectiveSpec !== "none") {
    if (cfg.draftModelPath) {
      args.push("-md", cfg.draftModelPath);
      if (cfg.backend !== "CPU" && typeof cfg.draftGpuLayers === "number") {
        args.push("-ngld", String(cfg.draftGpuLayers));
      }
    }
    args.push("--spec-type", effectiveSpec);
    args.push("--spec-draft-n-max", String(Math.max(1, Math.min(16, cfg.draftMax ?? 2))));
  }
  if (cfg.noMmap && !cfg.lazyEngram) {
    args.push("--no-mmap");
  }
  if (cfg.mlock) {
    args.push("--mlock");
  }
  if (cfg.highPriority) {
    args.push("--prio", "2");
  }
  if (cfg.lazyEngram) {
    args.push("--load-mode", "mmap", "--lazy-mode", "on", "-ot", "per_layer_token_embd=CPU");
  }
  args.push("--metrics", "--port", String(cfg.port));
  return args;
}

function quoteSpaced(s: string): string {
  return s.includes(" ") ? `"${s}"` : s;
}

export function formatCliCommand(exePath: string | null, model: ModelSpec, cfg: LaunchConfig): string {
  const exe = exePath ? quoteSpaced(exePath) : "llama-server.exe";
  return [exe, ...buildServerArgs(model, cfg).map(quoteSpaced)].join(" ");
}

export function formatBatScript(exePath: string | null, model: ModelSpec, cfg: LaunchConfig): string {
  return `@echo off\r\nchcp 65001 >nul\r\n${formatCliCommand(exePath, model, cfg)}\r\npause\r\n`;
}

export function formatQuantizeArgs(
  inputPath: string | null,
  outputPath: string | null,
  imatrixPath: string | null,
  quant: string,
  threads: number
): string[] {
  const args: string[] = [];
  if (imatrixPath) args.push("--imatrix", imatrixPath);
  args.push(inputPath ?? "model-bf16.gguf", outputPath ?? `model-${quant}.gguf`, quant, String(threads));
  return args;
}

export function formatQuantizeCommand(
  exePath: string | null,
  inputPath: string | null,
  outputPath: string | null,
  imatrixPath: string | null,
  quant: string,
  threads: number
): string {
  const exe = exePath ? quoteSpaced(exePath) : "llama-quantize.exe";
  return [exe, ...formatQuantizeArgs(inputPath, outputPath, imatrixPath, quant, threads).map(quoteSpaced)].join(" ");
}

export function autoClampConfig(
  model: ModelSpec,
  cfg: LaunchConfig,
  vramTotalGb: number,
  ramTotalGb: number,
  gpuBandwidthGbps: number | null,
  memCtx?: MemoryContext
): { config: LaunchConfig; message: string; ok: boolean } {
  if (vramTotalGb <= 0) {
    return { config: { ...cfg, backend: "CPU" }, message: "No GPU VRAM detected; switched to CPU.", ok: true };
  }
  let pagedFallback: { config: LaunchConfig; message: string } | null = null;
  for (const kv of ["q8_0", "q4_0"] as KvType[]) {
    const base: LaunchConfig = { ...cfg, flashAttn: true, singleSlot: true, useFitFlag: false, kvType: kv };
    if (model.isMoe) {
      for (let nCpu = 0; nCpu <= model.blockCount; nCpu++) {
        const c = { ...base, nCpuMoe: nCpu };
        const plan = estimateMemory(model, c, vramTotalGb, ramTotalGb, gpuBandwidthGbps, memCtx);
        if (plan.verdict === "vram" || plan.verdict === "hybrid") {
          return { config: c, message: `Clamped: --n-cpu-moe ${nCpu}, KV ${kv}.`, ok: true };
        }
        if (plan.verdict === "paged" && !pagedFallback) {
          pagedFallback = { config: c, message: `Clamped (mmap): --n-cpu-moe ${nCpu}, KV ${kv}.` };
        }
      }
    } else {
      for (let ngl = model.blockCount; ngl >= 0; ngl--) {
        const c = { ...base, nGpuLayers: ngl };
        const plan = estimateMemory(model, c, vramTotalGb, ramTotalGb, gpuBandwidthGbps, memCtx);
        if (plan.verdict === "vram" || plan.verdict === "hybrid") {
          return { config: c, message: `Clamped: -ngl ${ngl}, KV ${kv}.`, ok: true };
        }
        if (plan.verdict === "paged" && !pagedFallback) {
          pagedFallback = { config: c, message: `Clamped (mmap): -ngl ${ngl}, KV ${kv}.` };
        }
      }
    }
  }
  if (pagedFallback) {
    return { config: pagedFallback.config, message: pagedFallback.message, ok: true };
  }
  return {
    config: cfg,
    message: "Does not fit at current context even with max offload. Lower -c or pick a smaller quant.",
    ok: false,
  };
}

export function buildMcpConfigJson(viseCliPath: string | null): string {
  const exe = viseCliPath ?? "C:\\path\\to\\vise-cli.exe";
  return JSON.stringify(
    {
      mcpServers: {
        vise: {
          command: exe,
          args: ["mcp"],
        },
      },
    },
    null,
    2
  );
}

export function formatConversationMarkdown(chat: ChatThread): string {
  const lines: string[] = [`# ${chat.title}`, ""];
  for (const m of chat.messages) {
    lines.push(m.role === "user" ? "## User" : `## Assistant${m.modelName ? ` (${m.modelName})` : ""}`);
    lines.push("");
    lines.push(m.error ? `> Error: ${m.error}` : m.content);
    lines.push("");
  }
  return lines.join("\n");
}

export function llmfitToModelSpec(rec: LlmfitRecommendation): ModelSpec {
  const quant = rec.best_quant ?? rec.quantization ?? "Q4_K_M";
  const sizeGb = rec.disk_size_gb ?? rec.memory_required_gb ?? 6.0;
  const paramsB = rec.params_b ?? 8;
  const approxBlocks = paramsB >= 26 ? 48 : paramsB >= 18 ? 40 : paramsB >= 12 ? 36 : 32;
  const shortName = rec.name.includes("/") ? rec.name.split("/").slice(-1)[0] : rec.name;
  return {
    id: `llmfit:${rec.name}:${quant}`,
    name: shortName,
    quant,
    filePath: null,
    sizeGb,
    isReference: true,
    sourceLabel: "llmfit catalog",
    arch: rec.category ?? "unknown",
    isMoe: rec.is_moe,
    blockCount: approxBlocks,
    kvLayerRatio: rec.name.toLowerCase().includes("qwen3.5") ? 0.25 : 1.0,
    kvHeads: paramsB >= 20 ? 8 : 4,
    headDim: 128,
    expertCount: rec.is_moe ? 64 : 0,
    expertUsedCount: rec.is_moe ? 8 : 0,
    contextLength: rec.context_length ?? 32768,
    activeNote: rec.use_case ?? `${rec.parameter_count ?? ""} ${rec.is_moe ? "MoE" : "Dense"}`.trim(),
  };
}

export function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
