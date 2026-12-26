import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import type {
  BenchResult,
  ChatAttachment,
  ChatProject,
  DownloadProgress,
  ExternalMcpToolResult,
  FileChangePreview,
  FitParamsResult,
  HardwareInfo,
  LlmfitResponse,
  MagnitudeModelEntry,
  McpServerConfig,
  McpToolDescriptor,
  ModelSpec,
  ProjectFileEntry,
  QuantizeProgressEvent,
  TelemetrySample,
  UserSettings,
  ViewId,
  WorkspaceSearchHit,
} from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    __VISE_SNAPSHOT__?: {
      hardware?: HardwareInfo;
      telemetry?: TelemetrySample[];
      llmfit?: LlmfitResponse;
      localModels?: ModelSpec[];
      projects?: ChatProject[];
      activeProjectId?: string;
      activeChatId?: string;
      view?: ViewId;
      theme?: "dark" | "light";
      modelMenuOpen?: boolean;
      selectedModelId?: string;
      serverRunning?: boolean;
      logs?: string[];
      benchResults?: BenchResult[];
    };
  }
}

export const isTauri = (): boolean =>
  typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);

export const snap = () => (typeof window !== "undefined" ? window.__VISE_SNAPSHOT__ : undefined);

export async function fetchHardware(): Promise<HardwareInfo> {
  if (!isTauri()) {
    const s = snap()?.hardware;
    if (s) return s;
    throw new Error("Open Vise.exe to scan real system hardware.");
  }
  return invoke<HardwareInfo>("get_hardware");
}

export async function fetchTelemetry(): Promise<TelemetrySample> {
  if (!isTauri()) {
    const list = snap()?.telemetry;
    if (list && list.length > 0) return list[list.length - 1];
    throw new Error("Telemetry requires native Vise.exe.");
  }
  return invoke<TelemetrySample>("get_telemetry");
}

export async function discoverLocalModels(extraDirs?: string[]): Promise<ModelSpec[]> {
  if (!isTauri()) {
    return snap()?.localModels ?? [];
  }
  return invoke<ModelSpec[]>("discover_local_models", { extraDirs: extraDirs ?? null });
}

export async function fetchLlmfitRecommendations(
  llmfitPath: string | null,
  limit = 60
): Promise<LlmfitResponse> {
  if (!isTauri()) {
    const s = snap()?.llmfit;
    if (s) return s;
    throw new Error("llmfit requires native Vise.exe.");
  }
  return invoke<LlmfitResponse>("get_llmfit_recommendations", { llmfitPath, limit, maxContext: null });
}

export async function inspectGguf(path: string): Promise<ModelSpec> {
  return invoke<ModelSpec>("inspect_gguf", { path });
}

export async function pickGgufFile(): Promise<string | null> {
  return isTauri() ? invoke<string | null>("pick_gguf_file") : null;
}

export async function pickExeFile(title: string): Promise<string | null> {
  return isTauri() ? invoke<string | null>("pick_exe_file", { title }) : null;
}

export async function pickAnyFile(title: string): Promise<string | null> {
  return isTauri() ? invoke<string | null>("pick_any_file", { title }) : null;
}

export async function pickProjectFolder(): Promise<string | null> {
  return isTauri() ? invoke<string | null>("pick_project_folder") : null;
}

export async function listProjectFiles(rootPath: string, query?: string): Promise<ProjectFileEntry[]> {
  if (!isTauri()) return [];
  return invoke<ProjectFileEntry[]>("list_project_files", { rootPath, query: query ?? null });
}

export async function readProjectFile(rootPath: string, filePath: string): Promise<ChatAttachment> {
  return invoke<ChatAttachment>("read_project_file", { rootPath, filePath });
}

export async function previewWorkspaceChange(params: {
  rootPath: string;
  action: "write" | "edit" | "move";
  path: string;
  content?: string | null;
  target?: string | null;
  replacement?: string | null;
  toPath?: string | null;
}): Promise<FileChangePreview> {
  return invoke<FileChangePreview>("preview_workspace_change", {
    rootPath: params.rootPath,
    action: params.action,
    path: params.path,
    content: params.content ?? null,
    target: params.target ?? null,
    replacement: params.replacement ?? null,
    toPath: params.toPath ?? null,
  });
}

