import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatView } from "./components/ChatView";
import { CommandPalette, type PaletteAction } from "./components/CommandPalette";
import { FileDrawer } from "./components/FileDrawer";
import {
  IconChevronLeft,
  IconChevronRight,
  IconCloseX,
  IconGauge,
  IconPanelRight,
  IconSearch,
  IconSidebar,
  IconViseMark,
  IconWinMax,
  IconWinMin,
} from "./components/Icons";
import { ModelsView } from "./components/ModelsView";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { SqueezerView } from "./components/SqueezerView";
import {
  applyWorkspaceChange,
  checkHealthUrl,
  discoverLocalModels,
  downloadLlamaCppVulkan,
  fetchHardware,
  fetchLlmfitRecommendations,
  fetchTelemetry,
  getBinDir,
  getViseCliPath,
  inspectGguf,
  isTauri,
  listEngineModels,
  listOllamaModels,
  listProjectFiles,
  loadChats,
  loadSettings,
  magnitudeLoadModel,
  magnitudeSyncAndList,
  mcpCallTool,
  mcpListTools,
  openProjectFolder,
  pickAnyFile,
  pickAttachment,
  pickExeFile,
  pickGgufFile,
  pickProjectFolder,
  previewWorkspaceChange,
  proxyChatStream,
  readProjectFile,
  requestAttention,
  runBenchmark,
  runFitParams,
  saveBatScript,
  saveChats,
  saveGgufFile,
  saveSettings,
  searchProjectText,
  sendNativeNotification,
  snap,
  startQuantize,
  startServer,
  stopQuantize,
  stopServer,
  subscribeEvents,
  windowControls,
} from "./ipc";
import {
  AGENT_MODE_META,
  applyPreset,
  autoClampConfig,
  buildMcpConfigJson,
  buildServerArgs,
  DEFAULT_SYSTEM_PROMPT,
  defaultConfigForModel,
  ENGINE_META,
  estimateMemory,
  formatBatScript,
  formatConversationMarkdown,
  formatQuantizeArgs,
  inferGpuBandwidthGbps,
  makeId,
  PRESET_META,
  REFERENCE_CATALOG,
  resolveEngineBaseUrl,
  resolveEngineHealthUrl,
  resolveEnginePort,
  type AgentMode,
  type Backend,
  type BenchResult,
  type ChatAttachment,
  type ChatMessage,
  type ChatProject,
  type ChatThread,
  type DownloadProgress,
  type EngineKind,
  type FitParamsResult,
  type HardwareInfo,
  type LaunchConfig,
  type LlmfitRecommendation,
  type MagnitudeModelEntry,
  type McpServerConfig,
  type McpToolDescriptor,
  type ModelSpec,
  type PendingToolApproval,
  type TelemetrySample,
  type ThemeMode,
  type ToolCallRecord,
  type UserSettings,
  type ViewId,
} from "./types";

