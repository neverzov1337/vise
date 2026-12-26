import React, { useMemo, useState } from "react";
import {
  buildServerArgs,
  ENGINE_META,
  formatCliCommand,
  PRESET_META,
  resolveEngineBaseUrl,
  resolveEnginePort,
  type Backend,
  type BenchResult,
  type EngineKind,
  type FitParamsResult,
  type HardwareInfo,
  type KvType,
  type LaunchConfig,
  type MemoryPlan,
  type ModelSpec,
  type SpecType,
  type SqueezePreset,
} from "../types";
import { RangeSlider, SegmentedControl, ToggleSwitch, ViseClamp } from "./Controls";
import { IconAlert, IconCheck, IconChevronDown, IconCopy, IconPlay, IconSliders, IconStop } from "./Icons";

const CTX_OPTIONS = [
  { value: 4096, label: "4K" },
  { value: 8192, label: "8K" },
  { value: 16384, label: "16K" },
  { value: 32768, label: "32K" },
  { value: 65536, label: "64K" },
];

const BACKEND_OPTIONS: Array<{ value: Backend; label: string }> = [
  { value: "Vulkan", label: "Vulkan" },
  { value: "CUDA", label: "CUDA" },
  { value: "ROCm/HIP", label: "ROCm" },
  { value: "CPU", label: "CPU" },
];

const KV_OPTIONS: Array<{ value: KvType; label: string }> = [
  { value: "f16", label: "Full" },
  { value: "f8_e4m3", label: "F8" },
  { value: "q8_0", label: "Q8" },
  { value: "q4_0", label: "Q4" },
];

const SPEC_OPTIONS: Array<{ value: SpecType; label: string }> = [
  { value: "none", label: "Off" },
  { value: "draft-mtp", label: "MTP" },
  { value: "draft-dflash", label: "DFlash" },
  { value: "draft-dflash2", label: "DFlash2" },
  { value: "ngram-mod", label: "N-gram" },
];

