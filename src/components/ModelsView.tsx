import React, { useMemo, useState } from "react";
import {
  formatQuantizeCommand,
  llmfitToModelSpec,
  type LlmfitRecommendation,
  type ModelSpec,
} from "../types";
import { SegmentedControl } from "./Controls";
import { IconAlert, IconCopy, IconFolder, IconPlay, IconRefresh, IconSearch, IconStop } from "./Icons";

type ModelsSubTab = "local" | "llmfit" | "press";
type ModelFilter = "all" | "coding" | "tool_use" | "moe" | "gpu";
const QUANT_LIST = ["IQ2_XXS", "IQ3_M", "Q3_K_M", "IQ4_XS", "Q4_K_M", "Q5_K_M", "Q6_K"];

export const ModelsView: React.FC<{
  localModels: ModelSpec[];
  selectedModelId: string;
  llmfitPath: string | null;
  llmfitModels: LlmfitRecommendation[];
  llmfitLoading: boolean;
  llmfitError: string | null;
  quantizePath: string | null;
  threads: number;
  pressInput: string | null;
  pressOutput: string | null;
  pressImatrix: string | null;
  pressQuant: string;
  pressRunning: boolean;
  pressPct: number;
  pressLabel: string;
  pressLogs: string[];
  onRefreshLocal: () => void;
  onPickGguf: () => void;
  onUseModel: (m: ModelSpec, goChat?: boolean) => void;
  onRefreshLlmfit: () => void;
  onPickLlmfit: () => void;
  onPickPressInput: () => void;
  onPickPressOutput: () => void;
  onPickPressImatrix: () => void;
  onChangePressQuant: (q: string) => void;
  onRunPress: () => void;
  onStopPress: () => void;
  onCopy: (text: string, label: string) => void;
}> = ({
  localModels,
  selectedModelId,
  llmfitPath,
  llmfitModels,
  llmfitLoading,
  llmfitError,
  quantizePath,
  threads,
  pressInput,
  pressOutput,
  pressImatrix,
  pressQuant,
  pressRunning,
  pressPct,
  pressLabel,
  pressLogs,
  onRefreshLocal,
  onPickGguf,
  onUseModel,
  onRefreshLlmfit,
  onPickLlmfit,
  onPickPressInput,
  onPickPressOutput,
  onPickPressImatrix,
  onChangePressQuant,
  onRunPress,
  onStopPress,
  onCopy,
}) => {
  const [sub, setSub] = useState<ModelsSubTab>("local");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ModelFilter>("all");
  const [expanded, setExpanded] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return llmfitModels
      .filter((m) => {
        if (q && !`${m.name} ${m.use_case ?? ""} ${m.category ?? ""}`.toLowerCase().includes(q)) return false;
        if (filter === "coding") return `${m.category ?? ""} ${m.use_case ?? ""} ${m.name}`.toLowerCase().includes("cod") || m.name.toLowerCase().includes("qwen");
        if (filter === "tool_use") return m.capabilities.some((c) => c.toLowerCase().includes("tool"));
        if (filter === "moe") return m.is_moe;
        if (filter === "gpu") return (m.run_mode ?? "").toLowerCase() === "gpu";
        return true;
      })
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }, [llmfitModels, query, filter]);

  const quantCmd = useMemo(
    () => formatQuantizeCommand(quantizePath, pressInput, pressOutput, pressImatrix, pressQuant, threads),
    [quantizePath, pressInput, pressOutput, pressImatrix, pressQuant, threads]
  );

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1 className="page-title">Models</h1>
            <p className="page-sub">Local GGUF & Basalt library, llmfit catalog, and GGUF quantizer.</p>
          </div>
          <SegmentedControl
            ariaLabel="Models section"
            options={[
              { value: "local", label: `Local (${localModels.length})` },
              { value: "llmfit", label: "llmfit" },
              { value: "press", label: "Quantize" },
            ]}
            value={sub}
            onChange={setSub}
          />
        </div>

        {sub === "local" && (
          <section className="panel">
            <div className="panel-head-row">
              <div className="panel-eyebrow">LOCAL MODELS</div>
              <div className="row-actions">
                <button type="button" className="btn-outline is-sm" onClick={onRefreshLocal}>
                  <IconRefresh size={16} />
                  <span>Rescan</span>
                </button>
                <button type="button" className="btn-solid is-sm" onClick={onPickGguf}>
                  <IconFolder size={16} />
                  <span>Add model</span>
                </button>
              </div>
            </div>

            {localModels.length === 0 ? (
              <div className="bench-empty">
                No local .gguf files found yet. Add a model file or drag and drop a .gguf onto the window.
              </div>
            ) : (
              <div className="local-list">
                {localModels.map((m) => {
                  const active = m.id === selectedModelId;
                  return (
                    <div key={m.id} className={`local-row ${active ? "is-active" : ""}`}>
                      <div className="local-meta">
                        <span className="strong">
                          {m.name} <span className="chip-plain mono">{m.quant}</span>
                        </span>
                        <span className="mono muted small truncate">{m.filePath}</span>
                        <span className="small muted">{m.activeNote}</span>
                      </div>
                      <span className="mono nowrap">{m.sizeGb.toFixed(2)} GB</span>
                      <div className="row-actions">
                        <button type="button" className="btn-outline is-sm" onClick={() => onUseModel(m, false)}>
                          Squeeze
                        </button>
                        <button
                          type="button"
                          className={active ? "btn-solid is-sm" : "btn-outline is-sm"}
                          onClick={() => onUseModel(m, true)}
                        >
                          Chat
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {sub === "llmfit" && (
          <div className="stack-gap">
            <div className="toolbar-row">
              <div className="search-box">
                <IconSearch size={16} />
                <label htmlFor="llmfit-search" className="sr-only">Search models</label>
                <input
                  id="llmfit-search"
                  type="text"
                  placeholder="Search models or task..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <SegmentedControl
                ariaLabel="Filter models"
                options={[
                  { value: "all", label: "All" },
                  { value: "coding", label: "Code" },
                  { value: "tool_use", label: "Tools" },
                  { value: "moe", label: "MoE" },
                  { value: "gpu", label: "GPU" },
                ]}
                value={filter}
                onChange={setFilter}
                compact
              />
              <button type="button" className="btn-outline is-sm" onClick={onRefreshLlmfit} disabled={llmfitLoading}>
                <IconRefresh size={16} />
                <span>{llmfitLoading ? "Scanning..." : "Refresh"}</span>
              </button>
            </div>

            {!llmfitPath && llmfitModels.length === 0 && (
              <div className="inline-banner is-danger">
                <IconAlert size={16} />
                <span>llmfit.exe not found automatically.</span>
                <button type="button" className="btn-outline is-sm" onClick={onPickLlmfit}>Locate llmfit.exe</button>
              </div>
            )}

            {llmfitError && (
              <div className="inline-banner is-danger">
                <IconAlert size={16} />
                <span>{llmfitError}</span>
              </div>
            )}

            {filtered.length > 0 && (
              <section className="panel table-panel">
                <table className="clean-table">
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Quant</th>
                      <th>Memory</th>
                      <th>llmfit est.*</th>
                      <th>Mode</th>
                      <th>Score</th>
                      <th aria-label="Action" />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((rec) => {
                      const isOpen = expanded === rec.name;
                      const fitOk = ["good", "perfect"].includes((rec.fit_label ?? "").toLowerCase());
                      return (
                        <React.Fragment key={rec.name}>
                          <tr className={`clickable-row ${isOpen ? "is-open" : ""}`} onClick={() => setExpanded(isOpen ? null : rec.name)}>
                            <td>
                              <div className="model-cell">
                                <span className="strong">{rec.name}</span>
                                <span className="small muted">{rec.parameter_count ?? ""}{rec.is_moe ? " · MoE" : ""}{rec.use_case ? ` · ${rec.use_case}` : ""}</span>
                              </div>
                            </td>
                            <td className="mono nowrap"><span className="chip-plain">{rec.best_quant ?? rec.quantization ?? "?"}</span></td>
                            <td className="mono nowrap">{rec.memory_required_gb != null ? `${rec.memory_required_gb.toFixed(1)} GB` : "?"}</td>
                            <td className="mono nowrap">{rec.estimated_tps != null ? `~${rec.estimated_tps.toFixed(1)} tok/s` : "?"}</td>
                            <td className={`nowrap ${fitOk ? "is-ok" : "is-warn"}`}>{rec.run_mode ?? "?"} · {rec.fit_label ?? "?"}</td>
                            <td className="mono nowrap">{rec.score != null ? rec.score.toFixed(1) : "?"}</td>
                            <td>
                              <button
                                type="button"
                                className="btn-outline is-sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onUseModel(llmfitToModelSpec(rec), false);
                                }}
                              >
                                Tune
                              </button>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="detail-row">
                              <td colSpan={7}>
                                <div className="detail-grid">
                                  <ul className="detail-notes">
                                    {rec.notes.map((n, i) => <li key={i}>{n}</li>)}
                                  </ul>
                                  <div className="mono small muted detail-kv">
                                    <span>Native ctx: {rec.context_length?.toLocaleString("en-US") ?? "?"}</span>
                                    <span>Usable ctx: {rec.usable_context?.toLocaleString("en-US") ?? "?"}</span>
                                    <span>Disk size: {rec.disk_size_gb?.toFixed(1) ?? "?"} GB</span>
                                    <span>License: {rec.license ?? "unspecified"}</span>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
                <p className="table-note">* Values reported by llmfit recommendation database (estimated), not live measurements.</p>
              </section>
            )}
          </div>
        )}

        {sub === "press" && (
          <div className="stack-gap">
            <section className="panel">
              <div className="panel-head-row">
                <div>
                  <div className="panel-eyebrow">GGUF QUANTIZER (LLAMA-QUANTIZE)</div>
                  <p className="field-hint">Compress an F16/Q8 GGUF into smaller quants with optional imatrix calibration.</p>
                </div>
                {pressRunning ? (
                  <button type="button" className="btn-danger" onClick={onStopPress}>
                    <IconStop size={16} />
                    <span>Abort</span>
                  </button>
                ) : (
                  <button type="button" className="btn-solid" onClick={onRunPress} disabled={!quantizePath}>
                    <IconPlay size={16} />
                    <span>Quantize</span>
                  </button>
                )}
              </div>

              {!quantizePath && (
                <div className="inline-banner is-danger" style={{ marginBottom: 12 }}>
                  <IconAlert size={16} />
                  <span>llama-quantize.exe not configured. Set its path in Settings.</span>
                </div>
              )}

              <div className="file-rows">
                <div className="file-row">
                  <div>
                    <div className="panel-eyebrow">INPUT GGUF</div>
                    <div className="mono small muted">{pressInput ?? "Not selected"}</div>
                  </div>
                  <button type="button" className="btn-outline is-sm" onClick={onPickPressInput}>Browse</button>
                </div>
                <div className="file-row">
                  <div>
                    <div className="panel-eyebrow">OUTPUT GGUF</div>
                    <div className="mono small muted">{pressOutput ?? `Auto (model-${pressQuant}.gguf)`}</div>
                  </div>
                  <button type="button" className="btn-outline is-sm" onClick={onPickPressOutput}>Choose</button>
                </div>
                <div className="file-row">
                  <div>
                    <div className="panel-eyebrow">IMATRIX (OPTIONAL)</div>
                    <div className="mono small muted">{pressImatrix ?? "None"}</div>
                  </div>
                  <button type="button" className="btn-outline is-sm" onClick={onPickPressImatrix}>Browse</button>
                </div>
              </div>

              <div className="ctrl-group" style={{ marginTop: 14 }}>
                <span className="field-label">Target Quant</span>
                <SegmentedControl
                  ariaLabel="Target quant"
                  options={QUANT_LIST.map((q) => ({ value: q, label: q }))}
                  value={pressQuant}
                  onChange={onChangePressQuant}
                />
              </div>

              <div className="panel-head-row" style={{ marginTop: 14 }}>
                <span className="panel-eyebrow">COMMAND</span>
                <button type="button" className="btn-outline is-sm" onClick={() => onCopy(quantCmd, "Quantize command copied")}>
                  <IconCopy size={16} />
                  <span>Copy</span>
                </button>
              </div>
              <pre className="cli-well mono">{quantCmd}</pre>

              {(pressRunning || pressPct > 0) && (
                <div className="progress-block">
                  <div className="progress-head">
                    <span>{pressRunning ? "Quantizing..." : "Last run"}</span>
                    <span className="mono muted">{pressLabel || `${pressPct.toFixed(0)}%`}</span>
                  </div>
                  <div className="mini-bar is-tall">
                    <div className="mini-bar-fill is-accent" style={{ width: `${pressPct}%` }} />
                  </div>
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-eyebrow" style={{ marginBottom: 8 }}>OUTPUT</div>
              <div className="server-log-box is-flush mono">
                {pressLogs.length === 0 ? (
                  <span className="muted">Output appears here when quantization runs.</span>
                ) : (
                  pressLogs.map((l, i) => <div key={i}>{l}</div>)
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