interface Toast {
  text: string;
  isError: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

const DEFAULT_SETTINGS: UserSettings = {
  activeEngine: "llamacpp",
  llamaServerPath: null,
  llamaBenchPath: null,
  llamaFitParamsPath: null,
  llamaQuantizePath: null,
  llmfitPath: null,
  basaltPath: null,
  magnitudePath: null,
  ollamaPath: null,
  remoteBaseUrl: null,
  remoteApiKey: null,
  remoteModelId: null,
  extraModelDirs: [],
  theme: "dark",
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  temperature: 0.3,
  maxTokens: 2048,
  port: 8080,
  notifyOnServerReady: true,
  agentToolsEnabled: false,
  agentMode: "ask",
  mcpServers: [],
};

function makeEmptyChat(modelId: string | null = null): ChatThread {
  const now = Date.now();
  return {
    id: makeId("chat"),
    title: "New Conversation",
    createdAt: now,
    updatedAt: now,
    modelId,
    messages: [],
  };
}

function makeDefaultProject(): ChatProject {
  return {
    id: makeId("proj"),
    name: "General",
    collapsed: false,
    showAll: false,
    chats: [makeEmptyChat()],
  };
}

export default function App() {
  const initSnap = snap();

  const [settings, setSettings] = useState<UserSettings>({
    ...DEFAULT_SETTINGS,
    theme: initSnap?.theme ?? "dark",
  });
  const theme: ThemeMode = settings.theme ?? "dark";
  const [view, setView] = useState<ViewId>(initSnap?.view ?? "chat");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [fileDrawerOpen, setFileDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [viseCliPath, setViseCliPath] = useState<string | null>(initSnap?.hardware?.tools?.viseCli ?? null);
  const [externalTools, setExternalTools] = useState<Array<{ server: McpServerConfig; tool: McpToolDescriptor }>>([]);

  // Projects & chats
  const initialProjects = useMemo<ChatProject[]>(() => {
    if (initSnap?.projects && initSnap.projects.length > 0) return initSnap.projects;
    return [makeDefaultProject()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [projects, setProjects] = useState<ChatProject[]>(initialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(
    initSnap?.activeProjectId ?? initialProjects[0].id
  );
  const [activeChatId, setActiveChatId] = useState<string>(
    initSnap?.activeChatId ?? initialProjects[0].chats[0].id
  );
  const [historyStack, setHistoryStack] = useState<Array<{ projectId: string; chatId: string }>>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  // Hardware & Telemetry
  const [hardware, setHardware] = useState<HardwareInfo | null>(initSnap?.hardware ?? null);
  const [hwLoading, setHwLoading] = useState(!initSnap?.hardware);
  const [telemetry, setTelemetry] = useState<TelemetrySample[]>(initSnap?.telemetry ?? []);
  const [binDir, setBinDir] = useState("%LOCALAPPDATA%\\Vise\\bin");

  // Models
  const [localModels, setLocalModels] = useState<ModelSpec[]>(initSnap?.localModels ?? []);
  const [extraModels, setExtraModels] = useState<ModelSpec[]>([]);
  const mainLocalModels = useMemo(() => localModels.filter((m) => !m.isDrafter), [localModels]);
  const drafterModels = useMemo(() => localModels.filter((m) => m.isDrafter), [localModels]);
  const allModels = useMemo(
    () => [...mainLocalModels, ...extraModels, ...REFERENCE_CATALOG],
    [mainLocalModels, extraModels]
  );
  const [selectedModel, setSelectedModel] = useState<ModelSpec>(() => {
    const pool = [...(initSnap?.localModels ?? []), ...REFERENCE_CATALOG];
    if (initSnap?.selectedModelId) {
      const found = pool.find((m) => m.id === initSnap.selectedModelId);
      if (found) return found;
    }
    return pool[0];
  });
  const [config, setConfig] = useState<LaunchConfig>(() =>
    defaultConfigForModel(selectedModel, "Vulkan", 8, DEFAULT_SETTINGS.port, "fast")
  );

  // llmfit
  const [llmfitModels, setLlmfitModels] = useState<LlmfitRecommendation[]>(initSnap?.llmfit?.models ?? []);
  const [llmfitLoading, setLlmfitLoading] = useState(false);
  const [llmfitError, setLlmfitError] = useState<string | null>(null);

  // Server & Streaming
  const [serverRunning, setServerRunning] = useState(Boolean(initSnap?.serverRunning));
  const [serverStarting, setServerStarting] = useState(false);
  const [serverStartElapsedSec, setServerStartElapsedSec] = useState(0);
  const [serverLogs, setServerLogs] = useState<string[]>(initSnap?.logs ?? []);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [magnitudeModels, setMagnitudeModels] = useState<MagnitudeModelEntry[]>([]);
  const [magnitudeLoadingId, setMagnitudeLoadingId] = useState<string | null>(null);
  const magnitudeAutoLoadedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const serverStartGenRef = useRef(0);
  const serverProcessAliveRef = useRef(false);
  const serverRunningRef = useRef(Boolean(initSnap?.serverRunning));
  const serverStartingRef = useRef(false);
  const stoppingByUserRef = useRef(false);
  const viewRef = useRef<ViewId>(initSnap?.view ?? "chat");
  const healthFailStreakRef = useRef(0);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [draftsByChat, setDraftsByChat] = useState<Record<string, string>>({});
  const [pendingApproval, setPendingApproval] = useState<PendingToolApproval | null>(null);
  const approvalResolverRef = useRef<((allow: boolean) => void) | null>(null);

  useEffect(() => { serverRunningRef.current = serverRunning; }, [serverRunning]);
  useEffect(() => { serverStartingRef.current = serverStarting; }, [serverStarting]);
  useEffect(() => { viewRef.current = view; }, [view]);

  useEffect(() => {
    const clearTitle = () => { document.title = "Vise"; };
    window.addEventListener("focus", clearTitle);
    return () => window.removeEventListener("focus", clearTitle);
  }, []);

  // Fit-params & Bench
  const [fitBusy, setFitBusy] = useState(false);
  const [fitResult, setFitResult] = useState<FitParamsResult | null>(null);
  const [benchBusy, setBenchBusy] = useState(false);
  const [benchResults, setBenchResults] = useState<BenchResult[]>(initSnap?.benchResults ?? []);

  // Quantize Press
  const [pressInput, setPressInput] = useState<string | null>(null);
  const [pressOutput, setPressOutput] = useState<string | null>(null);
  const [pressImatrix, setPressImatrix] = useState<string | null>(null);
  const [pressQuant, setPressQuant] = useState("IQ4_XS");
  const [pressRunning, setPressRunning] = useState(false);
  const [pressPct, setPressPct] = useState(0);
  const [pressLabel, setPressLabel] = useState("");
  const [pressLogs, setPressLogs] = useState<string[]>([]);

  // Downloads & Toast
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | null>(null);
  const loadedChatsRef = useRef(false);

  const showToast = useCallback(
    (text: string, isError = false, action?: { label: string; onClick: () => void }, durationMs = 4500) => {
      setToast({
        text,
        isError,
        actionLabel: action?.label,
        onAction: action?.onClick,
      });
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      if (!isError) {
        toastTimer.current = window.setTimeout(() => setToast(null), durationMs);
      }
    },
    []
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const activeEngine: EngineKind = settings.activeEngine ?? "llamacpp";
  const engineMeta = ENGINE_META[activeEngine];
  const effectivePort = resolveEnginePort(activeEngine, config.port);
  const activeBaseUrl = resolveEngineBaseUrl(activeEngine, config.port, settings.remoteBaseUrl);
  const activeHealthUrl = resolveEngineHealthUrl(activeEngine, config.port, settings.remoteBaseUrl);

  const resolvedPaths = useMemo(
    () => ({
      llamaServer: settings.llamaServerPath ?? hardware?.tools.llamaServer ?? null,
      llamaBench: settings.llamaBenchPath ?? hardware?.tools.llamaBench ?? null,
      llamaFitParams: settings.llamaFitParamsPath ?? hardware?.tools.llamaFitParams ?? null,
      llamaQuantize: settings.llamaQuantizePath ?? hardware?.tools.llamaQuantize ?? null,
      llmfit: settings.llmfitPath ?? hardware?.tools.llmfit ?? null,
      basalt: settings.basaltPath ?? hardware?.tools.basalt ?? null,
      magnitude: settings.magnitudePath ?? hardware?.tools.magnitude ?? null,
      ollama: settings.ollamaPath ?? hardware?.tools.ollama ?? null,
    }),
    [settings, hardware]
  );

  const gpuBw = hardware?.gpuBandwidthGbps ?? (hardware?.gpus[0] ? inferGpuBandwidthGbps(hardware.gpus[0].name) : null);
  const vramTotal = hardware?.gpus[0]?.vramGb ?? 0;
  const ramTotal = hardware?.ramTotalGb ?? 0;
  const latestTel = telemetry[telemetry.length - 1] ?? null;
  const llamaRamGb = latestTel?.llamaRamGb ?? 0;
  const pagefileAvailGb = latestTel?.pagefileAvailableGb ?? 0;
  // Use OS RAM excluding any running llama-server.exe working set so Squeezer never double-counts the model.
  const liveOsRamGb = latestTel
    ? typeof latestTel.osRamUsedGb === "number"
      ? Math.max(0.5, latestTel.osRamUsedGb)
      : Math.max(0.5, latestTel.ramUsedGb - llamaRamGb)
    : hardware
      ? Math.max(0.5, hardware.ramTotalGb - hardware.ramAvailableGb)
      : null;
  const liveVramGb = typeof latestTel?.vramUsedGb === "number" ? latestTel.vramUsedGb : null;
  const memCtx = useMemo(
    () => ({ llamaRamGb, pagefileAvailGb }),
    [llamaRamGb, pagefileAvailGb]
  );
  const effectiveConfig = useMemo(
    () => (liveOsRamGb !== null ? { ...config, osRamReserveGb: liveOsRamGb } : config),
    [config, liveOsRamGb]
  );
  const plan = useMemo(
    () => estimateMemory(selectedModel, effectiveConfig, vramTotal, ramTotal, gpuBw, memCtx),
    [selectedModel, effectiveConfig, vramTotal, ramTotal, gpuBw, memCtx]
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );
  const activeChat = useMemo(
    () => activeProject.chats.find((c) => c.id === activeChatId) ?? activeProject.chats[0] ?? makeEmptyChat(),
    [activeProject, activeChatId]
  );

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      void saveSettings(next).catch(() => {});
      if (patch.port !== undefined) {
        setConfig((c) => ({ ...c, port: patch.port! }));
      }
      return next;
    });
  }, []);

  const refreshHardware = useCallback(async () => {
    setHwLoading(true);
    try {
      const info = await fetchHardware();
      setHardware(info);
      if (info.gpus.length > 0) {
        setConfig((prev) => ({
          ...prev,
          backend: info.gpus[0].recommendedBackend as Backend,
          threads: info.physicalCores,
          threadsBatch: info.physicalCores,
        }));
      }
      return info;
    } catch (e) {
      showToast(String(e), true);
      return null;
    } finally {
      setHwLoading(false);
    }
  }, [showToast]);

  const refreshLocal = useCallback(async (dirsOverride?: string[]) => {
    try {
      const found = await discoverLocalModels(dirsOverride ?? settings.extraModelDirs);
      setLocalModels(found);
      const nonDraft = found.filter((m) => !m.isDrafter);
      if (nonDraft.length > 0) {
        setSelectedModel((prev) => {
          if (prev.filePath) return prev;
          const qwen8 = nonDraft.find((m) => m.name.toLowerCase().includes("qwen3-8b")) ?? nonDraft[0];
          setConfig((c) => defaultConfigForModel(qwen8, c.backend, c.threads, c.port, c.preset));
          return qwen8;
        });
      }
    } catch {
      // Ignore outside Tauri
    }
  }, [settings.extraModelDirs]);

  const refreshLlmfit = useCallback(
    async (explicit?: string | null) => {
      setLlmfitLoading(true);
      setLlmfitError(null);
      try {
        const res = await fetchLlmfitRecommendations(explicit ?? resolvedPaths.llmfit, 60);
        setLlmfitModels(res.models ?? []);
      } catch (e) {
        setLlmfitError(String(e));
      } finally {
        setLlmfitLoading(false);
      }
    },
    [resolvedPaths.llmfit]
  );

  // Initial load from native backend
  useEffect(() => {
    if (initSnap) return;
    void (async () => {
      const saved = await loadSettings();
      if (saved) {
        setSettings({ ...DEFAULT_SETTINGS, ...saved, theme: saved.theme ?? "dark" });
        setConfig((c) => ({ ...c, port: saved.port || 8080 }));
      }
      const savedChats = await loadChats();
      if (savedChats.length > 0) {
        setProjects(savedChats);
        setActiveProjectId(savedChats[0].id);
        setActiveChatId(savedChats[0].chats[0]?.id ?? "");
      }
      loadedChatsRef.current = true;
      setBinDir(await getBinDir());
      setViseCliPath(await getViseCliPath());
      const info = await refreshHardware();
      if (info?.tools?.viseCli) setViseCliPath(info.tools.viseCli);
      await refreshLocal(saved?.extraModelDirs ?? []);
      if (saved?.llmfitPath || info?.tools.llmfit) {
        void refreshLlmfit(saved?.llmfitPath ?? info?.tools.llmfit ?? null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const agentMode: AgentMode =
    settings.agentMode ?? (settings.agentToolsEnabled ? "review" : "ask");

  // Load tools from enabled external MCP servers whenever agent tools are active.
  useEffect(() => {
    const enabled = (settings.mcpServers ?? []).filter((s) => s.enabled && s.command.trim());
    if (agentMode === "ask" || enabled.length === 0) {
      setExternalTools([]);
      return;
    }
    let alive = true;
    void Promise.all(
      enabled.map(async (server) => {
        try {
          const list = await mcpListTools(server);
          return list.map((tool) => ({ server, tool }));
        } catch {
          return [];
        }
      })
    ).then((groups) => {
      if (alive) setExternalTools(groups.flat());
    });
    return () => { alive = false; };
  }, [agentMode, settings.mcpServers]);

  // Helper to announce server readiness (in-app toast + taskbar flash + title + Windows notification/chime).
  const announceServerReady = useCallback(
    (label: string, port: number, elapsedSec?: number) => {
      const durText = typeof elapsedSec === "number" && elapsedSec > 0 ? ` in ${elapsedSec.toFixed(1)}s` : "";
      const summary = `Server ready: ${label} on :${port}${durText}`;
      showToast(
        summary,
        false,
        viewRef.current !== "chat" ? { label: "Open Chat", onClick: () => setView("chat") } : undefined,
        8500
      );
      if (settings.notifyOnServerReady !== false) {
        if (!document.hasFocus()) {
          document.title = `Vise · Ready :${port}`;
          void requestAttention();
        }
        void sendNativeNotification("Vise Server Ready", `${label} is online on port ${port}${durText}.`);
      }
    },
    [settings.notifyOnServerReady, showToast]
  );

  const collectCandidateModelDirs = useCallback((): string[] => {
    const set = new Set<string>();
    for (const d of settings.extraModelDirs ?? []) {
      const t = d.trim();
      if (t) set.add(t);
    }
    for (const m of localModels) {
      if (!m.filePath) continue;
      const parts = m.filePath.split(/[\\/]/);
      if (parts.length > 1) {
        parts.pop();
        const dir = parts.join("\\");
        if (dir) set.add(dir);
      }
    }
    return [...set];
  }, [settings.extraModelDirs, localModels]);

  const loadMagnitudeModelById = useCallback(
    async (modelId: string, label?: string, ctxOverride?: number) => {
      const exe = resolvedPaths.magnitude;
      if (!exe) return false;
      setMagnitudeLoadingId(modelId);
      showToast(`Loading ${label ?? modelId} in Magnitude...`, false, undefined, 10000);
      try {
        await magnitudeLoadModel(exe, modelId, ctxOverride ?? config.ctxSize);
        updateSettings({ remoteModelId: modelId });
        const refreshed = await magnitudeSyncAndList(exe, collectCandidateModelDirs());
        setMagnitudeModels(refreshed);
        announceServerReady(label ?? modelId, effectivePort);
        return true;
      } catch (e) {
        showToast(`Magnitude load failed: ${String(e)}`, true);
        return false;
      } finally {
        setMagnitudeLoadingId(null);
      }
    },
    [resolvedPaths.magnitude, config.ctxSize, collectCandidateModelDirs, updateSettings, announceServerReady, effectivePort, showToast]
  );

  const syncMagnitudeModels = useCallback(
    async (autoLoadIfEmpty = false): Promise<MagnitudeModelEntry[]> => {
      const exe = resolvedPaths.magnitude;
      if (!exe) return [];
      try {
        const list = await magnitudeSyncAndList(exe, collectCandidateModelDirs());
        setMagnitudeModels(list);
        const runnable = list.filter((m) => m.supported);
        const alreadyLoaded = runnable.find((m) => m.loaded);
        if (alreadyLoaded) {
          if (settings.remoteModelId !== alreadyLoaded.modelId) {
            updateSettings({ remoteModelId: alreadyLoaded.modelId });
          }
          return list;
        }
        if (runnable.length > 0 && autoLoadIfEmpty) {
          const normSel = selectedModel.name.toLowerCase().replace(/[^a-z0-9]/g, "");
          const match =
            runnable.find((m) => m.displayName.toLowerCase().replace(/[^a-z0-9]/g, "").includes(normSel)) ??
            runnable.find((m) => m.modelId.toLowerCase().replace(/[^a-z0-9]/g, "").includes(normSel)) ??
            runnable[0];
          magnitudeAutoLoadedRef.current = true;
          await loadMagnitudeModelById(match.modelId, match.displayName, config.ctxSize);
        } else if (runnable.length > 0 && !settings.remoteModelId) {
          updateSettings({ remoteModelId: runnable[0].modelId });
        }
        return list;
      } catch (e) {
        showToast(`Magnitude model scan failed: ${String(e)}`, true);
        return [];
      }
    },
    [resolvedPaths.magnitude, collectCandidateModelDirs, settings.remoteModelId, selectedModel.name, updateSettings, loadMagnitudeModelById, config.ctxSize, showToast]
  );

  // Passive background health check across the active engine (llama.cpp, Basalt, Magnitude, Ollama, etc.).
  useEffect(() => {
    if (initSnap) return;
    let alive = true;
    const id = window.setInterval(() => {
      if (serverStartingRef.current) return;
      void checkHealthUrl(activeHealthUrl, settings.remoteApiKey).then((ok) => {
        if (!alive || serverStartingRef.current) return;
        if (ok) {
          healthFailStreakRef.current = 0;
          if (!serverRunningRef.current) {
            setServerRunning(true);
            if (activeEngine === "magnitude") {
              void syncMagnitudeModels(!magnitudeAutoLoadedRef.current);
            } else if (!engineMeta.managedBinary) {
              void listEngineModels(activeBaseUrl, settings.remoteApiKey)
                .then((ids) => {
                  if (ids.length > 0 && !settings.remoteModelId) {
                    updateSettings({ remoteModelId: ids[0] });
                  }
                })
                .catch(() => {});
              announceServerReady(engineMeta.label, effectivePort);
            } else {
              announceServerReady(
                activeEngine === "llamacpp" ? selectedModel.name : engineMeta.label,
                effectivePort
              );
            }
          }
        } else if (serverRunningRef.current) {
          healthFailStreakRef.current += 1;
          if (healthFailStreakRef.current >= 2) {
            setServerRunning(false);
            magnitudeAutoLoadedRef.current = false;
            healthFailStreakRef.current = 0;
          }
        }
      });
    }, 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [initSnap, activeHealthUrl, activeBaseUrl, settings.remoteApiKey, settings.remoteModelId, activeEngine, engineMeta.label, engineMeta.managedBinary, effectivePort, selectedModel.name, announceServerReady, syncMagnitudeModels, updateSettings]);

  // Persist chats whenever updated
  useEffect(() => {
    if (initSnap || !loadedChatsRef.current) return;
    const t = window.setTimeout(() => {
      void saveChats(projects).catch(() => {});
    }, 300);
    return () => window.clearTimeout(t);
  }, [projects, initSnap]);

  // Live 1.5s telemetry
  useEffect(() => {
    if (initSnap) return;
    let alive = true;
    const tick = async () => {
      try {
        const s = await fetchTelemetry();
        if (alive) setTelemetry((prev) => [...prev.slice(-39), s]);
      } catch {}
    };
    void tick();
    const id = window.setInterval(() => void tick(), 1500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [initSnap]);

  // Open GGUF helper
  const handleOpenGgufPath = useCallback(
    async (path: string) => {
      try {
        const spec = await inspectGguf(path);
        setLocalModels((prev) => [spec, ...prev.filter((m) => m.id !== spec.id)]);
        setSelectedModel(spec);
        if (spec.format === "basalt") {
          updateSettings({ activeEngine: "basalt" });
        }
        setConfig((c) => defaultConfigForModel(spec, c.backend, hardware?.physicalCores ?? c.threads, c.port, c.preset));
        showToast(`Loaded ${spec.format === "basalt" ? "Basalt model" : "GGUF"}: ${spec.name} (${spec.sizeGb.toFixed(2)} GB)`);
      } catch (e) {
        showToast(`Could not load model: ${String(e)}`, true);
      }
    },
    [hardware?.physicalCores, showToast, updateSettings]
  );

  // Tauri events
  useEffect(() => {
    let cleanup = () => {};
    void subscribeEvents({
      onServerLog: (line) => setServerLogs((prev) => [...prev.slice(-399), line]),
      onServerExit: (code) => {
        const intentional = stoppingByUserRef.current;
        stoppingByUserRef.current = false;
        serverProcessAliveRef.current = false;
        serverStartGenRef.current += 1;
        setServerRunning(false);
        setServerStarting(false);
        setServerStartElapsedSec(0);
        if (!intentional) {
          showToast(`llama-server exited (${code})`, !code.includes("0"));
        }
      },
      onServerTps: () => {},
      onQuantizeLog: (line) => setPressLogs((prev) => [...prev.slice(-299), line]),
      onQuantizeProgress: (ev) => {
        setPressPct(ev.pct);
        setPressLabel(`${ev.current} / ${ev.total} (${ev.pct.toFixed(0)}%)`);
      },
      onQuantizeExit: (ok) => {
        setPressRunning(false);
        showToast(ok ? "Quantization finished." : "llama-quantize failed.", !ok);
      },
      onDownloadProgress: (ev) => {
        setDownloadProgress(ev);
        if (ev.done) {
          setDownloading(false);
          if (ev.installedDir) {
            showToast(`llama.cpp updated in ${ev.installedDir}`);
            void refreshHardware();
          }
        }
      },
      onFileDrop: (paths) => {
        const modelFile = paths.find((p) => {
          const l = p.toLowerCase();
          return l.endsWith(".gguf") || l.endsWith(".basalt");
        });
        if (modelFile) void handleOpenGgufPath(modelFile);
      },
    }).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup();
  }, [handleOpenGgufPath, refreshHardware, showToast]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (searchOpen) setSearchOpen(false);
        else if (toast) setToast(null);
        return;
      }
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        setFileDrawerOpen((v) => !v);
      } else if (e.key === "1") { e.preventDefault(); setView("chat"); }
      else if (e.key === "2") { e.preventDefault(); setView("squeezer"); }
      else if (e.key === "3") { e.preventDefault(); setView("models"); }
      else if (e.key === "4") { e.preventDefault(); setView("settings"); }
      else if (e.key.toLowerCase() === "n") { e.preventDefault(); handleNewChat(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Project / chat helpers
  const navigateChat = (projectId: string, chatId: string) => {
    setActiveProjectId(projectId);
    setActiveChatId(chatId);
    setView("chat");
    setHistoryStack((prev) => {
      const next = [...prev.slice(0, historyIdx + 1), { projectId, chatId }];
      setHistoryIdx(next.length - 1);
      return next;
    });
  };

  const handleNewChat = (projectId?: string) => {
    const targetPid = projectId ?? activeProjectId;
    const chat = makeEmptyChat(selectedModel.id);
    setProjects((prev) =>
      prev.map((p) => (p.id === targetPid ? { ...p, collapsed: false, chats: [chat, ...p.chats] } : p))
    );
    navigateChat(targetPid, chat.id);
  };

  const handleAddProjectFolder = async () => {
    const folder = await pickProjectFolder();
    if (!folder) return;
    const norm = folder.replace(/[\\/]+$/, "");
    const existing = projects.find(
      (p) => p.rootPath && p.rootPath.replace(/[\\/]+$/, "").toLowerCase() === norm.toLowerCase()
    );
    if (existing) {
      const targetChat = existing.chats[0]?.id;
      if (targetChat) navigateChat(existing.id, targetChat);
      else handleNewChat(existing.id);
      showToast(`Opened project: ${existing.name}`);
      return;
    }
    const name = norm.split(/[\\/]/).filter(Boolean).pop() ?? "Project";
    const chat = makeEmptyChat(selectedModel.id);
    const proj: ChatProject = {
      id: makeId("proj"),
      name,
      rootPath: norm,
      collapsed: false,
      showAll: false,
      chats: [chat],
    };
    setProjects((prev) => [proj, ...prev]);
    navigateChat(proj.id, chat.id);
    showToast(`Added folder project: ${name}`);
  };

  const handleOpenOrLinkFolder = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    if (target.rootPath) {
      try {
        await openProjectFolder(target.rootPath);
      } catch (e) {
        showToast(String(e), true);
      }
      return;
    }
    const folder = await pickProjectFolder();
    if (!folder) return;
    const norm = folder.replace(/[\\/]+$/, "");
    const name = norm.split(/[\\/]/).filter(Boolean).pop() ?? target.name;
    setProjects((prev) =>
      prev.map((p) => (p.id === projectId ? { ...p, name, rootPath: norm } : p))
    );
    showToast(`Linked folder: ${name}`);
  };

  const handleSearchProjectFiles = useCallback(
    async (query: string) => {
      if (!activeProject.rootPath) return [];
      return listProjectFiles(activeProject.rootPath, query);
    },
    [activeProject.rootPath]
  );

  const handleAttachProjectFile = useCallback(
    async (fullPath: string) => {
      if (!activeProject.rootPath) return;
      try {
        const att = await readProjectFile(activeProject.rootPath, fullPath);
        setAttachments((prev) => [...prev.filter((x) => x.path !== att.path), att]);
      } catch (e) {
        showToast(String(e), true);
      }
    },
    [activeProject.rootPath, showToast]
  );

  const handleDeleteChat = (projectId: string, chatId: string) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const nextChats = p.chats.filter((c) => c.id !== chatId);
        const ensured = nextChats.length > 0 ? nextChats : [makeEmptyChat(selectedModel.id)];
        if (projectId === activeProjectId && chatId === activeChatId) {
          setActiveChatId(ensured[0].id);
        }
        return { ...p, chats: ensured };
      })
    );
  };

  const handleSelectModel = (m: ModelSpec, switchToChat = false) => {
    if (!allModels.some((x) => x.id === m.id)) {
      setExtraModels((prev) => [m, ...prev]);
    }
    setSelectedModel(m);
    setConfig((c) => defaultConfigForModel(m, c.backend, hardware?.physicalCores ?? c.threads, c.port, c.preset));
    setFitResult(null);
    if (switchToChat) setView("chat");
  };

  const handleReadProjectFileSafe = useCallback(
    async (fullPath: string) => {
      if (!activeProject.rootPath) return null;
      try {
        return await readProjectFile(activeProject.rootPath, fullPath);
      } catch (e) {
        showToast(String(e), true);
        return null;
      }
    },
    [activeProject.rootPath, showToast]
  );

  const handleFetchEngineModels = useCallback(async (): Promise<string[]> => {
    if (activeEngine === "magnitude") {
      const list = await syncMagnitudeModels(false);
      return list.filter((m) => m.supported).map((m) => m.modelId);
    }
    const ids = await listEngineModels(activeBaseUrl, settings.remoteApiKey).catch(() => [] as string[]);
    if (ids.length === 0 && activeEngine === "ollama") {
      return listOllamaModels(resolvedPaths.ollama);
    }
    return ids;
  }, [activeEngine, activeBaseUrl, settings.remoteApiKey, syncMagnitudeModels, resolvedPaths.ollama]);

  const handleStartServer = async () => {
    if (!engineMeta.managedBinary) {
      const ok = await checkHealthUrl(activeHealthUrl, settings.remoteApiKey);
      setServerRunning(ok);
      if (ok) {
        try {
          const ids = await listEngineModels(activeBaseUrl, settings.remoteApiKey);
          if (ids.length > 0 && !settings.remoteModelId) {
            updateSettings({ remoteModelId: ids[0] });
          }
          showToast(`Connected to ${engineMeta.label} (${ids.length} model${ids.length === 1 ? "" : "s"}).`);
        } catch {
          showToast(`Connected to ${engineMeta.label}.`);
        }
      } else {
        showToast(`Could not reach ${engineMeta.label} at ${activeBaseUrl}.`, true);
      }
      return;
    }

    let exe = "";
    let args: string[] = [];
    let envVars: Array<[string, string]> | undefined;
    let readyLabel = selectedModel.name;

    if (activeEngine === "basalt") {
      if (!resolvedPaths.basalt) {
        showToast("basalt.exe not found. Set its path in Settings -> Inference Engine.", true);
        setView("settings");
        return;
      }
      if (!selectedModel.filePath || !selectedModel.filePath.toLowerCase().endsWith(".basalt")) {
        showToast("Select a .basalt model file for Basalt.", true);
        return;
      }
      exe = resolvedPaths.basalt;
      args = ["serve", selectedModel.filePath, "--host", "127.0.0.1", "--port", String(effectivePort)];
      readyLabel = `Basalt (${selectedModel.name})`;
    } else if (activeEngine === "magnitude") {
      if (!resolvedPaths.magnitude) {
        showToast("magnitude.exe not found. Install Magnitude or set its path in Settings.", true);
        setView("settings");
        return;
      }
      exe = resolvedPaths.magnitude;
      args = ["serve"];
      envVars = [["MAGNITUDE_PORT", String(effectivePort)]];
      readyLabel = "Magnitude";
    } else {
      if (!resolvedPaths.llamaServer) {
        showToast("llama-server.exe not found. Check Settings -> Inference Engine.", true);
        setView("settings");
        return;
      }
      if (!selectedModel.filePath) {
        showToast("Pick a local .gguf file to launch llama-server.", true);
        return;
      }
      exe = resolvedPaths.llamaServer;
      args = buildServerArgs(selectedModel, config);
    }

    const gen = ++serverStartGenRef.current;
    const startedAt = performance.now();
    stoppingByUserRef.current = false;
    serverProcessAliveRef.current = true;
    setServerLogs([]);
    setServerStarting(true);
    setServerStartElapsedSec(0);
    const tickId = window.setInterval(() => {
      setServerStartElapsedSec(Math.floor((performance.now() - startedAt) / 1000));
    }, 500);
    try {
      await startServer(exe, args, envVars);
      // Poll /health up to 180s (covers large MoE cold loads such as Qwen4-35B ~69s).
      for (let i = 0; i < 360; i++) {
        await new Promise((r) => setTimeout(r, 500));
        if (serverStartGenRef.current !== gen || !serverProcessAliveRef.current) {
          return;
        }
        if (await checkHealthUrl(activeHealthUrl, settings.remoteApiKey)) {
          if (serverStartGenRef.current !== gen) return;
          const elapsedSec = (performance.now() - startedAt) / 1000;
          setServerRunning(true);
          setServerStarting(false);
          setServerStartElapsedSec(0);
          if (activeEngine === "magnitude") {
            const list = await syncMagnitudeModels(true);
            const runnable = list.filter((m) => m.supported);
            if (runnable.length === 0) {
              showToast(
                "Magnitude is online, but no supported GGUF model was found in your folders.",
                false,
                undefined,
                9000
              );
            }
            return;
          }
          announceServerReady(readyLabel, effectivePort, elapsedSec);
          return;
        }
      }
      if (serverStartGenRef.current === gen) {
        setServerStarting(false);
        setServerStartElapsedSec(0);
        showToast("Server is still warming up. Watching health in the background.", false);
      }
    } catch (e) {
      if (serverStartGenRef.current === gen) {
        serverProcessAliveRef.current = false;
        setServerStarting(false);
        setServerStartElapsedSec(0);
        showToast(String(e), true);
      }
    } finally {
      window.clearInterval(tickId);
    }
  };

  const handleStopServer = async () => {
    try {
      stoppingByUserRef.current = true;
      serverStartGenRef.current += 1;
      serverProcessAliveRef.current = false;
      approvalResolverRef.current?.(false);
      abortRef.current?.abort();
      await stopServer();
      setServerRunning(false);
      setServerStarting(false);
      setServerStartElapsedSec(0);
      showToast("Server stopped.");
    } catch (e) {
      stoppingByUserRef.current = false;
      showToast(String(e), true);
    }
  };

  const appendMessage = (projectId: string, chatId: string, msg: ChatMessage, titleIfEmpty?: string) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        return {
          ...p,
          chats: p.chats.map((c) => {
            if (c.id !== chatId) return c;
            const nextTitle =
              c.messages.length === 0 && titleIfEmpty
                ? titleIfEmpty.slice(0, 44).trim()
                : c.title;
            return {
              ...c,
              title: nextTitle,
              updatedAt: Date.now(),
              messages: [...c.messages, msg],
            };
          }),
        };
      })
    );
  };

  const requestFileApproval = useCallback(
    (preview: {
      action: "write" | "edit" | "move";
      relPath: string;
      toRelPath?: string | null;
      added: number;
      removed: number;
      diffLines: string[];
    }): Promise<boolean> =>
      new Promise((resolve) => {
        const finish = (allow: boolean) => {
          approvalResolverRef.current = null;
          setPendingApproval(null);
          resolve(allow);
        };
        approvalResolverRef.current = finish;
        setPendingApproval({
          id: makeId("appr"),
          ...preview,
          onDecision: finish,
        });
      }),
    []
  );

  const buildActiveTools = useCallback(() => {
    const defs: Array<{ type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }> = [];
    if (agentMode === "ask") return defs;
    const allowWrite = agentMode === "review" || agentMode === "auto";
    if (activeProject.rootPath) {
      defs.push(
        {
          type: "function",
          function: {
            name: "list_files",
            description: "List files inside the linked project folder.",
            parameters: {
              type: "object",
              properties: { query: { type: "string", description: "Optional filename filter" } },
            },
          },
        },
        {
          type: "function",
          function: {
            name: "read_file",
            description: "Read a file inside the linked project folder.",
            parameters: {
              type: "object",
              properties: { path: { type: "string", description: "Relative or absolute path inside the project folder" } },
              required: ["path"],
            },
          },
        },
        {
          type: "function",
          function: {
            name: "search_text",
            description: "Case-insensitive text search across project files.",
            parameters: {
              type: "object",
              properties: { query: { type: "string", description: "Text to search for" } },
              required: ["query"],
            },
          },
        }
      );
      if (allowWrite) {
        defs.push(
          {
            type: "function",
            function: {
              name: "write_file",
              description: "Create or overwrite a file inside the linked project folder.",
              parameters: {
                type: "object",
                properties: {
                  path: { type: "string", description: "Relative path inside project folder" },
                  content: { type: "string", description: "Full file content" },
                },
                required: ["path", "content"],
              },
            },
          },
          {
            type: "function",
            function: {
              name: "edit_file",
              description: "Replace an exact text snippet inside an existing project file.",
              parameters: {
                type: "object",
                properties: {
                  path: { type: "string", description: "Relative path inside project folder" },
                  target: { type: "string", description: "Exact existing text to replace" },
                  replacement: { type: "string", description: "Replacement text" },
                },
                required: ["path", "target", "replacement"],
              },
            },
          },
          {
            type: "function",
            function: {
              name: "move_file",
              description: "Move or rename a file inside the linked project folder.",
              parameters: {
                type: "object",
                properties: {
                  from: { type: "string", description: "Source relative path" },
                  to: { type: "string", description: "Destination relative path" },
                },
                required: ["from", "to"],
              },
            },
          }
        );
      }
    }
    for (const entry of externalTools) {
      defs.push({
        type: "function",
        function: {
          name: `mcp__${entry.server.name.replace(/[^a-zA-Z0-9_]/g, "_")}__${entry.tool.name}`,
          description: entry.tool.description || `${entry.server.name}:${entry.tool.name}`,
          parameters: entry.tool.inputSchema ?? { type: "object", properties: {} },
        },
      });
    }
    return defs;
  }, [agentMode, activeProject.rootPath, externalTools]);

  const executeToolCall = useCallback(
    async (
      name: string,
      rawArgs: string
    ): Promise<{
      ok: boolean;
      output: string;
      action?: "write" | "edit" | "move";
      relPath?: string;
      toRelPath?: string | null;
      added?: number;
      removed?: number;
      diffLines?: string[];
      autoApplied?: boolean;
    }> => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = rawArgs.trim() ? JSON.parse(rawArgs) : {};
      } catch (e) {
        return { ok: false, output: `Invalid JSON arguments: ${String(e)}` };
      }
      if (name === "list_files" && activeProject.rootPath) {
        const rows = await listProjectFiles(
          activeProject.rootPath,
          typeof parsed.query === "string" ? parsed.query : undefined
        );
        return { ok: true, output: JSON.stringify(rows.slice(0, 50).map((r) => ({ path: r.relPath, bytes: r.bytes })), null, 2) };
      }
      if (name === "read_file" && activeProject.rootPath) {
        const rel = typeof parsed.path === "string" ? parsed.path : "";
        if (!rel) return { ok: false, output: "Missing path argument." };
        const full = /^[a-zA-Z]:[\\/]/.test(rel) ? rel : `${activeProject.rootPath}\\${rel.replace(/\//g, "\\")}`;
        try {
          const att = await readProjectFile(activeProject.rootPath, full);
          return { ok: true, output: att.content.slice(0, 12_000) };
        } catch (e) {
          return { ok: false, output: String(e) };
        }
      }
      if (name === "search_text" && activeProject.rootPath) {
        const q = typeof parsed.query === "string" ? parsed.query : "";
        const hits = await searchProjectText(activeProject.rootPath, q, 30);
        return { ok: true, output: JSON.stringify(hits, null, 2) };
      }
      if ((name === "write_file" || name === "edit_file" || name === "move_file") && activeProject.rootPath) {
        if (agentMode !== "review" && agentMode !== "auto") {
          return { ok: false, output: `File modifications are disabled in ${agentMode} mode.` };
        }
        const action: "write" | "edit" | "move" =
          name === "write_file" ? "write" : name === "edit_file" ? "edit" : "move";
        const pathArg =
          action === "move"
            ? typeof parsed.from === "string"
              ? parsed.from
              : typeof parsed.path === "string"
                ? parsed.path
                : ""
            : typeof parsed.path === "string"
              ? parsed.path
              : "";
        const contentArg = typeof parsed.content === "string" ? parsed.content : null;
        const targetArg = typeof parsed.target === "string" ? parsed.target : null;
        const replacementArg = typeof parsed.replacement === "string" ? parsed.replacement : null;
        const toArg =
          typeof parsed.to === "string"
            ? parsed.to
            : typeof parsed.destination === "string"
              ? parsed.destination
              : null;
        try {
          const preview = await previewWorkspaceChange({
            rootPath: activeProject.rootPath,
            action,
            path: pathArg,
            content: contentArg,
            target: targetArg,
            replacement: replacementArg,
            toPath: toArg,
          });
          const isAuto = agentMode === "auto";
          if (!isAuto) {
            const allowed = await requestFileApproval(preview);
            if (!allowed) {
              return {
                ok: false,
                output: `User denied ${action} on ${preview.relPath}.`,
                action: preview.action,
                relPath: preview.relPath,
                toRelPath: preview.toRelPath,
                added: preview.added,
                removed: preview.removed,
                diffLines: preview.diffLines,
              };
            }
          }
          const applied = await applyWorkspaceChange({
            rootPath: activeProject.rootPath,
            action,
            path: pathArg,
            content: contentArg,
            target: targetArg,
            replacement: replacementArg,
            toPath: toArg,
          });
          const summary =
            action === "move"
              ? `Moved ${applied.relPath} -> ${applied.toRelPath ?? ""}`
              : `Updated ${applied.relPath} (+${applied.added} -${applied.removed})`;
          return {
            ok: true,
            output: summary,
            action: applied.action,
            relPath: applied.relPath,
            toRelPath: applied.toRelPath,
            added: applied.added,
            removed: applied.removed,
            diffLines: applied.diffLines,
            autoApplied: isAuto,
          };
        } catch (e) {
          return { ok: false, output: String(e) };
        }
      }
      for (const entry of externalTools) {
        const fullName = `mcp__${entry.server.name.replace(/[^a-zA-Z0-9_]/g, "_")}__${entry.tool.name}`;
        if (name === fullName) {
          const res = await mcpCallTool(entry.server, entry.tool.name, parsed);
          return { ok: res.ok, output: res.ok ? res.text.slice(0, 12_000) : res.error ?? "MCP tool failed" };
        }
      }
      return { ok: false, output: `Unknown tool: ${name}` };
    },
    [activeProject.rootPath, externalTools, requestFileApproval, agentMode]
  );

  const streamCompletion = async (projectId: string, chatId: string, promptMessages: ChatMessage[]) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setStreamingText("");

    const started = performance.now();
    let firstTokenMs: number | null = null;
    let accum = "";
    let reasoningOpen = false;
    let serverTps: number | null = null;
    let completionTokens = 0;
    let rafHandle: number | null = null;
    const scheduleStreamText = () => {
      if (rafHandle !== null) return;
      rafHandle = window.requestAnimationFrame(() => {
        rafHandle = null;
        setStreamingText(accum);
      });
    };
    const flushStreamText = (text: string) => {
      if (rafHandle !== null) {
        window.cancelAnimationFrame(rafHandle);
        rafHandle = null;
      }
      setStreamingText(text);
    };
    const toolCallRecords: ToolCallRecord[] = [];
    const activeTools = buildActiveTools();

    try {
      const modeHint =
        agentMode === "plan"
          ? "\n\nMODE: PLAN. Use read-only tools to inspect the project and return a concise step-by-step plan. Do not modify files."
          : agentMode === "auto"
            ? "\n\nMODE: AUTO. Apply needed file edits directly using write_file, edit_file, or move_file inside the project folder, then summarize changes briefly."
            : agentMode === "review"
              ? "\n\nMODE: REVIEW. Use workspace tools to inspect and propose edits via write_file, edit_file, or move_file; the user approves each diff."
              : "";
      const sysText = `${settings.systemPrompt.trim()}${modeHint}`.trim();
      const apiMessages: Array<Record<string, unknown>> = [
        ...(sysText ? [{ role: "system", content: sysText }] : []),
        ...promptMessages.map((m) => ({ role: m.role, content: m.content })),
      ];

      for (let round = 0; round < 5; round++) {
        let roundText = "";
        const toolMap = new Map<number, { id: string; name: string; args: string }>();

        const payloadBody: Record<string, unknown> = {
          messages: apiMessages,
          temperature: settings.temperature,
          max_tokens: settings.maxTokens,
          stream: true,
        };
        if (activeEngine !== "llamacpp") {
          let targetModel = settings.remoteModelId?.trim() || selectedModel.name;
          if (activeEngine === "magnitude" && !targetModel.startsWith("local:") && !targetModel.startsWith("hf:")) {
            const list = magnitudeModels.length > 0 ? magnitudeModels : await syncMagnitudeModels(false);
            const runnable = list.filter((m) => m.supported);
            const loaded = runnable.find((m) => m.loaded);
            if (loaded) {
              targetModel = loaded.modelId;
            } else if (runnable.length > 0) {
              const normSel = selectedModel.name.toLowerCase().replace(/[^a-z0-9]/g, "");
              const match =
                runnable.find((m) => m.displayName.toLowerCase().replace(/[^a-z0-9]/g, "").includes(normSel)) ??
                runnable[0];
              setStreamingText(`_Loading ${match.displayName} in Magnitude..._`);
              await loadMagnitudeModelById(match.modelId, match.displayName, config.ctxSize);
              targetModel = match.modelId;
            }
          }
          payloadBody.model = targetModel;
        }
        if (activeTools.length > 0) {
          payloadBody.tools = activeTools;
        }

        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (settings.remoteApiKey?.trim()) {
          headers.Authorization = `Bearer ${settings.remoteApiKey.trim()}`;
        }

        let buf = "";
        const handleSseChunk = (textChunk: string) => {
          buf += textChunk;
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") continue;
            try {
              const parsed = JSON.parse(payload);
              const deltaObj = parsed?.choices?.[0]?.delta;
              const reasoningDelta = deltaObj?.reasoning_content;
              const delta = deltaObj?.content;
              const tcDeltas = deltaObj?.tool_calls;

              if (typeof reasoningDelta === "string" && reasoningDelta.length > 0) {
                if (firstTokenMs === null) firstTokenMs = Math.round(performance.now() - started);
                if (!reasoningOpen) {
                  accum += "<think>";
                  reasoningOpen = true;
                }
                accum += reasoningDelta;
                completionTokens += 1;
                scheduleStreamText();
              }
              if (typeof delta === "string" && delta.length > 0) {
                if (firstTokenMs === null) firstTokenMs = Math.round(performance.now() - started);
                if (reasoningOpen) {
                  accum += "</think>\n";
                  reasoningOpen = false;
                }
                roundText += delta;
                accum += delta;
                completionTokens += 1;
                scheduleStreamText();
              }
              if (Array.isArray(tcDeltas)) {
                for (const td of tcDeltas) {
                  const idx = typeof td?.index === "number" ? td.index : 0;
                  const prev = toolMap.get(idx) ?? { id: makeId("call"), name: "", args: "" };
                  if (typeof td?.id === "string" && td.id) prev.id = td.id;
                  if (typeof td?.function?.name === "string") prev.name += td.function.name;
                  if (typeof td?.function?.arguments === "string") prev.args += td.function.arguments;
                  toolMap.set(idx, prev);
                }
              }
              if (typeof parsed?.timings?.predicted_per_second === "number") {
                serverTps = parsed.timings.predicted_per_second;
              }
              if (typeof parsed?.timings?.predicted_n === "number") {
                completionTokens = parsed.timings.predicted_n;
              }
            } catch {}
          }
        };

        const chatUrl = `${activeBaseUrl}/chat/completions`;
        if (isTauri()) {
          // Stream through Rust reqwest so WebView CORS (e.g. Magnitude 403 on OPTIONS) never blocks requests.
          try {
            await proxyChatStream(chatUrl, settings.remoteApiKey, payloadBody, controller.signal, handleSseChunk);
          } catch (err) {
            const msg = String((err as Error)?.message ?? err);
            if ((err as Error)?.name === "AbortError") throw err;
            let detail = `${engineMeta.label}: ${msg}`;
            if (activeEngine === "magnitude" && msg.includes("404")) {
              detail += " (No model loaded in Magnitude. Run `magnitude models list` and `magnitude models load <id>`, then pick it under Settings -> Fetch Models.)";
            } else if (msg.includes("HTTP 400") && activeTools.length > 0) {
              detail += " (Try disabling Tools or enabling --jinja in Squeezer -> Advanced.)";
            }
            const httpErr = new Error(detail);
            httpErr.name = "HttpStatusError";
            throw httpErr;
          }
        } else {
          const resp = await fetch(chatUrl, {
            method: "POST",
            headers,
            signal: controller.signal,
            body: JSON.stringify(payloadBody),
          });

          if (!resp.ok || !resp.body) {
            let detail = `${engineMeta.label} returned HTTP ${resp.status}`;
            try {
              const errBody = await resp.text();
              if (errBody.trim()) {
                try {
                  const parsedErr = JSON.parse(errBody);
                  const msg = parsedErr?.error?.message ?? parsedErr?.message ?? errBody;
                  detail += `: ${String(msg).slice(0, 260)}`;
                } catch {
                  detail += `: ${errBody.slice(0, 260)}`;
                }
              }
            } catch {}
            if (resp.status === 400 && activeTools.length > 0) {
              detail += " (Try disabling Tools or enabling --jinja in Squeezer -> Advanced.)";
            }
            const httpErr = new Error(detail);
            httpErr.name = "HttpStatusError";
            throw httpErr;
          }

          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            handleSseChunk(decoder.decode(value, { stream: true }));
          }
        }
        if (buf.trim()) {
          handleSseChunk("\n");
        }

        if (reasoningOpen) {
          accum += "</think>\n";
          reasoningOpen = false;
        }

        if (toolMap.size === 0 || activeTools.length === 0) {
          break;
        }

        const calls = [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
        apiMessages.push({
          role: "assistant",
          content: roundText || null,
          tool_calls: calls.map((c) => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: c.args || "{}" },
          })),
        });

        for (const call of calls) {
          flushStreamText(`${accum}${accum ? "\n\n" : ""}_Running tool: ${call.name}..._`);
          const outcome = await executeToolCall(call.name, call.args);
          toolCallRecords.push({
            id: call.id,
            name: call.name,
            arguments: call.args || "{}",
            result: outcome.output,
            ok: outcome.ok,
            action: outcome.action,
            relPath: outcome.relPath,
            toRelPath: outcome.toRelPath,
            added: outcome.added,
            removed: outcome.removed,
            diffLines: outcome.diffLines,
            autoApplied: outcome.autoApplied,
          });
          apiMessages.push({
            role: "tool",
            tool_call_id: call.id,
            content: outcome.output,
          });
        }
        if (roundText.trim() && !accum.endsWith("\n")) {
          accum += "\n\n";
        }
        flushStreamText(accum);
      }

