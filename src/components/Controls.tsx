import React from "react";
import type { MemoryPlan } from "../types";

export const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
}> = ({ checked, onChange, label, hint }) => {
  const id = React.useId();
  return (
    <div className="toggle-row">
      <div className="toggle-copy">
        <label htmlFor={id} className="toggle-label">
          {label}
        </label>
        {hint && <span className="toggle-hint">{hint}</span>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        className={`switch ${checked ? "is-on" : ""}`}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
    </div>
  );
};

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  compact,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  compact?: boolean;
}) {
  return (
    <div className={`seg ${compact ? "is-compact" : ""}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={active}
            className={`seg-btn ${active ? "is-active" : ""}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export const RangeSlider: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue: string;
  hint?: string;
  onChange: (next: number) => void;
}> = ({ label, value, min, max, step = 1, displayValue, hint, onChange }) => {
  const id = React.useId();
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="slider-block">
      <div className="slider-head">
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        <span className="slider-readout mono">{displayValue}</span>
      </div>
      <div className="slider-wrap">
        <div className="slider-rail">
          <div className="slider-fill" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        </div>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="slider-input"
        />
      </div>
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
};

interface SegmentSpec {
  key: string;
  gb: number;
  color: string;
}

const ClampTrack: React.FC<{
  title: string;
  usedGb: number;
  totalGb: number;
  segments: SegmentSpec[];
  softOverflow?: boolean;
}> = ({ title, usedGb, totalGb, segments, softOverflow = false }) => {
  const hasCap = totalGb > 0.05;
  const cap = hasCap ? totalGb : Math.max(1, usedGb);
  const overflow = hasCap && usedGb > totalGb;
  const scaleMax = overflow ? Math.max(usedGb, cap * 1.12) : cap;

  let cursor = 0;
  const rendered: Array<{ key: string; left: number; width: number; color: string; isOverflow: boolean }> = [];
  for (const seg of segments) {
    if (seg.gb <= 0.005) continue;
    const widthPct = (seg.gb / scaleMax) * 100;
    const start = cursor;
    const end = Math.min(100, cursor + widthPct);
    const capPct = (cap / scaleMax) * 100;
    if (end <= capPct) {
      rendered.push({ key: seg.key, left: start, width: end - start, color: seg.color, isOverflow: false });
    } else {
      if (start < capPct) {
        rendered.push({ key: `${seg.key}-in`, left: start, width: capPct - start, color: seg.color, isOverflow: false });
      }
      const ovStart = Math.max(start, capPct);
      rendered.push({
        key: `${seg.key}-ov`,
        left: ovStart,
        width: end - ovStart,
        color: softOverflow ? "var(--warn)" : "var(--danger)",
        isOverflow: true,
      });
    }
    cursor = end;
  }

  return (
    <div className="clamp-group">
      <div className="clamp-head">
        <span className="clamp-title">{title}</span>
        <span className={`clamp-num mono ${overflow ? (softOverflow ? "is-warn" : "is-danger") : ""}`}>
          <strong>{usedGb.toFixed(1)}</strong>
          <span className="muted"> / {hasCap ? `${totalGb.toFixed(1)} GB` : "?"}</span>
        </span>
      </div>
      <div className="clamp-well" role="img" aria-label={`${title}: ${usedGb.toFixed(1)} of ${totalGb.toFixed(1)} GB`}>
        {rendered.map((r) => (
          <div
            key={r.key}
            className={`clamp-seg ${r.isOverflow ? (softOverflow ? "is-overflow-soft" : "is-overflow") : ""}`}
            style={{
              left: `${r.left}%`,
              width: `${r.width}%`,
              background: r.isOverflow ? undefined : r.color,
            }}
          />
        ))}
      </div>
    </div>
  );
};

export const ViseClamp: React.FC<{
  plan: MemoryPlan;
  modelName: string;
  quant: string;
  measuredTps?: number | null;
  lazyShardGb?: number;
}> = ({ plan, modelName, quant, measuredTps, lazyShardGb = 0 }) => {
  const verdictClass =
    plan.verdict === "vram"
      ? "is-ok"
      : plan.verdict === "hybrid" || plan.verdict === "paged"
        ? "is-warn"
        : "is-danger";

  return (
    <section className="panel caliper-panel" aria-label="Memory overview">
      <div className="caliper-top">
        <div className="caliper-title-row">
          <h2 className="caliper-name">{modelName}</h2>
          <span className="mono chip-plain">{quant}</span>
          {lazyShardGb > 0.1 && (
            <span className="mono chip-plain" title="Secondary GGUF shard loaded lazily from SSD">
              +{lazyShardGb.toFixed(1)}G SSD
            </span>
          )}
        </div>
        <div className={`verdict-chip ${verdictClass}`}>
          <span className="verdict-dot" aria-hidden="true" />
          <span>{plan.verdictTitle}</span>
        </div>
      </div>

      <div className="caliper-stats">
        <div className="caliper-stat">
          <span className="stat-big mono">
            {plan.vramUsedGb.toFixed(1)}
            <span className="stat-unit"> / {plan.vramTotalGb > 0 ? plan.vramTotalGb.toFixed(1) : "?"} GB</span>
          </span>
          <span className="stat-label">VRAM</span>
        </div>
        <div className="caliper-stat">
          <span className="stat-big mono">
            {plan.ramUsedGb.toFixed(1)}
            <span className="stat-unit"> / {plan.ramTotalGb > 0 ? plan.ramTotalGb.toFixed(1) : "?"} GB</span>
          </span>
          <span className="stat-label">
            RAM{plan.llamaRamGb > 0.15 ? ` (excl. ${plan.llamaRamGb.toFixed(1)}G server)` : ""}
          </span>
        </div>
        <div className="caliper-stat">
          <span className={`stat-big mono ${typeof measuredTps === "number" ? "is-ok" : ""}`}>
            {typeof measuredTps === "number"
              ? `${measuredTps.toFixed(1)}`
              : plan.estimatedTps !== null
                ? `~${plan.estimatedTps.toFixed(0)}`
                : "N/A"}
            <span className="stat-unit"> tok/s</span>
          </span>
          <span className="stat-label">{typeof measuredTps === "number" ? "Measured" : "Est. speed"}</span>
        </div>
      </div>

      <div className="clamp-tracks">
        <ClampTrack
          title="GPU Memory (VRAM)"
          usedGb={plan.vramUsedGb}
          totalGb={plan.vramTotalGb}
          segments={[
            { key: "os", gb: plan.osVramGb, color: "var(--seg-os)" },
            { key: "gpu", gb: plan.weightsGpuGb, color: "var(--seg-gpu)" },
            { key: "kv", gb: plan.kvCacheGb + plan.computeBufGb, color: "var(--seg-kv)" },
          ]}
        />
        <ClampTrack
          title={`System Memory (RAM)${plan.pagefileAvailGb > 0.5 ? ` · ${plan.pagefileAvailGb.toFixed(1)} GB pagefile free` : ""}`}
          usedGb={plan.ramUsedGb}
          totalGb={plan.ramTotalGb}
          softOverflow={plan.isPaged}
          segments={[
            { key: "os-r", gb: plan.osRamGb, color: "var(--seg-os)" },
            { key: "cpu", gb: plan.weightsCpuGb, color: "var(--seg-ram)" },
          ]}
        />
      </div>

      <div className="caliper-foot">
        <p
          className={`verdict-detail ${
            plan.verdict.startsWith("overflow")
              ? "is-danger"
              : plan.verdict === "paged"
                ? "is-warn"
                : ""
          }`}
        >
          {plan.verdictDetail}
        </p>
        <div className="legend-row">
          <span className="legend-item"><i style={{ background: "var(--seg-os)" }} />OS</span>
          <span className="legend-item"><i style={{ background: "var(--seg-gpu)" }} />Model</span>
          <span className="legend-item"><i style={{ background: "var(--seg-kv)" }} />Cache</span>
          <span className="legend-item"><i style={{ background: "var(--seg-ram)" }} />RAM spill</span>
          {plan.isPaged ? (
            <span className="legend-item"><i className="is-hatch-soft" />Paged</span>
          ) : (
            <span className="legend-item"><i className="is-hatch" />Over</span>
          )}
        </div>
      </div>
    </section>
  );
};

export const Sparkline: React.FC<{
  values: number[];
  max?: number;
  color: string;
  label: string;
  currentText: string;
  subText: string;
}> = ({ values, max = 100, color, label, currentText, subText }) => {
  const w = 260;
  const h = 52;
  const safeMax = Math.max(1, max);
  const pts = values.length > 1 ? values : [0, ...values];
  const coords = pts.map((v, i) => {
    const x = (i / Math.max(1, pts.length - 1)) * w;
    const y = h - Math.max(2, Math.min(h - 2, (v / safeMax) * (h - 6) + 2));
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const polyline = coords.join(" ");
  const area = `0,${h} ${polyline} ${w},${h}`;

  return (
    <div className="panel spark-card">
      <div className="spark-head">
        <div>
          <div className="panel-eyebrow">{label}</div>
          <div className="spark-val mono">{currentText}</div>
        </div>
        <span className="spark-sub mono">{subText}</span>
      </div>
      <svg className="spark-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" y1={h * 0.5} x2={w} y2={h * 0.5} stroke="var(--line)" strokeDasharray="3 4" />
        <polygon points={area} fill={color} opacity="0.08" />
        <polyline points={polyline} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </div>
  );
};
