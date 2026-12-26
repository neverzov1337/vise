import React, { useState } from "react";
import {
  buildMcpConfigJson,
  ENGINE_META,
  makeId,
  resolveEngineBaseUrl,
  type DownloadProgress,
  type EngineKind,
  type HardwareInfo,
  type MagnitudeModelEntry,
  type McpServerConfig,
  type TelemetrySample,
  type ThemeMode,
  type UserSettings,
} from "../types";
import { RangeSlider, SegmentedControl, Sparkline, ToggleSwitch } from "./Controls";
import { IconCheck, IconCopy, IconDownload, IconPlus, IconRefresh, IconTerminal, IconTrash } from "./Icons";

function parseArgsLine(raw: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

export const SettingsView: React.FC<{
  theme: ThemeMode;
  settings: UserSettings;
  hardware: HardwareInfo | null;
  hwLoading: boolean;
  telemetry: TelemetrySample[];
  binDir: string;
  downloading: boolean;
  downloadProgress: DownloadProgress | null;
  viseCliPath: string | null;
  onChangeTheme: (t: ThemeMode) => void;
  onChangeSettings: (patch: Partial<UserSettings>) => void;
  onRefreshHardware: () => void;
  onPickBinary: (
    key: keyof Pick<
      UserSettings,
      | "llamaServerPath"
      | "llamaBenchPath"
      | "llamaFitParamsPath"
      | "llamaQuantizePath"
      | "llmfitPath"
      | "basaltPath"
      | "magnitudePath"
      | "ollamaPath"
    >,
    title: string
  ) => void;
  onDownloadLlamaCpp: () => void;
  onFetchEngineModels: () => Promise<string[]>;
  magnitudeModels?: MagnitudeModelEntry[];
  magnitudeLoadingId?: string | null;
  onLoadMagnitudeModel?: (entry: MagnitudeModelEntry) => void;
  onTestMcpServer: (server: McpServerConfig) => Promise<string>;
  onCopy: (text: string, label: string) => void;
  resolvedPaths: {
    llamaServer: string | null;
    llamaBench: string | null;
    llamaFitParams: string | null;
    llamaQuantize: string | null;
    llmfit: string | null;
    basalt: string | null;
    magnitude: string | null;
    ollama: string | null;
  };
}> = ({
  theme,
  settings,
  hardware,
  hwLoading,
  telemetry,
  binDir,
  downloading,
  downloadProgress,
  viseCliPath,
  onChangeTheme,
  onChangeSettings,
  onRefreshHardware,
  onPickBinary,
  onDownloadLlamaCpp,
  onFetchEngineModels,
  magnitudeModels = [],
  magnitudeLoadingId = null,
  onLoadMagnitudeModel,
  onTestMcpServer,
  onCopy,
  resolvedPaths,
}) => {
  const [mcpName, setMcpName] = useState("");
  const [mcpCmd, setMcpCmd] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpStatus, setMcpStatus] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [engineModels, setEngineModels] = useState<string[]>([]);
  const [engineProbeMsg, setEngineProbeMsg] = useState<string>("");
  const [extraDirsText, setExtraDirsText] = useState((settings.extraModelDirs ?? []).join("\n"));

  const activeEngine: EngineKind = settings.activeEngine ?? "llamacpp";
  const engineMeta = ENGINE_META[activeEngine];
  const apiEndpoint = resolveEngineBaseUrl(activeEngine, settings.port, settings.remoteBaseUrl);

  const copyWithTick = (key: string, text: string, label: string) => {
    onCopy(text, label);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const mcpServers = settings.mcpServers ?? [];
  const mcpSnippet = buildMcpConfigJson(viseCliPath);
  const cliExeLabel = viseCliPath ? `"${viseCliPath}"` : "vise-cli.exe";

  const addMcpServer = () => {
    const name = mcpName.trim();
    const command = mcpCmd.trim();
    if (!name || !command) return;
    const args = parseArgsLine(mcpArgs.trim());
    onChangeSettings({
      mcpServers: [...mcpServers, { id: makeId("mcp"), name, command, args, enabled: true }],
    });
    setMcpName("");
    setMcpCmd("");
    setMcpArgs("");
  };
  const latest = telemetry[telemetry.length - 1];
  const cpuSeries = telemetry.map((t) => t.cpuPct);
  const ramSeries = telemetry.map((t) =>
    t.ramTotalGb > 0 ? (t.ramUsedGb / t.ramTotalGb) * 100 : 0
  );
  const dlPct =
    downloadProgress && downloadProgress.totalBytes > 0
      ? Math.min(100, (downloadProgress.downloadedBytes / downloadProgress.totalBytes) * 100)
      : 0;

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1 className="page-title">Settings</h1>
            <p className="page-sub">Appearance, chat defaults, system stats, and local engine paths.</p>
          </div>
          <button type="button" className="btn-outline" onClick={onRefreshHardware} disabled={hwLoading}>
            <IconRefresh size={16} />
            <span>{hwLoading ? "Scanning..." : "Rescan"}</span>
          </button>
        </div>

        {/* Appearance & Chat */}
        <section className="panel stack-gap">
          <div className="setting-row">
            <div>
              <div className="field-label">Theme</div>
              <p className="field-hint">Switch between dark and light mode.</p>
            </div>
            <SegmentedControl
              ariaLabel="Theme"
              options={[
                { value: "dark", label: "Dark" },
                { value: "light", label: "Light" },
              ]}
              value={theme}
              onChange={onChangeTheme}
              compact
            />
          </div>

          <div className="hairline-sep" />

          <div className="ctrl-group">
            <label htmlFor="sys-prompt" className="field-label">System Prompt</label>
            <textarea
              id="sys-prompt"
              rows={2}
              className="input-textarea"
              value={settings.systemPrompt}
              onChange={(e) => onChangeSettings({ systemPrompt: e.target.value })}
            />
          </div>

          <div className="settings-sliders">
            <RangeSlider
              label="Temperature"
              value={settings.temperature}
              min={0}
              max={2}
              step={0.05}
              displayValue={settings.temperature.toFixed(2)}
              onChange={(temperature) => onChangeSettings({ temperature })}
            />
            <div className="num-grid">
              <label className="num-field">
                <span>Max Tokens</span>
                <input
                  type="number"
                  className="input-num mono"
                  min={64}
                  max={16384}
                  step={64}
                  value={settings.maxTokens}
                  onChange={(e) => onChangeSettings({ maxTokens: Math.max(64, Number(e.target.value) || 1024) })}
                />
              </label>
              <label className="num-field">
                <span>Port</span>
                <input
                  type="number"
                  className="input-num mono"
                  min={1024}
                  max={65535}
                  value={settings.port}
                  onChange={(e) => onChangeSettings({ port: Math.max(1024, Math.min(65535, Number(e.target.value) || 8080)) })}
                />
              </label>
            </div>
          </div>

          <div className="hairline-sep" />

          <ToggleSwitch
            checked={settings.notifyOnServerReady !== false}
            onChange={(notifyOnServerReady) => onChangeSettings({ notifyOnServerReady })}
            label="Notify when server is ready"
            hint="In-app toast, taskbar flash, title alert, and Windows notification (or chime if toasts are off)"
          />
        </section>

        {/* System Stats */}
        <div className="spark-grid">
          <Sparkline
            label="CPU"
            currentText={latest ? `${latest.cpuPct.toFixed(0)}%` : "Polling..."}
            subText={hardware ? `${hardware.physicalCores}C / ${hardware.logicalThreads}T` : ""}
            values={cpuSeries}
            color="var(--spark-primary)"
          />
          <Sparkline
            label="MEMORY"
            currentText={latest ? `${latest.ramUsedGb.toFixed(1)} / ${latest.ramTotalGb.toFixed(1)} GB` : "Polling..."}
            subText={latest ? `${latest.ramAvailableGb.toFixed(1)} GB free` : ""}
            values={ramSeries}
            color="var(--spark-secondary)"
          />
        </div>

        {hardware && (
          <section className="panel">
            <div className="panel-eyebrow">HARDWARE</div>
            <div className="hw-summary">
              {hardware.gpus.map((g) => (
                <div key={g.name} className="hw-line">
                  <span className="strong">{g.name}</span>
                  <span className="mono muted">
                    {g.vramGb.toFixed(1)} GB VRAM
                    {hardware.gpuBandwidthGbps ? ` · ${hardware.gpuBandwidthGbps.toFixed(0)} GB/s` : ""}
                    {` · ${g.recommendedBackend}`}
                  </span>
                </div>
              ))}
              <div className="hw-line">
                <span className="muted">CPU</span>
                <span className="mono">{hardware.cpuName}</span>
              </div>
              <div className="hw-line">
                <span className="muted">RAM</span>
                <span className="mono">{hardware.ramTotalGb.toFixed(1)} GB ({hardware.ramAvailableGb.toFixed(1)} GB free)</span>
              </div>
            </div>
          </section>
        )}

        {/* Engine */}
        <section className="panel stack-gap">
          <div className="panel-head-row" style={{ marginBottom: 0 }}>
            <div>
              <div className="panel-eyebrow">INFERENCE ENGINE</div>
              <p className="field-hint">{engineMeta.shortDesc}</p>
            </div>
            {activeEngine === "llamacpp" && (
              <button type="button" className="btn-solid is-sm" onClick={onDownloadLlamaCpp} disabled={downloading}>
                <IconDownload size={16} />
                <span>{downloading ? "Downloading..." : "Update llama.cpp"}</span>
              </button>
            )}
          </div>

          <div className="preset-strip" role="group" aria-label="Inference engine">
            {(Object.keys(ENGINE_META) as EngineKind[]).map((key) => (
              <button
                key={key}
                type="button"
                className={`preset-card ${activeEngine === key ? "is-active" : ""}`}
                onClick={() => {
                  setEngineProbeMsg("");
                  setEngineModels([]);
                  onChangeSettings({ activeEngine: key });
                }}
              >
                <span className="preset-card-title">{ENGINE_META[key].label}</span>
                <span className="preset-card-desc">
                  {key === "openai_custom" ? "Any /v1 URL" : `:${ENGINE_META[key].defaultPort}${ENGINE_META[key].apiPrefix}`}
                </span>
              </button>
            ))}
          </div>

          {activeEngine === "llamacpp" && (
            <>
              <p className="field-hint">
                Updates install to <span className="mono">{binDir}</span>
              </p>
              {downloadProgress && (
                <div className="progress-block">
                  <div className="progress-head">
                    <span>{downloadProgress.phase}</span>
                    <span className="mono muted">
                      {downloadProgress.totalBytes > 0
                        ? `${(downloadProgress.downloadedBytes / (1024 * 1024)).toFixed(1)} / ${(downloadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                        : downloadProgress.assetName}
                    </span>
                  </div>
                  <div className="mini-bar is-tall">
                    <div className="mini-bar-fill is-accent" style={{ width: `${dlPct}%` }} />
                  </div>
                </div>
              )}

              <div className="file-rows">
                <BinaryRow role="Chat server" name="llama-server.exe" path={resolvedPaths.llamaServer} onPick={() => onPickBinary("llamaServerPath", "Select llama-server.exe")} />
                <BinaryRow role="Speed test" name="llama-bench.exe" path={resolvedPaths.llamaBench} onPick={() => onPickBinary("llamaBenchPath", "Select llama-bench.exe")} />
                <BinaryRow role="Memory fitter" name="llama-fit-params.exe" path={resolvedPaths.llamaFitParams} onPick={() => onPickBinary("llamaFitParamsPath", "Select llama-fit-params.exe")} />
                <BinaryRow role="Quantizer" name="llama-quantize.exe" path={resolvedPaths.llamaQuantize} onPick={() => onPickBinary("llamaQuantizePath", "Select llama-quantize.exe")} />
                <BinaryRow role="Model catalog" name="llmfit.exe" path={resolvedPaths.llmfit} onPick={() => onPickBinary("llmfitPath", "Select llmfit.exe")} />
              </div>
            </>
          )}

          {activeEngine === "basalt" && (
            <div className="stack-gap">
              <div className="file-rows">
                <BinaryRow role="Basalt engine" name="basalt.exe" path={resolvedPaths.basalt} onPick={() => onPickBinary("basaltPath", "Select basalt.exe")} />
              </div>
              <p className="field-hint">
                Works with <span className="mono">jesdga95/basalt</span> (NVIDIA Blackwell CUDA, NVFP4/MXFP8) and the community{" "}
                <span className="mono">losingle/basalt</span> AMD ROCm fork. Place <span className="mono">.basalt</span> packages in any model folder below.
              </p>
            </div>
          )}

          {activeEngine === "magnitude" && (
            <div className="stack-gap">
              <div className="file-rows">
                <BinaryRow role="Magnitude CLI" name="magnitude.exe" path={resolvedPaths.magnitude} onPick={() => onPickBinary("magnitudePath", "Select magnitude.exe")} />
              </div>
              {magnitudeModels.length > 0 && (
                <div className="file-rows">
                  {magnitudeModels.map((m) => (
                    <div key={m.modelId} className="file-row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="binary-title-line">
                          <span className="strong small">{m.displayName}</span>
                          {m.quant && <span className="mono muted small">{m.quant}</span>}
                          <span className={`mono small ${m.loaded ? "is-ok" : m.supported ? "muted" : "is-danger"}`}>
                            {m.loaded ? "Loaded" : m.supported ? "Detected" : "Unsupported"}
                          </span>
                        </div>
                        <div className="mono small muted truncate">
                          {m.supported
                            ? `${m.modelId}${m.estTps ? ` · ~${m.estTps.toFixed(1)} tok/s` : ""}`
                            : m.unsupportedReason ?? "Not supported by Magnitude"}
                        </div>
                      </div>
                      {m.supported && onLoadMagnitudeModel && (
                        <button
                          type="button"
                          className={m.loaded ? "btn-outline is-sm" : "btn-solid is-sm"}
                          disabled={magnitudeLoadingId === m.modelId}
                          onClick={() => onLoadMagnitudeModel(m)}
                        >
                          {magnitudeLoadingId === m.modelId ? "Loading..." : m.loaded ? "Reload" : "Load"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <p className="field-hint">
                Vise auto-registers your model folders with Magnitude and loads compatible models automatically on start. Endpoint:{" "}
                <span className="mono">{apiEndpoint}</span>.
              </p>
            </div>
          )}

          {activeEngine !== "llamacpp" && activeEngine !== "basalt" && (
            <div className="stack-gap">
              {activeEngine === "ollama" && (
                <div className="file-rows">
                  <BinaryRow role="Ollama CLI (optional)" name="ollama.exe" path={resolvedPaths.ollama} onPick={() => onPickBinary("ollamaPath", "Select ollama.exe")} />
                </div>
              )}
              <div className="adv-grid">
                <label className="num-field">
                  <span>API Base URL</span>
                  <input
                    type="text"
                    className="input-num mono"
                    value={activeEngine === "openai_custom" ? settings.remoteBaseUrl ?? "" : apiEndpoint}
                    readOnly={activeEngine !== "openai_custom"}
                    placeholder="https://api.example.com/v1"
                    onChange={(e) => onChangeSettings({ remoteBaseUrl: e.target.value })}
                  />
                </label>
                <label className="num-field">
                  <span>API Key (optional)</span>
                  <input
                    type="password"
                    className="input-num mono"
                    value={settings.remoteApiKey ?? ""}
                    placeholder="Bearer token if required"
                    onChange={(e) => onChangeSettings({ remoteApiKey: e.target.value })}
                  />
                </label>
              </div>
              <div className="row-actions">
                <input
                  type="text"
                  className="input-num mono flex-1"
                  list="engine-model-list"
                  placeholder="Model ID served by this engine (e.g. qwen4-35b-a3b)"
                  value={settings.remoteModelId ?? ""}
                  onChange={(e) => onChangeSettings({ remoteModelId: e.target.value })}
                />
                <datalist id="engine-model-list">
                  {engineModels.map((id) => (
                    <option key={id} value={id} />
                  ))}
                </datalist>
                <button
                  type="button"
                  className="btn-outline is-sm"
                  onClick={() => {
                    setEngineProbeMsg("Fetching /models...");
                    void onFetchEngineModels()
                      .then((ids) => {
                        setEngineModels(ids);
                        setEngineProbeMsg(
                          ids.length === 0 ? "Connected (0 loaded models)." : `Found ${ids.length}: ${ids.slice(0, 4).join(", ")}`
                        );
                        if (ids.length > 0 && !settings.remoteModelId) {
                          onChangeSettings({ remoteModelId: ids[0] });
                        }
                      })
                      .catch((err) => setEngineProbeMsg(String(err)));
                  }}
                >
                  <IconRefresh size={16} />
                  <span>Fetch Models</span>
                </button>
              </div>
              {engineProbeMsg && <p className="field-hint mono">{engineProbeMsg}</p>}
            </div>
          )}

          <div className="hairline-sep" />

          <div className="ctrl-group">
            <label htmlFor="extra-model-dirs" className="field-label">Extra Model Folders (one per line)</label>
            <textarea
              id="extra-model-dirs"
              rows={2}
              className="input-textarea mono"
              placeholder="D:\models"
              value={extraDirsText}
              onChange={(e) => setExtraDirsText(e.target.value)}
              onBlur={() => {
                const dirs = extraDirsText
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean);
                onChangeSettings({ extraModelDirs: dirs });
              }}
            />
            <p className="field-hint">
              Auto-scans <span className="mono">~/models</span>, <span className="mono">~/Downloads</span>,{" "}
              <span className="mono">~/.lmstudio/models</span>, <span className="mono">~/.magnitude/models</span>,{" "}
              <span className="mono">VISE_MODELS_DIR</span>, and folders listed above for <span className="mono">.gguf</span> and{" "}
              <span className="mono">.basalt</span>.
            </p>
          </div>
        </section>

        {/* Developer, CLI & MCP */}
        <section className="panel stack-gap">
          <div className="panel-head-row" style={{ marginBottom: 0 }}>
            <div>
              <div className="panel-eyebrow">CLI, API & MCP SERVER</div>
              <p className="field-hint">Use Vise from any terminal, IDE, or MCP client (Cursor, Claude Desktop, VS Code, Antigravity).</p>
            </div>
            <button
              type="button"
              className="btn-outline is-sm"
              onClick={() => copyWithTick("api", apiEndpoint, "API URL copied")}
            >
              {copiedKey === "api" ? <IconCheck size={16} /> : <IconCopy size={16} />}
              <span>{copiedKey === "api" ? "Copied" : apiEndpoint}</span>
            </button>
          </div>

          <div className="ctrl-group">
            <div className="panel-head-row" style={{ marginBottom: 0 }}>
              <span className="field-label" style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                <IconTerminal size={16} />
                <span>MCP Config (stdio)</span>
              </span>
              <button
                type="button"
                className="btn-outline is-sm"
                onClick={() => copyWithTick("mcp", mcpSnippet, "MCP config copied")}
              >
                {copiedKey === "mcp" ? <IconCheck size={16} /> : <IconCopy size={16} />}
                <span>{copiedKey === "mcp" ? "Copied" : "Copy JSON"}</span>
              </button>
            </div>
            <pre className="cli-well mono">{mcpSnippet}</pre>
            <p className="field-hint mono">
              {cliExeLabel} status · {cliExeLabel} models · {cliExeLabel} squeeze model.gguf · {cliExeLabel} ask "hello"
            </p>
          </div>

          <div className="hairline-sep" />

          <div className="ctrl-group">
            <div className="panel-eyebrow">EXTERNAL MCP SERVERS (FOR CHAT TOOLS)</div>
            {mcpServers.length === 0 ? (
              <p className="field-hint">Built-in read-only workspace tools work automatically when a project folder is linked. Add extra stdio MCP servers below.</p>
            ) : (
              <div className="file-rows">
                {mcpServers.map((srv) => (
                  <div key={srv.id} className="file-row">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="binary-title-line">
                        <span className="strong small">{srv.name}</span>
                        <span className="mono muted small truncate">{srv.command} {srv.args.join(" ")}</span>
                      </div>
                      {mcpStatus[srv.id] && (
                        <div className="mono small muted" style={{ marginTop: 2 }}>{mcpStatus[srv.id]}</div>
                      )}
                    </div>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn-outline is-sm"
                        onClick={() => {
                          setMcpStatus((prev) => ({ ...prev, [srv.id]: "Checking..." }));
                          void onTestMcpServer(srv).then((msg) => {
                            setMcpStatus((prev) => ({ ...prev, [srv.id]: msg }));
                          });
                        }}
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        className={`switch ${srv.enabled ? "is-on" : ""}`}
                        role="switch"
                        aria-checked={srv.enabled}
                        aria-label={`Toggle ${srv.name}`}
                        onClick={() =>
                          onChangeSettings({
                            mcpServers: mcpServers.map((x) =>
                              x.id === srv.id ? { ...x, enabled: !x.enabled } : x
                            ),
                          })
                        }
                      >
                        <span className="switch-thumb" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn-xs"
                        aria-label={`Remove ${srv.name}`}
                        onClick={() =>
                          onChangeSettings({ mcpServers: mcpServers.filter((x) => x.id !== srv.id) })
                        }
                      >
                        <IconTrash size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mcp-add-row">
              <input
                type="text"
                className="input-num"
                placeholder="Name (e.g. git)"
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
              />
              <input
                type="text"
                className="input-num mono"
                placeholder="Command (e.g. vise-cli.exe)"
                value={mcpCmd}
                onChange={(e) => setMcpCmd(e.target.value)}
              />
              <input
                type="text"
                className="input-num mono"
                placeholder="Args (e.g. mcp)"
                value={mcpArgs}
                onChange={(e) => setMcpArgs(e.target.value)}
              />
              <button
                type="button"
                className="btn-outline is-sm"
                disabled={!mcpName.trim() || !mcpCmd.trim()}
                onClick={addMcpServer}
              >
                <IconPlus size={16} />
                <span>Add</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

const BinaryRow: React.FC<{ role: string; name: string; path: string | null; onPick: () => void }> = ({
  role,
  name,
  path,
  onPick,
}) => (
  <div className="file-row">
    <div style={{ minWidth: 0, flex: 1 }}>
      <div className="binary-title-line">
        <span className="strong small">{role}</span>
        <span className="mono muted small">{name}</span>
      </div>
      <div className={`mono small truncate ${path ? "is-ok" : "is-danger"}`}>
        {path ?? "Not found"}
      </div>
    </div>
    <button type="button" className="btn-outline is-sm" onClick={onPick}>Browse</button>
  </div>
);