      const elapsedMs = Math.round(performance.now() - started);
      const genMs = firstTokenMs !== null ? Math.max(10, elapsedMs - firstTokenMs) : elapsedMs;
      const tps = serverTps ?? (completionTokens > 0 ? completionTokens / (genMs / 1000) : null);

      appendMessage(projectId, chatId, {
        id: makeId("msg"),
        role: "assistant",
        content: accum || (toolCallRecords.length > 0 ? "Done." : "(empty response)"),
        createdAt: Date.now(),
        toolCalls: toolCallRecords.length > 0 ? toolCallRecords : undefined,
        tps,
        ttftMs: firstTokenMs,
        tokens: completionTokens || null,
        elapsedMs,
        modelName: selectedModel.name,
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        if (accum.trim()) {
          const finalText = reasoningOpen ? `${accum}</think>` : accum;
          appendMessage(projectId, chatId, {
            id: makeId("msg"),
            role: "assistant",
            content: finalText,
            createdAt: Date.now(),
            toolCalls: toolCallRecords.length > 0 ? toolCallRecords : undefined,
            elapsedMs: Math.round(performance.now() - started),
            modelName: selectedModel.name,
          });
        }
      } else {
        const isHttp = (e as Error).name === "HttpStatusError";
        appendMessage(projectId, chatId, {
          id: makeId("msg"),
          role: "assistant",
          content: "",
          createdAt: Date.now(),
          toolCalls: toolCallRecords.length > 0 ? toolCallRecords : undefined,
          error: isHttp
            ? (e as Error).message
            : `Could not reach ${engineMeta.label} at ${activeBaseUrl}: ${String(e)}. Start or configure the engine in Squeezer or Settings.`,
        });
      }
    } finally {
      if (rafHandle !== null) {
        window.cancelAnimationFrame(rafHandle);
        rafHandle = null;
      }
      abortRef.current = null;
      setStreaming(false);
      setStreamingText("");
    }
  };

  const handleSend = (rawText: string) => {
    let composed = rawText;
    const attachedMeta = attachments.map((a) => ({ name: a.name, bytes: a.bytes }));
    if (attachments.length > 0) {
      const ctx = attachments.map((a) => `File: ${a.name}\n\`\`\`\n${a.content}\n\`\`\``).join("\n\n");
      composed = `${ctx}\n\n${rawText}`;
    }
    const userMsg: ChatMessage = {
      id: makeId("msg"),
      role: "user",
      content: rawText,
      createdAt: Date.now(),
      attachments: attachedMeta.length > 0 ? attachedMeta : undefined,
    };
    const nextMessages: ChatMessage[] = [
      ...activeChat.messages,
      { ...userMsg, content: composed },
    ];
    appendMessage(activeProject.id, activeChat.id, userMsg, rawText);
    setAttachments([]);
    void streamCompletion(activeProject.id, activeChat.id, nextMessages);
  };

  const handleRegenerate = (assistantMsgId: string) => {
    if (streaming) return;
    const idx = activeChat.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx <= 0) return;
    const prefix = activeChat.messages.slice(0, idx);
    setProjects((prev) =>
      prev.map((p) =>
        p.id !== activeProject.id
          ? p
          : {
              ...p,
              chats: p.chats.map((c) => (c.id === activeChat.id ? { ...c, messages: prefix } : c)),
            }
      )
    );
    void streamCompletion(activeProject.id, activeChat.id, prefix);
  };

  const handleSlashAction = (cmd: string) => {
    if (cmd === "/squeeze") setView("squeezer");
    else if (cmd === "/models") setView("models");
    else if (cmd === "/settings") setView("settings");
    else if (cmd === "/new") handleNewChat();
    else if (cmd === "/clear") {
      setProjects((prev) =>
        prev.map((p) =>
          p.id !== activeProject.id
            ? p
            : {
                ...p,
                chats: p.chats.map((c) =>
                  c.id === activeChat.id ? { ...c, messages: [], title: "New Conversation" } : c
                ),
              }
        )
      );
    }
  };

  const handleRunFitParams = async () => {
    if (!resolvedPaths.llamaFitParams || !selectedModel.filePath) return;
    setFitBusy(true);
    try {
      const targetMib = Math.round(config.osVramReserveGb * 1024);
      const res = await runFitParams(
        resolvedPaths.llamaFitParams,
        selectedModel.filePath,
        config.ctxSize,
        targetMib,
        config.kvType,
        config.flashAttn,
        config.singleSlot
      );
      setFitResult(res);
      if (res.ok) {
        const mappedNgl =
          res.ngl === null
            ? undefined
            : res.ngl < 0
              ? selectedModel.blockCount
              : Math.min(selectedModel.blockCount, res.ngl);
        setConfig((c) => ({
          ...c,
          nGpuLayers: mappedNgl ?? c.nGpuLayers,
          nCpuMoe: res.nCpuMoe ?? c.nCpuMoe,
          ctxSize: res.ctxSize ?? c.ctxSize,
          useFitFlag: false,
        }));
        showToast("Applied llama-fit-params recommendations.");
      } else {
        showToast(res.error ?? "Auto-fit failed", true);
      }
    } finally {
      setFitBusy(false);
    }
  };

  const handleRunBench = async () => {
    if (!resolvedPaths.llamaBench || !selectedModel.filePath) return;
    setBenchBusy(true);
    setBenchResults([]);
    try {
      const baseArgs = ["-m", selectedModel.filePath, "-ngl", String(config.nGpuLayers), "-t", String(config.threads), "-p", "512", "-n", "128", "-r", "2"];
      const tunedArgs = [
        "-m",
        selectedModel.filePath,
        "-ngl",
        String(config.nGpuLayers),
        ...(selectedModel.isMoe && config.nCpuMoe > 0 ? ["-ncmoe", String(config.nCpuMoe)] : []),
        "-t",
        String(config.threads),
        "-b",
        String(config.batchSize),
        "-ub",
        String(config.ubatchSize),
        "-fa",
        config.flashAttn ? "on" : "off",
        ...(config.kvType !== "f16" ? ["-ctk", config.kvType, "-ctv", config.kvType] : []),
        "-p",
        "512",
        "-n",
        "128",
        "-r",
        "2",
      ];
      const r1 = await runBenchmark(resolvedPaths.llamaBench, "Baseline (defaults)", baseArgs);
      setBenchResults([r1]);
      const r2 = await runBenchmark(resolvedPaths.llamaBench, `Vise (${PRESET_META[config.preset].label})`, tunedArgs);
      setBenchResults([r1, r2]);
      showToast("A/B benchmark complete.");
    } catch (e) {
      showToast(String(e), true);
    } finally {
      setBenchBusy(false);
    }
  };

  const handleEditUserMessage = (msgId: string): string | null => {
    if (streaming) return null;
    const idx = activeChat.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return null;
    const content = activeChat.messages[idx].content;
    const prefix = activeChat.messages.slice(0, idx);
    setProjects((prev) =>
      prev.map((p) =>
        p.id !== activeProject.id
          ? p
          : {
              ...p,
              chats: p.chats.map((c) => (c.id === activeChat.id ? { ...c, messages: prefix } : c)),
            }
      )
    );
    return content;
  };

  const handleExportChat = () => {
    const md = formatConversationMarkdown(activeChat);
    void navigator.clipboard.writeText(md).then(() => showToast("Conversation copied as Markdown."));
  };

  const handleTestMcpServer = async (srv: McpServerConfig): Promise<string> => {
    try {
      const list = await mcpListTools(srv);
      if (settings.agentToolsEnabled && srv.enabled) {
        setExternalTools((prev) => [
          ...prev.filter((x) => x.server.id !== srv.id),
          ...list.map((tool) => ({ server: srv, tool })),
        ]);
      }
      return list.length === 0
        ? "Connected (0 tools)"
        : `Connected (${list.length} tools: ${list.slice(0, 4).map((t) => t.name).join(", ")}${list.length > 4 ? "..." : ""})`;
    } catch (e) {
      return `Error: ${String(e)}`;
    }
  };

  const allConversations = useMemo(() => {
    const rows: Array<{ projectId: string; projectName: string; chat: ChatThread }> = [];
    for (const p of projects) {
      for (const c of p.chats) {
        rows.push({ projectId: p.id, projectName: p.name, chat: c });
      }
    }
    return rows;
  }, [projects]);

  const enabledMcpCount = (settings.mcpServers ?? []).filter((s) => s.enabled && s.command.trim()).length;
  const activeToolCount =
    agentMode === "ask"
      ? 0
      : (activeProject.rootPath ? (agentMode === "plan" ? 3 : 6) : 0) + externalTools.length;

  const setAgentMode = useCallback(
    (mode: AgentMode) => {
      updateSettings({ agentMode: mode, agentToolsEnabled: mode !== "ask" });
      showToast(`Mode: ${AGENT_MODE_META[mode].label} (${AGENT_MODE_META[mode].desc})`);
    },
    [updateSettings, showToast]
  );

  const paletteActions = useMemo<PaletteAction[]>(
    () => [
      { id: "act:new", label: "New Conversation", desc: `Create chat in ${activeProject.name}`, shortcut: "Ctrl+N", group: "Actions", run: () => handleNewChat() },
      serverRunning
        ? { id: "act:stop", label: "Stop Server", desc: `Stop ${engineMeta.label} on :${effectivePort}`, group: "Actions", run: () => void handleStopServer() }
        : { id: "act:start", label: `Start ${engineMeta.label}`, desc: `Launch or connect ${engineMeta.label} on :${effectivePort}`, group: "Actions", run: () => void handleStartServer() },
      { id: "act:squeezer", label: "Open Squeezer", desc: "VRAM/RAM fit caliper and speed tuning", shortcut: "Ctrl+2", group: "Actions", run: () => setView("squeezer") },
      { id: "act:models", label: "Open Models", desc: "Local GGUF library, llmfit, quantizer", shortcut: "Ctrl+3", group: "Actions", run: () => setView("models") },
      { id: "act:settings", label: "Open Settings", desc: "Theme, engine paths, CLI & MCP", shortcut: "Ctrl+4", group: "Actions", run: () => setView("settings") },
      { id: "act:drawer", label: fileDrawerOpen ? "Hide Workspace Files" : "Show Workspace Files", desc: "Toggle project file explorer & preview", shortcut: "Ctrl+B", group: "Actions", run: () => setFileDrawerOpen((v) => !v) },
      { id: "act:folder", label: "Add Project Folder", desc: "Bind a local directory for @mentions & tools", group: "Actions", run: () => void handleAddProjectFolder() },
      {
        id: "act:autofit",
        label: "Auto-Fit Memory",
        desc: "Calculate best GPU/RAM split for current model",
        group: "Actions",
        run: () => {
          const r = autoClampConfig(selectedModel, effectiveConfig, vramTotal, ramTotal, gpuBw, memCtx);
          setConfig(r.config);
          showToast(r.message, !r.ok);
        },
      },
      { id: "act:export", label: "Copy Chat as Markdown", desc: "Export current conversation to clipboard", group: "Actions", run: handleExportChat },
      {
        id: "act:api",
        label: "Copy API Endpoint",
        desc: activeBaseUrl,
        group: "Actions",
        run: () => void navigator.clipboard.writeText(activeBaseUrl).then(() => showToast("API URL copied")),
      },
      {
        id: "act:mcp",
        label: "Copy MCP Config JSON",
        desc: "stdio config for Cursor / Claude / VS Code",
        group: "Actions",
        run: () => void navigator.clipboard.writeText(buildMcpConfigJson(viseCliPath)).then(() => showToast("MCP config copied")),
      },
      {
        id: "act:theme",
        label: `Switch to ${theme === "dark" ? "Light" : "Dark"} Theme`,
        desc: "Toggle monochrome appearance",
        group: "Actions",
        run: () => updateSettings({ theme: theme === "dark" ? "light" : "dark" }),
      },
      ...(Object.keys(AGENT_MODE_META) as AgentMode[]).map((m) => ({
        id: `act:mode:${m}`,
        label: `Mode: ${AGENT_MODE_META[m].label}`,
        desc: AGENT_MODE_META[m].desc,
        group: "Actions" as const,
        run: () => setAgentMode(m),
      })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeProject.name, serverRunning, config.port, selectedModel, fileDrawerOpen, theme, viseCliPath, effectiveConfig, vramTotal, ramTotal, gpuBw, memCtx, engineMeta.label, effectivePort, activeBaseUrl, setAgentMode]
  );

  const breadcrumb =
    view === "chat" ? (
      <>
        <span className="crumb-proj" title={activeProject.rootPath ?? undefined}>{activeProject.name}</span>
        <span className="crumb-sep">/</span>
        <span className="crumb-chat">{activeChat.title}</span>
      </>
    ) : (
      <span className="crumb-chat">
        {view === "squeezer" ? "Squeezer" : view === "models" ? "Models" : "Settings"}
      </span>
    );

  return (
    <div className="app">
      {/* Slim integrated top bar matching reference screenshot */}
      <header className="topbar" data-tauri-drag-region>
        <div className="topbar-left">
          <div className="brand-dot-wrap" data-tauri-drag-region>
            <IconViseMark size={16} />
          </div>
          <button
            type="button"
            className="top-icon-btn"
            aria-label="Toggle sidebar"
            title="Toggle sidebar"
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <IconSidebar size={16} />
          </button>
          <button
            type="button"
            className="top-icon-btn"
            aria-label="Previous chat"
            disabled={historyIdx <= 0}
            onClick={() => {
              const prev = historyStack[historyIdx - 1];
              if (prev) {
                setHistoryIdx(historyIdx - 1);
                setActiveProjectId(prev.projectId);
                setActiveChatId(prev.chatId);
                setView("chat");
              }
            }}
          >
            <IconChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="top-icon-btn"
            aria-label="Next chat"
            disabled={historyIdx >= historyStack.length - 1}
            onClick={() => {
              const next = historyStack[historyIdx + 1];
              if (next) {
                setHistoryIdx(historyIdx + 1);
                setActiveProjectId(next.projectId);
                setActiveChatId(next.chatId);
                setView("chat");
              }
            }}
          >
            <IconChevronRight size={16} />
          </button>
          <button
            type="button"
            className="top-icon-btn"
            aria-label="Search chats"
            title="Search chats (Ctrl+K)"
            onClick={() => setSearchOpen(true)}
          >
            <IconSearch size={16} />
          </button>
        </div>

        <div className="topbar-main" data-tauri-drag-region>
          <div className="breadcrumb" data-tauri-drag-region>
            {breadcrumb}
          </div>

          {toast && !toast.isError && (
            <div className="toast-pill" role="status">
              <span className="toast-dot" aria-hidden="true" />
              <span className="toast-pill-text">{toast.text}</span>
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  className="toast-action-btn"
                  onClick={() => {
                    toast.onAction?.();
                    setToast(null);
                  }}
                >
                  {toast.actionLabel}
                </button>
              )}
              <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => setToast(null)}>
                <IconCloseX size={10} />
              </button>
            </div>
          )}

          <div className="topbar-right">
            <button
              type="button"
              className={`top-pill-btn ${serverRunning ? "is-live" : ""}`}
              onClick={() => setView("squeezer")}
              title={
                liveVramGb !== null || latestTel !== null || liveOsRamGb !== null
                  ? `Live GPU: ${liveVramGb !== null ? liveVramGb.toFixed(1) : "?"}/${vramTotal.toFixed(0)} GB | RAM: ${
                      latestTel
                        ? `${latestTel.ramUsedGb.toFixed(1)}/${ramTotal.toFixed(0)} GB${
                            llamaRamGb > 0.15 ? ` (${llamaRamGb.toFixed(1)}G server, ${(liveOsRamGb ?? 0).toFixed(1)}G OS)` : ""
                          }`
                        : `${liveOsRamGb !== null ? liveOsRamGb.toFixed(1) : "?"}/${ramTotal.toFixed(0)} GB`
                    }`
                  : "Open Squeezer"
              }
            >
              {serverRunning ? (
                <span className="live-dot" aria-hidden="true" />
              ) : (
                <IconGauge size={16} />
              )}
              <span className="mono">
                {serverStarting
                  ? `Starting ${serverStartElapsedSec > 0 ? `${serverStartElapsedSec}s` : "..."}`
                  : serverRunning
                    ? `${engineMeta.label} :${effectivePort}${liveVramGb !== null ? ` · ${liveVramGb.toFixed(1)}G` : ""}`
                    : liveVramGb !== null && liveOsRamGb !== null
                      ? `${liveVramGb.toFixed(1)}G · ${liveOsRamGb.toFixed(1)}G`
                      : "Squeezer"}
              </span>
            </button>
            <button
              type="button"
              className={`top-icon-btn ${fileDrawerOpen ? "is-active-icon" : ""}`}
              aria-label="Toggle workspace files"
              title="Workspace files (Ctrl+B)"
              onClick={() => setFileDrawerOpen((v) => !v)}
            >
              <IconPanelRight size={16} />
            </button>
            <div className="win-controls">
              <button type="button" className="win-btn" aria-label="Minimize" onClick={() => void windowControls.minimize()}>
                <IconWinMin />
              </button>
              <button type="button" className="win-btn" aria-label="Maximize" onClick={() => void windowControls.toggleMaximize()}>
                <IconWinMax />
              </button>
              <button type="button" className="win-btn is-close" aria-label="Close" onClick={() => void windowControls.close()}>
                <IconCloseX />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="app-body">
        <Sidebar
          open={sidebarOpen}
          view={view}
          projects={projects}
          activeProjectId={activeProject.id}
          activeChatId={activeChat.id}
          onChangeView={setView}
          onNewChat={handleNewChat}
          onSelectChat={navigateChat}
          onAddProjectFolder={() => void handleAddProjectFolder()}
          onOpenOrLinkFolder={(pid) => void handleOpenOrLinkFolder(pid)}
          onDeleteChat={handleDeleteChat}
          onToggleProject={(pid) =>
            setProjects((prev) => prev.map((p) => (p.id === pid ? { ...p, collapsed: !p.collapsed } : p)))
          }
          onToggleShowAll={(pid) =>
            setProjects((prev) => prev.map((p) => (p.id === pid ? { ...p, showAll: !p.showAll } : p)))
          }
        />

        <main className="main-pane">
          {toast && toast.isError && (
            <div className="toast-bar is-error" role="alert">
              <span className="toast-dot" aria-hidden="true" />
              <span>{toast.text}</span>
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  className="toast-action-btn"
                  onClick={() => {
                    toast.onAction?.();
                    setToast(null);
                  }}
                >
                  {toast.actionLabel}
                </button>
              )}
              <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => setToast(null)}>
                <IconCloseX size={10} />
              </button>
            </div>
          )}

          {view === "chat" && (
            <ChatView
              chat={activeChat}
              models={allModels}
              selectedModel={selectedModel}
              preset={config.preset}
              serverRunning={serverRunning}
              serverStarting={serverStarting}
              serverStartElapsedSec={serverStartElapsedSec}
              streaming={streaming}
              streamingText={streamingText}
              modelMenuInitialOpen={Boolean(initSnap?.modelMenuOpen)}
              attachments={attachments}
              projectRoot={activeProject.rootPath ?? null}
              agentToolsEnabled={agentMode !== "ask"}
              agentMode={agentMode}
              activeToolCount={activeToolCount}
              hasExternalMcp={enabledMcpCount > 0}
              paletteOpen={searchOpen}
              onSelectAgentMode={setAgentMode}
              onToggleAgentTools={() => setAgentMode(agentMode === "ask" ? "review" : "ask")}
              onSearchProjectFiles={handleSearchProjectFiles}
              onAttachProjectFile={handleAttachProjectFile}
              onSend={handleSend}
              onStop={() => {
                approvalResolverRef.current?.(false);
                abortRef.current?.abort();
              }}
              onRegenerate={handleRegenerate}
              onEditUserMessage={handleEditUserMessage}
              onSelectModel={(m) => handleSelectModel(m, false)}
              onSelectPreset={(preset) => {
                setConfig((c) => applyPreset(c, preset, selectedModel));
                showToast(`Preset: ${preset}`);
              }}
              onPickGguf={() => void pickGgufFile().then((p) => { if (p) void handleOpenGgufPath(p); })}
              onAttachFile={() =>
                void pickAttachment().then((att) => {
                  if (att) setAttachments((prev) => [...prev.filter((x) => x.path !== att.path), att]);
                })
              }
              onRemoveAttachment={(path) => setAttachments((prev) => prev.filter((a) => a.path !== path))}
              onStartServer={() => void handleStartServer()}
              onOpenSqueezer={() => setView("squeezer")}
              onSlashAction={handleSlashAction}
              draft={draftsByChat[activeChat.id] ?? ""}
              onChangeDraft={(text) =>
                setDraftsByChat((prev) =>
                  prev[activeChat.id] === text ? prev : { ...prev, [activeChat.id]: text }
                )
              }
              pendingApproval={pendingApproval}
            />
          )}

          {view === "squeezer" && (
            <SqueezerView
              activeEngine={activeEngine}
              remoteBaseUrl={settings.remoteBaseUrl}
              models={allModels}
              drafterModels={drafterModels}
              selectedModel={selectedModel}
              onSelectModel={(m) => handleSelectModel(m, false)}
              config={config}
              onChangeConfig={setConfig}
              onSelectPreset={(preset) => setConfig((c) => applyPreset(c, preset, selectedModel))}
              plan={plan}
              hardware={hardware}
              llamaServerPath={resolvedPaths.llamaServer}
              llamaBenchPath={resolvedPaths.llamaBench}
              llamaFitParamsPath={resolvedPaths.llamaFitParams}
              basaltPath={resolvedPaths.basalt}
              magnitudePath={resolvedPaths.magnitude}
              serverRunning={serverRunning}
              serverStarting={serverStarting}
              serverStartElapsedSec={serverStartElapsedSec}
              serverLogs={serverLogs}
              fitBusy={fitBusy}
              fitResult={fitResult}
              benchBusy={benchBusy}
              benchResults={benchResults}
              onAutoClamp={() => {
                const r = autoClampConfig(selectedModel, effectiveConfig, vramTotal, ramTotal, gpuBw, memCtx);
                setConfig(r.config);
                showToast(r.message, !r.ok);
              }}
              onRunFitParams={() => void handleRunFitParams()}
              onRunBench={() => void handleRunBench()}
              onStartServer={() => void handleStartServer()}
              onStopServer={() => void handleStopServer()}
              onOpenChat={() => setView("chat")}
              onOpenSettings={() => setView("settings")}
              onSaveBat={() =>
                void saveBatScript(formatBatScript(resolvedPaths.llamaServer, selectedModel, config)).then(
                  (saved) => { if (saved) showToast(`Saved: ${saved}`); },
                  (e) => showToast(String(e), true)
                )
              }
              onCopy={(text, label) =>
                void navigator.clipboard.writeText(text).then(() => showToast(label))
              }
              onClearLogs={() => setServerLogs([])}
            />
          )}

          {view === "models" && (
            <ModelsView
              localModels={mainLocalModels}
              selectedModelId={selectedModel.id}
              llmfitPath={resolvedPaths.llmfit}
              llmfitModels={llmfitModels}
              llmfitLoading={llmfitLoading}
              llmfitError={llmfitError}
              quantizePath={resolvedPaths.llamaQuantize}
              threads={config.threads}
              pressInput={pressInput}
              pressOutput={pressOutput}
              pressImatrix={pressImatrix}
              pressQuant={pressQuant}
              pressRunning={pressRunning}
              pressPct={pressPct}
              pressLabel={pressLabel}
              pressLogs={pressLogs}
              onRefreshLocal={() => void refreshLocal()}
              onPickGguf={() => void pickGgufFile().then((p) => { if (p) void handleOpenGgufPath(p); })}
              onUseModel={handleSelectModel}
              onRefreshLlmfit={() => void refreshLlmfit()}
              onPickLlmfit={() =>
                void pickExeFile("Select llmfit.exe").then((p) => {
                  if (p) {
                    updateSettings({ llmfitPath: p });
                    void refreshLlmfit(p);
                  }
                })
              }
              onPickPressInput={() => void pickGgufFile().then((p) => { if (p) setPressInput(p); })}
              onPickPressOutput={() => void saveGgufFile(`model-${pressQuant}.gguf`).then((p) => { if (p) setPressOutput(p); })}
              onPickPressImatrix={() => void pickAnyFile("Select imatrix").then((p) => { if (p) setPressImatrix(p); })}
              onChangePressQuant={setPressQuant}
              onRunPress={() => {
                if (!resolvedPaths.llamaQuantize || !pressInput) {
                  showToast("Select llama-quantize.exe and input GGUF.", true);
                  return;
                }
                setPressLogs([]);
                setPressPct(0);
                setPressLabel("");
                void startQuantize(
                  resolvedPaths.llamaQuantize,
                  formatQuantizeArgs(pressInput, pressOutput, pressImatrix, pressQuant, config.threads)
                ).then(
                  () => setPressRunning(true),
                  (e) => showToast(String(e), true)
                );
              }}
              onStopPress={() => void stopQuantize().then(() => setPressRunning(false))}
              onCopy={(text, label) =>
                void navigator.clipboard.writeText(text).then(() => showToast(label))
              }
            />
          )}

          {view === "settings" && (
            <SettingsView
              theme={theme}
              settings={settings}
              hardware={hardware}
              hwLoading={hwLoading}
              telemetry={telemetry}
              binDir={binDir}
              downloading={downloading}
              downloadProgress={downloadProgress}
              viseCliPath={viseCliPath}
              onChangeTheme={(t) => updateSettings({ theme: t })}
              onChangeSettings={updateSettings}
              onRefreshHardware={() => void refreshHardware()}
              onPickBinary={(key, title) =>
                void pickExeFile(title).then((p) => {
                  if (p) updateSettings({ [key]: p });
                })
              }
              onDownloadLlamaCpp={() => {
                setDownloading(true);
                setDownloadProgress(null);
                void downloadLlamaCppVulkan().catch((e) => {
                  setDownloading(false);
                  showToast(String(e), true);
                });
              }}
              onFetchEngineModels={handleFetchEngineModels}
              magnitudeModels={magnitudeModels}
              magnitudeLoadingId={magnitudeLoadingId}
              onLoadMagnitudeModel={(entry) => void loadMagnitudeModelById(entry.modelId, entry.displayName, config.ctxSize)}
              onTestMcpServer={handleTestMcpServer}
              onCopy={(text, label) =>
                void navigator.clipboard.writeText(text).then(() => showToast(label))
              }
              resolvedPaths={resolvedPaths}
            />
          )}
        </main>

        <FileDrawer
          open={fileDrawerOpen}
          projectName={activeProject.name}
          rootPath={activeProject.rootPath ?? null}
          onClose={() => setFileDrawerOpen(false)}
          onLinkFolder={() => void handleOpenOrLinkFolder(activeProject.id)}
          onListFiles={handleSearchProjectFiles}
          onReadFile={handleReadProjectFileSafe}
          onAttachFile={(att) => {
            setAttachments((prev) => [...prev.filter((x) => x.path !== att.path), att]);
            showToast(`Attached ${att.name}`);
            setView("chat");
          }}
          onCopy={(text, label) =>
            void navigator.clipboard.writeText(text).then(() => showToast(label))
          }
        />
      </div>

      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        actions={paletteActions}
        models={allModels}
        selectedModelId={selectedModel.id}
        conversations={allConversations}
        onSelectModel={(m) => {
          handleSelectModel(m, false);
          showToast(`Selected ${m.name} (${m.quant})`);
        }}
        onSelectChat={navigateChat}
      />
    </div>
  );
}