export async function applyWorkspaceChange(params: {
  rootPath: string;
  action: "write" | "edit" | "move";
  path: string;
  content?: string | null;
  target?: string | null;
  replacement?: string | null;
  toPath?: string | null;
}): Promise<FileChangePreview> {
  return invoke<FileChangePreview>("apply_workspace_change", {
    rootPath: params.rootPath,
    action: params.action,
    path: params.path,
    content: params.content ?? null,
    target: params.target ?? null,
    replacement: params.replacement ?? null,
    toPath: params.toPath ?? null,
  });
}

export async function openProjectFolder(rootPath: string): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("open_project_folder", { rootPath });
}

export async function pickAttachment(): Promise<ChatAttachment | null> {
  return isTauri() ? invoke<ChatAttachment | null>("pick_attachment_file") : null;
}

export async function saveGgufFile(defaultName?: string): Promise<string | null> {
  return isTauri() ? invoke<string | null>("save_gguf_file", { defaultName: defaultName ?? null }) : null;
}

export async function saveBatScript(content: string, defaultName?: string): Promise<string | null> {
  return isTauri()
    ? invoke<string | null>("save_bat_script", { content, defaultName: defaultName ?? null })
    : null;
}

export async function loadSettings(): Promise<UserSettings | null> {
  return isTauri() ? invoke<UserSettings>("load_user_settings") : null;
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("save_user_settings", { settings });
}

export async function loadChats(): Promise<ChatProject[]> {
  if (!isTauri()) return snap()?.projects ?? [];
  return invoke<ChatProject[]>("load_chats");
}

export async function saveChats(projects: ChatProject[]): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("save_chats", { projects });
}

export async function startServer(
  exePath: string,
  args: string[],
  envVars?: Array<[string, string]>
): Promise<void> {
  return invoke<void>("start_llama_server", { exePath, args, envVars: envVars ?? null });
}

export async function stopServer(): Promise<void> {
  return invoke<void>("stop_llama_server");
}

export async function checkServerHealth(port: number): Promise<boolean> {
  if (!isTauri()) return Boolean(snap()?.serverRunning);
  return invoke<boolean>("check_server_health", { port });
}

export async function checkHealthUrl(url: string, apiKey?: string | null): Promise<boolean> {
  if (!isTauri()) return Boolean(snap()?.serverRunning);
  return invoke<boolean>("check_health_url", { url, apiKey: apiKey ?? null });
}

export async function listEngineModels(baseUrl: string, apiKey?: string | null): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("list_engine_models", { baseUrl, apiKey: apiKey ?? null });
}

export async function magnitudeSyncAndList(
  exePath: string,
  dirs: string[]
): Promise<MagnitudeModelEntry[]> {
  if (!isTauri()) return [];
  return invoke<MagnitudeModelEntry[]>("magnitude_sync_and_list", { exePath, dirs });
}

export async function magnitudeLoadModel(
  exePath: string,
  modelId: string,
  ctxSize?: number | null
): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>("magnitude_load_model", {
    exePath,
    modelId,
    ctxSize: ctxSize ?? null,
  });
}

export async function listOllamaModels(exePath?: string | null): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("list_ollama_models", { exePath: exePath ?? null });
}