export const SqueezerView: React.FC<{
  activeEngine?: EngineKind;
  remoteBaseUrl?: string | null;
  models: ModelSpec[];
  drafterModels?: ModelSpec[];
  selectedModel: ModelSpec;
  onSelectModel: (m: ModelSpec) => void;
  config: LaunchConfig;
  onChangeConfig: (cfg: LaunchConfig) => void;
  onSelectPreset: (preset: SqueezePreset) => void;
  plan: MemoryPlan;
  hardware: HardwareInfo | null;
  llamaServerPath: string | null;
  llamaBenchPath: string | null;
  llamaFitParamsPath: string | null;
  basaltPath?: string | null;
  magnitudePath?: string | null;
  serverRunning: boolean;
  serverStarting?: boolean;
  serverStartElapsedSec?: number;
  serverLogs: string[];
  fitBusy: boolean;
  fitResult: FitParamsResult | null;
  benchBusy: boolean;
  benchResults: BenchResult[];
  onAutoClamp: () => void;
  onRunFitParams: () => void;
  onRunBench: () => void;
  onStartServer: () => void;
  onStopServer: () => void;
  onOpenChat?: () => void;
  onOpenSettings?: () => void;
  onSaveBat: () => void;
  onCopy: (text: string, label: string) => void;
  onClearLogs: () => void;
}> = ({
  activeEngine = "llamacpp",
  remoteBaseUrl,
  models,
  drafterModels = [],
  selectedModel,
  onSelectModel,
  config,
  onChangeConfig,
  onSelectPreset,
  plan,
  hardware,
  llamaServerPath,
  llamaBenchPath,
  llamaFitParamsPath,
  basaltPath,
  magnitudePath,
  serverRunning,
  serverStarting = false,
  serverStartElapsedSec = 0,
  serverLogs,
  fitBusy,
  fitResult,
  benchBusy,
  benchResults,
  onAutoClamp,
  onRunFitParams,
  onRunBench,
  onStartServer,
  onStopServer,
  onOpenChat,
  onOpenSettings,
  onSaveBat,
  onCopy,
  onClearLogs,
}) => {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [copied, setCopied] = useState(false);

  const engineMeta = ENGINE_META[activeEngine];
  const effectivePort = resolveEnginePort(activeEngine, config.port);
  const apiUrl = resolveEngineBaseUrl(activeEngine, config.port, remoteBaseUrl);
  const isLlama = activeEngine === "llamacpp";

  const cliCmd = useMemo(() => {
    if (activeEngine === "basalt") {
      const exe = basaltPath ? (basaltPath.includes(" ") ? `"${basaltPath}"` : basaltPath) : "basalt.exe";
      const modelArg = selectedModel.filePath
        ? selectedModel.filePath.includes(" ")
          ? `"${selectedModel.filePath}"`
          : selectedModel.filePath
        : "model.basalt";
      return `${exe} serve ${modelArg} --host 127.0.0.1 --port ${effectivePort}`;
    }
    if (activeEngine === "magnitude") {
      const exe = magnitudePath
        ? magnitudePath.includes(" ")
          ? `"${magnitudePath}"`
          : magnitudePath
        : "magnitude.exe";
      return `MAGNITUDE_PORT=${effectivePort} ${exe} serve`;
    }
    if (!isLlama) {
      return `GET ${apiUrl}/models`;
    }
    return formatCliCommand(llamaServerPath, selectedModel, config);
  }, [activeEngine, apiUrl, basaltPath, config, effectivePort, isLlama, llamaServerPath, magnitudePath, selectedModel]);

  const effectiveSpec: SpecType =
    config.specType ?? (config.ngramSpec ? "ngram-mod" : "none");

  const maxThreads = Math.max(1, hardware?.logicalThreads ?? 16);
  const args = buildServerArgs(selectedModel, config);
  const latestMeasured = [...benchResults].reverse().find((r) => typeof r.tgTps === "number")?.tgTps ?? null;

  const copyCmd = () => {
    onCopy(cliCmd, "Command copied");
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const layerReadout =
    config.nGpuLayers >= selectedModel.blockCount
      ? "All on GPU"
      : config.nGpuLayers === 0
        ? "CPU only"
        : `${config.nGpuLayers} / ${selectedModel.blockCount} on GPU`;

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1 className="page-title">Squeezer</h1>
            <p className="page-sub">
              Fit models comfortably in memory and dial in speed. Engine:{" "}
              <span className="strong">{engineMeta.label}</span>
              {onOpenSettings && (
                <>
                  {" · "}
                  <button type="button" className="link-btn" onClick={onOpenSettings}>
                    Switch
                  </button>
                </>
              )}
            </p>
          </div>
          <div className="row-actions">
            {serverRunning && engineMeta.managedBinary ? (
              <button type="button" className="btn-danger" onClick={onStopServer}>
                <IconStop size={16} />
                <span>Stop Server</span>
              </button>
            ) : engineMeta.managedBinary ? (
              <button
                type="button"
                className="btn-solid"
                onClick={onStartServer}
                disabled={serverStarting}
              >
                <IconPlay size={16} />
                <span>
                  {serverStarting
                    ? `Starting${serverStartElapsedSec > 0 ? ` ${serverStartElapsedSec}s...` : "..."}`
                    : `Start ${engineMeta.label}`}
                </span>
              </button>
            ) : (
              <button type="button" className="btn-outline" onClick={onStartServer}>
                Check Connection
              </button>
            )}
          </div>
        </div>

        {(serverRunning || serverStarting) && (
          <div className={`inline-banner ${serverRunning ? "is-ok" : "is-neutral"}`}>
            <span className={serverRunning ? "live-dot" : "verdict-dot"} aria-hidden="true" />
            <span className="mono flex-1">
              {serverRunning
                ? `${engineMeta.label} online at ${apiUrl}${plan.llamaRamGb > 0.15 ? ` · ${plan.llamaRamGb.toFixed(1)} GB RAM` : ""}`
                : `Loading ${engineMeta.label}${isLlama ? ` (${selectedModel.name})` : ""}... ${serverStartElapsedSec}s elapsed`}
            </span>
            {serverRunning && (
              <div className="row-actions">
                <button
                  type="button"
                  className="btn-outline is-sm"
                  onClick={() => onCopy(apiUrl, "API URL copied")}
                >
                  <IconCopy size={16} />
                  <span>Copy URL</span>
                </button>
                {onOpenChat && (
                  <button type="button" className="btn-solid is-sm" onClick={onOpenChat}>
                    Open Chat
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* 4 clean human-readable presets */}
        <div className="preset-strip" role="group" aria-label="Speed presets">
          {(Object.keys(PRESET_META) as SqueezePreset[]).map((key) => {
            const active = config.preset === key;
            return (
              <button
                key={key}
                type="button"
                className={`preset-card ${active ? "is-active" : ""}`}
                onClick={() => onSelectPreset(key)}
              >
                <span className="preset-card-title">{PRESET_META[key].label}</span>
                <span className="preset-card-desc">{PRESET_META[key].desc}</span>
              </button>
            );
          })}
        </div>

        {/* Calm 2-column core: essential controls left, luminous memory overview right */}
        <div className="squeezer-grid">
          <div className="panel controls-panel">
            <div className="ctrl-group">
              <label htmlFor="sq-model" className="field-label">Model</label>
              <div className="select-wrap">
                <select
                  id="sq-model"
                  className="input-select"
                  value={selectedModel.id}
                  onChange={(e) => {
                    const found = models.find((m) => m.id === e.target.value);
                    if (found) onSelectModel(found);
                  }}
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.quant}
                    </option>
                  ))}
                </select>
                <IconChevronDown size={16} className="select-chevron" />
              </div>
            </div>

            <div className="ctrl-group">
              <span className="field-label">Context</span>
              <SegmentedControl
                ariaLabel="Context size"
                options={CTX_OPTIONS}
                value={config.ctxSize}
                onChange={(ctxSize) => onChangeConfig({ ...config, ctxSize })}
                compact
              />
            </div>

            {config.backend !== "CPU" &&
              (selectedModel.isMoe ? (
                <RangeSlider
                  label="Experts in RAM"
                  value={config.nCpuMoe}
                  min={0}
                  max={Math.max(1, selectedModel.blockCount)}
                  displayValue={`${config.nCpuMoe} / ${selectedModel.blockCount}`}
                  onChange={(nCpuMoe) => onChangeConfig({ ...config, nCpuMoe, useFitFlag: false })}
                />
              ) : (
                <RangeSlider
                  label="GPU Layers"
                  value={config.nGpuLayers}
                  min={0}
                  max={Math.max(1, selectedModel.blockCount)}
                  displayValue={layerReadout}
                  onChange={(nGpuLayers) => onChangeConfig({ ...config, nGpuLayers, useFitFlag: false })}
                />
              ))}

            <div className="ctrl-group">
              <span className="field-label">Cache Precision</span>
              <SegmentedControl
                ariaLabel="Cache precision"
                options={KV_OPTIONS}
                value={config.kvType}
                onChange={(kvType) =>
                  onChangeConfig({
                    ...config,
                    kvType,
                    flashAttn: kvType === "f16" ? config.preset !== "fast" : true,
                  })
                }
                compact
              />
            </div>

            <div className="row-actions" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn-outline flex-1"
                disabled={fitBusy}
                onClick={llamaFitParamsPath && selectedModel.filePath ? onRunFitParams : onAutoClamp}
              >
                {fitBusy ? "Fitting..." : "Auto-Fit"}
              </button>
              <button
                type="button"
                className="btn-outline flex-1"
                disabled={!llamaBenchPath || !selectedModel.filePath || benchBusy}
                onClick={onRunBench}
              >
                {benchBusy ? "Testing..." : "Speed Test"}
              </button>
            </div>
          </div>

          <div className="squeezer-right">
            <ViseClamp
              plan={plan}
              modelName={selectedModel.name}
              quant={selectedModel.quant}
              measuredTps={latestMeasured}
              lazyShardGb={selectedModel.lazyShardGb ?? 0}
            />

            {fitResult && (
              <div className={`inline-banner ${fitResult.ok ? "is-ok" : "is-danger"}`}>
                {fitResult.ok ? <IconCheck size={16} /> : <IconAlert size={16} />}
                <span className="mono">
                  {fitResult.ok
                    ? [
                        `Fitted: ${fitResult.ngl === -1 ? "all layers on GPU" : `ngl=${fitResult.ngl ?? "auto"}`}`,
                        fitResult.nCpuMoe ? `${fitResult.nCpuMoe} MoE in RAM` : null,
                        fitResult.vramModelMib !== null
                          ? `VRAM ${(((fitResult.vramModelMib ?? 0) + (fitResult.vramKvMib ?? 0) + (fitResult.vramComputeMib ?? 0)) / 1024).toFixed(2)} GiB`
                          : null,
                        fitResult.hostModelMib
                          ? `RAM ${(((fitResult.hostModelMib ?? 0) + (fitResult.hostComputeMib ?? 0)) / 1024).toFixed(2)} GiB`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : fitResult.error ?? "Auto-Fit failed"}
                </span>
              </div>
            )}

            {benchResults.length > 0 && (
              <section className="panel table-panel">
                <table className="clean-table">
                  <thead>
                    <tr>
                      <th>Profile</th>
                      <th>Prompt</th>
                      <th>Generation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {benchResults.map((r, i) => {
                      const base = benchResults[0];
                      const ppDelta =
                        i > 0 && base?.ppTps && r.ppTps
                          ? Math.round(((r.ppTps - base.ppTps) / base.ppTps) * 100)
                          : null;
                      const tgDelta =
                        i > 0 && base?.tgTps && r.tgTps
                          ? Math.round(((r.tgTps - base.tgTps) / base.tgTps) * 100)
                          : null;
                      return (
                        <tr key={i}>
                          <td className="strong">{r.label}</td>
                          <td className="mono">
                            {r.ppTps !== null ? `${r.ppTps.toFixed(1)} tok/s` : r.error ?? "N/A"}
                            {ppDelta !== null && (
                              <span className={`bench-delta ${ppDelta >= 0 ? "is-ok" : "is-warn"}`}>
                                {ppDelta >= 0 ? ` +${ppDelta}%` : ` ${ppDelta}%`}
                              </span>
                            )}
                          </td>
                          <td className={`mono ${r.tgTps !== null ? "is-ok" : ""}`}>
                            {r.tgTps !== null ? `${r.tgTps.toFixed(1)} tok/s` : "N/A"}
                            {tgDelta !== null && (
                              <span className={`bench-delta ${tgDelta >= 0 ? "is-ok" : "is-warn"}`}>
                                {tgDelta >= 0 ? ` +${tgDelta}%` : ` ${tgDelta}%`}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>
            )}
          </div>
        </div>

        {/* Collapsible Advanced drawer so the main screen stays ultra clean */}
        <section className="panel adv-panel">
          <button
            type="button"
            className="adv-toggle"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            <span className="adv-title">
              <IconSliders size={16} />
              <span>Advanced</span>
              <span className="adv-meta mono">{config.backend} · {args.length} args</span>
            </span>
            <IconChevronDown size={16} className={advancedOpen ? "is-rot" : ""} />
          </button>

          {advancedOpen && (
            <div className="adv-body">
              <div className="adv-grid">
                <div className="stack-gap">
                  <div className="ctrl-group">
                    <span className="field-label">Backend</span>
                    <SegmentedControl
                      ariaLabel="Backend"
                      options={BACKEND_OPTIONS}
                      value={config.backend}
                      onChange={(backend) => onChangeConfig({ ...config, backend })}
                      compact
                    />
                  </div>

                  <div className="num-grid">
                    <label className="num-field">
                      <span>Threads</span>
                      <input
                        type="number"
                        className="input-num mono"
                        min={1}
                        max={maxThreads}
                        value={config.threads}
                        onChange={(e) => onChangeConfig({ ...config, threads: Math.max(1, Math.min(maxThreads, Number(e.target.value) || 1)) })}
                      />
                    </label>
                    <label className="num-field">
                      <span>Batch</span>
                      <input
                        type="number"
                        className="input-num mono"
                        min={128}
                        max={4096}
                        step={128}
                        value={config.batchSize}
                        onChange={(e) => onChangeConfig({ ...config, batchSize: Math.max(128, Number(e.target.value) || 2048) })}
                      />
                    </label>
                    <label className="num-field">
                      <span>Ubatch</span>
                      <input
                        type="number"
                        className="input-num mono"
                        min={128}
                        max={2048}
                        step={128}
                        value={config.ubatchSize}
                        onChange={(e) => onChangeConfig({ ...config, ubatchSize: Math.max(128, Number(e.target.value) || 512) })}
                      />
                    </label>
                    <label className="num-field">
                      <span>VRAM Margin (GB)</span>
                      <input
                        type="number"
                        className="input-num mono"
                        min={0.3}
                        max={6}
                        step={0.1}
                        value={config.osVramReserveGb}
                        onChange={(e) => onChangeConfig({ ...config, osVramReserveGb: Math.max(0.2, Number(e.target.value) || 1.0) })}
                      />
                    </label>
                  </div>
                </div>

                <div className="adv-toggles">
                  <ToggleSwitch
                    checked={config.flashAttn}
                    onChange={(flashAttn) => onChangeConfig({ ...config, flashAttn })}
                    label="Flash Attention"
                    hint="Faster decode on long context"
                  />
                  <ToggleSwitch
                    checked={config.singleSlot}
                    onChange={(singleSlot) => onChangeConfig({ ...config, singleSlot })}
                    label="Single Slot"
                    hint="Saves VRAM (-np 1)"
                  />
                  <ToggleSwitch
                    checked={config.kvUnified}
                    onChange={(kvUnified) => onChangeConfig({ ...config, kvUnified })}
                    label="Unified Cache"
                    hint="--kv-unified"
                  />
                  <ToggleSwitch
                    checked={config.jinja}
                    onChange={(jinja) => onChangeConfig({ ...config, jinja })}
                    label="Jinja Templates"
                    hint="Chat & tool formatting"
                  />
                  <ToggleSwitch
                    checked={config.useFitFlag}
                    onChange={(useFitFlag) => onChangeConfig({ ...config, useFitFlag })}
                    label="Runtime Auto-Fit"
                    hint="--fit on"
                  />
                  <ToggleSwitch
                    checked={config.noMmap}
                    onChange={(noMmap) =>
                      onChangeConfig({ ...config, noMmap, lazyEngram: noMmap ? false : config.lazyEngram })
                    }
                    label="Disable mmap"
                    hint="Prevents RAM thrashing"
                  />
                  <ToggleSwitch
                    checked={Boolean(config.highPriority)}
                    onChange={(highPriority) => onChangeConfig({ ...config, highPriority })}
                    label="High Priority"
                    hint="Lower jitter from background apps"
                  />
                  <ToggleSwitch
                    checked={Boolean(config.lazyEngram)}
                    onChange={(lazyEngram) =>
                      onChangeConfig({ ...config, lazyEngram, noMmap: lazyEngram ? false : config.noMmap })
                    }
                    label="Lazy Engram (Qwen4)"
                    hint="Reads n-gram table from SSD on demand"
                  />
                </div>
              </div>

              {isLlama && (
                <>
                  <div className="hairline-sep" />
                  <div className="stack-gap">
                    <div className="ctrl-group">
                      <span className="field-label">Speculative Decoding</span>
                      <SegmentedControl
                        ariaLabel="Speculative decoding"
                        options={SPEC_OPTIONS}
                        value={effectiveSpec}
                        onChange={(specType) =>
                          onChangeConfig({
                            ...config,
                            specType,
                            ngramSpec: specType === "ngram-mod",
                          })
                        }
                        compact
                      />
                    </div>
                    {(effectiveSpec === "draft-mtp" ||
                      effectiveSpec === "draft-dflash" ||
                      effectiveSpec === "draft-dflash2") && (
                      <div className="adv-grid">
                        <div className="ctrl-group">
                          <label htmlFor="sq-draft" className="field-label">
                            Draft Model (optional -md)
                          </label>
                          <div className="select-wrap">
                            <select
                              id="sq-draft"
                              className="input-select"
                              value={config.draftModelPath ?? ""}
                              onChange={(e) =>
                                onChangeConfig({
                                  ...config,
                                  draftModelPath: e.target.value || null,
                                })
                              }
                            >
                              <option value="">Built-in head (no external file)</option>
                              {drafterModels.map((dm) => (
                                <option key={dm.id} value={dm.filePath ?? ""}>
                                  {dm.name} · {dm.sizeGb.toFixed(2)} GB
                                </option>
                              ))}
                            </select>
                            <IconChevronDown size={16} className="select-chevron" />
                          </div>
                        </div>
                        <div className="num-grid">
                          <label className="num-field">
                            <span>Draft Tokens</span>
                            <input
                              type="number"
                              className="input-num mono"
                              min={1}
                              max={12}
                              value={config.draftMax ?? 2}
                              onChange={(e) =>
                                onChangeConfig({
                                  ...config,
                                  draftMax: Math.max(1, Math.min(12, Number(e.target.value) || 2)),
                                })
                              }
                            />
                          </label>
                          <label className="num-field">
                            <span>Draft GPU Layers</span>
                            <input
                              type="number"
                              className="input-num mono"
                              min={0}
                              max={99}
                              value={config.draftGpuLayers ?? 99}
                              onChange={(e) =>
                                onChangeConfig({
                                  ...config,
                                  draftGpuLayers: Math.max(0, Math.min(99, Number(e.target.value) || 0)),
                                })
                              }
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="hairline-sep" />

              <div className="panel-head-row" style={{ marginBottom: 8 }}>
                <span className="field-label">Launch Command</span>
                <div className="row-actions">
                  <button type="button" className="btn-outline is-sm" onClick={copyCmd}>
                    {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                    <span>{copied ? "Copied" : "Copy"}</span>
                  </button>
                  <button type="button" className="btn-outline is-sm" onClick={onSaveBat}>
                    Export .bat
                  </button>
                  <button type="button" className="btn-outline is-sm" onClick={() => setShowLogs((v) => !v)}>
                    {showLogs ? "Hide Logs" : `Logs (${serverLogs.length})`}
                  </button>
                </div>
              </div>
              <pre className="cli-well mono">{cliCmd}</pre>

              {showLogs && (
                <div className="server-log-box mono">
                  <div className="server-log-head">
                    <span>Server Output</span>
                    {serverLogs.length > 0 && (
                      <button type="button" className="link-btn" onClick={onClearLogs}>
                        Clear
                      </button>
                    )}
                  </div>
                  {serverLogs.length === 0 ? (
                    <div className="muted">No output yet.</div>
                  ) : (
                    serverLogs.map((l, i) => (
                      <div key={i} className={/error|fail|oom/i.test(l) ? "is-danger" : ""}>
                        {l}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