export async function proxyChatStream(
  url: string,
  apiKey: string | null | undefined,
  body: Record<string, unknown>,
  signal: AbortSignal,
  onChunk: (text: string) => void
): Promise<void> {
  const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const unlisten = await listen<{ requestId: string; text: string }>("chat-stream-chunk", (ev) => {
    if (ev.payload.requestId === requestId) {
      onChunk(ev.payload.text);
    }
  });
  const onAbort = () => {
    void invoke("cancel_chat_stream", { requestId }).catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await invoke<void>("start_chat_stream", {
      requestId,
      url,
      apiKey: apiKey ?? null,
      body,
    });
  } catch (e) {
    const msg = String(e);
    if (msg.includes("__ABORTED__") || signal.aborted) {
      const abortErr = new Error("Aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    const httpErr = new Error(msg);
    httpErr.name = "HttpStatusError";
    throw httpErr;
  } finally {
    signal.removeEventListener("abort", onAbort);
    unlisten();
  }
}

export async function runFitParams(
  exePath: string,
  modelPath: string,
  ctxSize: number,
  targetMib: number,
  kvType: string,
  flashAttn: boolean,
  singleSlot: boolean
): Promise<FitParamsResult> {
  return invoke<FitParamsResult>("run_llama_fit_params", {
    exePath,
    modelPath,
    ctxSize,
    targetMib,
    kvType,
    flashAttn,
    singleSlot,
  });
}

export async function runBenchmark(
  exePath: string,
  label: string,
  args: string[]
): Promise<BenchResult> {
  return invoke<BenchResult>("run_llama_bench", { exePath, label, args });
}

export async function startQuantize(exePath: string, args: string[]): Promise<void> {
  return invoke<void>("start_llama_quantize", { exePath, args });
}

export async function stopQuantize(): Promise<void> {
  return invoke<void>("stop_llama_quantize");
}

export async function downloadLlamaCppVulkan(): Promise<string> {
  return invoke<string>("download_llamacpp_vulkan");
}

export async function getBinDir(): Promise<string> {
  if (!isTauri()) return "%LOCALAPPDATA%\\Vise\\bin";
  return invoke<string>("get_bin_dir");
}

export async function getViseCliPath(): Promise<string | null> {
  if (!isTauri()) return snap()?.hardware?.tools?.viseCli ?? null;
  return invoke<string | null>("get_vise_cli_path");
}

export async function searchProjectText(
  rootPath: string,
  query: string,
  limit = 40
): Promise<WorkspaceSearchHit[]> {
  if (!isTauri()) return [];
  return invoke<WorkspaceSearchHit[]>("search_project_text", { rootPath, query, limit });
}

export async function sendNativeNotification(title: string, body: string): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke<void>("send_native_notification", { title, body });
  } catch {}
}

export async function mcpListTools(server: McpServerConfig): Promise<McpToolDescriptor[]> {
  if (!isTauri()) return [];
  return invoke<McpToolDescriptor[]>("mcp_list_tools", { server });
}

export async function mcpCallTool(
  server: McpServerConfig,
  toolName: string,
  argumentsObj: Record<string, unknown>
): Promise<ExternalMcpToolResult> {
  if (!isTauri()) {
    return { ok: false, text: "", error: "MCP requires native Vise.exe." };
  }
  return invoke<ExternalMcpToolResult>("mcp_call_tool", {
    server,
    toolName,
    arguments: argumentsObj,
  });
}

export async function requestAttention(): Promise<void> {
  if (!isTauri()) return;
  try {
    await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
  } catch {}
}

export async function subscribeEvents(handlers: {
  onServerLog: (line: string) => void;
  onServerExit: (code: string) => void;
  onServerTps: (tps: number) => void;
  onQuantizeLog: (line: string) => void;
  onQuantizeProgress: (ev: QuantizeProgressEvent) => void;
  onQuantizeExit: (ok: boolean) => void;
  onDownloadProgress: (ev: DownloadProgress) => void;
  onFileDrop: (paths: string[]) => void;
}): Promise<() => void> {
  if (!isTauri()) return () => {};
  const unlisteners: UnlistenFn[] = [];
  unlisteners.push(await listen<string>("server-log", (e) => handlers.onServerLog(e.payload)));
  unlisteners.push(await listen<string>("server-exit", (e) => handlers.onServerExit(e.payload)));
  unlisteners.push(await listen<number>("server-tps", (e) => handlers.onServerTps(e.payload)));
  unlisteners.push(await listen<string>("quantize-log", (e) => handlers.onQuantizeLog(e.payload)));
  unlisteners.push(
    await listen<QuantizeProgressEvent>("quantize-progress", (e) => handlers.onQuantizeProgress(e.payload))
  );
  unlisteners.push(await listen<boolean>("quantize-exit", (e) => handlers.onQuantizeExit(e.payload)));
  unlisteners.push(
    await listen<DownloadProgress>("download-progress", (e) => handlers.onDownloadProgress(e.payload))
  );
  unlisteners.push(
    await getCurrentWindow().onDragDropEvent((e) => {
      if (e.payload.type === "drop") handlers.onFileDrop(e.payload.paths);
    })
  );
  return () => {
    for (const u of unlisteners) u();
  };
}

export const windowControls = {
  minimize: () => (isTauri() ? getCurrentWindow().minimize() : Promise.resolve()),
  toggleMaximize: () => (isTauri() ? getCurrentWindow().toggleMaximize() : Promise.resolve()),
  close: () => (isTauri() ? getCurrentWindow().close() : Promise.resolve()),
};
