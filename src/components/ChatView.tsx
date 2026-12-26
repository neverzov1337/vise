import React, { useEffect, useRef, useState } from "react";
import {
  AGENT_MODE_META,
  formatRelativeTime,
  PRESET_META,
  type AgentMode,
  type ChatAttachment,
  type ChatMessage,
  type ChatThread,
  type ModelSpec,
  type PendingToolApproval,
  type ProjectFileEntry,
  type SqueezePreset,
  type ToolCallRecord,
} from "../types";
import {
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconCloseX,
  IconCopy,
  IconEdit,
  IconFile,
  IconPlus,
  IconRefresh,
  IconSliders,
  IconStop,
  IconViseMark,
  IconWrench,
} from "./Icons";
import { MarkdownBody } from "./Markdown";

const SLASH_COMMANDS = [
  { cmd: "/squeeze", desc: "Open VRAM/RAM Squeezer & Memory Caliper" },
  { cmd: "/models", desc: "Browse local GGUFs & llmfit recommendations" },
  { cmd: "/settings", desc: "Open engine paths, theme & sampling settings" },
  { cmd: "/clear", desc: "Clear messages in the current conversation" },
  { cmd: "/new", desc: "Start a new conversation" },
];

const DiffPreview: React.FC<{ lines: string[] }> = ({ lines }) => (
  <div className="diff-view mono">
    {lines.map((line, i) => {
      const cls =
        line.startsWith("+") ? "is-add" : line.startsWith("-") ? "is-del" : "is-ctx";
      return (
        <div key={i} className={`diff-line ${cls}`}>
          {line || " "}
        </div>
      );
    })}
  </div>
);

const FileDiffBadge: React.FC<{
  relPath: string;
  toRelPath?: string | null;
  added?: number;
  removed?: number;
  action?: "write" | "edit" | "move";
}> = ({ relPath, toRelPath, added = 0, removed = 0, action }) => (
  <span className="diff-summary-pill mono">
    <span className="diff-file-name">
      {action === "move" && toRelPath ? `${relPath} -> ${toRelPath}` : relPath}
    </span>
    {action !== "move" && (
      <>
        <span className="diff-add">+{added}</span>
        <span className="diff-del">-{removed}</span>
      </>
    )}
  </span>
);

const ToolCallsList: React.FC<{ calls: ToolCallRecord[] }> = ({ calls }) => {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="tool-calls-wrap">
      {calls.map((tc) => {
        const isOpen = openId === tc.id;
        const hasDiff = Boolean(tc.relPath && tc.action);
        return (
          <div key={tc.id} className={`tool-call-card ${tc.ok ? "" : "is-err"}`}>
            <button
              type="button"
              className="tool-call-head"
              aria-expanded={isOpen}
              onClick={() => setOpenId(isOpen ? null : tc.id)}
            >
              <IconWrench size={16} />
              <span className="mono tool-call-name">
                {tc.name}
                {hasDiff && (
                  <span style={{ marginLeft: 8 }}>
                    <FileDiffBadge
                      relPath={tc.relPath!}
                      toRelPath={tc.toRelPath}
                      added={tc.added}
                      removed={tc.removed}
                      action={tc.action}
                    />
                  </span>
                )}
              </span>
              <span className={`tool-call-status mono ${tc.ok ? "is-ok" : "is-danger"}`}>
                {tc.ok ? (tc.autoApplied ? "auto" : "ok") : "denied/error"}
              </span>
              <IconChevronDown size={16} className={isOpen ? "is-rot" : ""} />
            </button>
            {isOpen && (
              <div className="tool-call-body mono">
                {tc.diffLines && tc.diffLines.length > 0 && (
                  <div className="tool-call-sec">
                    <span className="tool-call-lbl">Diff</span>
                    <DiffPreview lines={tc.diffLines} />
                  </div>
                )}
                <div className="tool-call-sec">
                  <span className="tool-call-lbl">Args</span>
                  <pre>{tc.arguments || "{}"}</pre>
                </div>
                <div className="tool-call-sec">
                  <span className="tool-call-lbl">Result</span>
                  <pre>{tc.result.slice(0, 1800)}</pre>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const PendingApprovalCard: React.FC<{ approval: PendingToolApproval }> = ({ approval }) => {
  const actionLabel =
    approval.action === "write"
      ? "Write file"
      : approval.action === "edit"
        ? "Edit file"
        : "Move file";
  return (
    <div className="approval-card" role="region" aria-label="Approve file change">
      <div className="approval-head">
        <div className="approval-title">
          <IconEdit size={16} />
          <span className="strong small">{actionLabel}</span>
          <FileDiffBadge
            relPath={approval.relPath}
            toRelPath={approval.toRelPath}
            added={approval.added}
            removed={approval.removed}
            action={approval.action}
          />
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="btn-outline is-sm"
            onClick={() => approval.onDecision(false)}
          >
            Deny
          </button>
          <button
            type="button"
            className="btn-solid is-sm"
            onClick={() => approval.onDecision(true)}
          >
            Allow
          </button>
        </div>
      </div>
      {approval.diffLines.length > 0 && <DiffPreview lines={approval.diffLines} />}
    </div>
  );
};

export const ChatView: React.FC<{
  chat: ChatThread;
  models: ModelSpec[];
  selectedModel: ModelSpec;
  preset: SqueezePreset;
  serverRunning: boolean;
  serverStarting: boolean;
  serverStartElapsedSec?: number;
  streaming: boolean;
  streamingText: string;
  modelMenuInitialOpen?: boolean;
  attachments: ChatAttachment[];
  projectRoot?: string | null;
  agentToolsEnabled?: boolean;
  agentMode?: AgentMode;
  activeToolCount?: number;
  hasExternalMcp?: boolean;
  paletteOpen?: boolean;
  onSelectAgentMode?: (mode: AgentMode) => void;
  onToggleAgentTools?: () => void;
  onSearchProjectFiles?: (query: string) => Promise<ProjectFileEntry[]>;
  onAttachProjectFile?: (fullPath: string) => Promise<void>;
  onSend: (text: string) => void;
  onStop: () => void;
  onRegenerate: (assistantMsgId: string) => void;
  onEditUserMessage?: (msgId: string) => string | null;
  onSelectModel: (model: ModelSpec) => void;
  onSelectPreset: (preset: SqueezePreset) => void;
  onPickGguf: () => void;
  onAttachFile: () => void;
  onRemoveAttachment: (path: string) => void;
  onStartServer: () => void;
  onOpenSqueezer: () => void;
  onSlashAction: (cmd: string) => void;
  draft?: string;
  onChangeDraft?: (text: string) => void;
  pendingApproval?: PendingToolApproval | null;
}> = ({
  chat,
  models,
  selectedModel,
  preset,
  serverRunning,
  serverStarting,
  serverStartElapsedSec = 0,
  streaming,
  streamingText,
  modelMenuInitialOpen = false,
  attachments,
  projectRoot,
  agentToolsEnabled = false,
  agentMode,
  activeToolCount = 0,
  hasExternalMcp = false,
  paletteOpen = false,
  onSelectAgentMode,
  onToggleAgentTools,
  onSearchProjectFiles,
  onAttachProjectFile,
  onSend,
  onStop,
  onRegenerate,
  onEditUserMessage,
  onSelectModel,
  onSelectPreset,
  onPickGguf,
  onAttachFile,
  onRemoveAttachment,
  onStartServer,
  onOpenSqueezer,
  onSlashAction,
  draft,
  onChangeDraft,
  pendingApproval = null,
}) => {
  const [localInput, setLocalInput] = useState("");
  const input = draft ?? localInput;
  const setInput = (next: string | ((prev: string) => string)) => {
    const resolved = typeof next === "function" ? next(input) : next;
    if (onChangeDraft) {
      onChangeDraft(resolved);
    } else {
      setLocalInput(resolved);
    }
  };
  const [modelOpen, setModelOpen] = useState(modelMenuInitialOpen);
  const [presetOpen, setPresetOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [mentionFiles, setMentionFiles] = useState<ProjectFileEntry[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showJumpDown, setShowJumpDown] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const presetBtnRef = useRef<HTMLButtonElement>(null);
  const modeBtnRef = useRef<HTMLButtonElement>(null);
  const modelPopoverRef = useRef<HTMLDivElement>(null);
  const presetPopoverRef = useRef<HTMLDivElement>(null);
  const modePopoverRef = useRef<HTMLDivElement>(null);
  const slashPopoverRef = useRef<HTMLDivElement>(null);
  const mentionPopoverRef = useRef<HTMLDivElement>(null);
  const effectiveMode: AgentMode = agentMode ?? (agentToolsEnabled ? "review" : "ask");

  const userTurns = chat.messages.filter((m) => m.role === "user");
  const showSlash = input.startsWith("/") && !input.includes(" ") && !slashDismissed;
  const slashMatches = showSlash
    ? SLASH_COMMANDS.filter((s) => s.cmd.startsWith(input.toLowerCase()))
    : [];
  const mentionMatch = !showSlash && !mentionDismissed ? input.match(/(?:^|\s)@([^\s@]*)$/) : null;
  const mentionQuery = mentionMatch ? mentionMatch[1] : null;
  const showMention = mentionQuery !== null && Boolean(projectRoot) && Boolean(onSearchProjectFiles);

  useEffect(() => {
    if (!showMention || !onSearchProjectFiles || mentionQuery === null) {
      setMentionFiles([]);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      void onSearchProjectFiles(mentionQuery).then((rows) => {
        if (alive) setMentionFiles(rows.slice(0, 12));
      });
    }, 60);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [showMention, mentionQuery, onSearchProjectFiles]);

  // Always snap to bottom when switching conversations.
  useEffect(() => {
    const el = scrollRef.current;
    stickToBottomRef.current = true;
    setShowJumpDown(false);
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.id]);

  // Follow new tokens only while user stays near the bottom (or just sent a prompt).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const lastRole = chat.messages[chat.messages.length - 1]?.role;
    if (lastRole === "user" && !streamingText) {
      stickToBottomRef.current = true;
      setShowJumpDown(false);
    }
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    } else {
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      setShowJumpDown(dist >= 48);
    }
  }, [chat.messages.length, streamingText, chat.messages]);

  const handleChatScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = dist < 48;
    stickToBottomRef.current = atBottom;
    setShowJumpDown(!atBottom);
  };

  const jumpToBottom = () => {
    const el = scrollRef.current;
    stickToBottomRef.current = true;
    setShowJumpDown(false);
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(180, Math.max(24, ta.scrollHeight))}px`;
  }, [input]);

  useEffect(() => {
    if (paletteOpen) {
      setModelOpen(false);
      setPresetOpen(false);
      setModeOpen(false);
    }
  }, [paletteOpen]);

  useEffect(() => {
    const onClickOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        modelOpen &&
        !modelPopoverRef.current?.contains(target) &&
        !modelBtnRef.current?.contains(target)
      ) {
        setModelOpen(false);
      }
      if (
        presetOpen &&
        !presetPopoverRef.current?.contains(target) &&
        !presetBtnRef.current?.contains(target)
      ) {
        setPresetOpen(false);
      }
      if (
        modeOpen &&
        !modePopoverRef.current?.contains(target) &&
        !modeBtnRef.current?.contains(target)
      ) {
        setModeOpen(false);
      }
      if (
        !slashDismissed &&
        !slashPopoverRef.current?.contains(target) &&
        !textareaRef.current?.contains(target)
      ) {
        setSlashDismissed(true);
      }
      if (
        !mentionDismissed &&
        !mentionPopoverRef.current?.contains(target) &&
        !textareaRef.current?.contains(target)
      ) {
        setMentionDismissed(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (modelOpen) {
        e.preventDefault();
        setModelOpen(false);
        modelBtnRef.current?.focus();
      } else if (presetOpen) {
        e.preventDefault();
        setPresetOpen(false);
        presetBtnRef.current?.focus();
      } else if (modeOpen) {
        e.preventDefault();
        setModeOpen(false);
        modeBtnRef.current?.focus();
      } else if (showSlash && slashMatches.length > 0) {
        e.preventDefault();
        setSlashDismissed(true);
      } else if (showMention) {
        e.preventDefault();
        setMentionDismissed(true);
      }
    };
    window.addEventListener("pointerdown", onClickOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onClickOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [modelOpen, presetOpen, modeOpen, showSlash, slashMatches.length, showMention, slashDismissed, mentionDismissed]);

  const submit = () => {
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    if (trimmed.startsWith("/") && SLASH_COMMANDS.some((s) => s.cmd === trimmed.toLowerCase())) {
      onSlashAction(trimmed.toLowerCase());
      setInput("");
      return;
    }
    onSend(trimmed);
    setInput("");
  };

  const handleCopy = (msg: ChatMessage) => {
    void navigator.clipboard.writeText(msg.content).then(() => {
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    });
  };

  const scrollToMsg = (id: string) => {
    stickToBottomRef.current = false;
    const el = document.getElementById(`msg-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const shortModelLabel = `${selectedModel.name.replace(/-abliterated/i, "")} ${selectedModel.quant}`;

  return (
    <div className="chat-stage">
      {/* Subtle vertical message-step rail along left edge (matching reference screenshot) */}
      {userTurns.length > 0 && (
        <div className="step-rail" aria-label="Jump to message">
          {userTurns.map((m, idx) => (
            <button
              key={m.id}
              type="button"
              className={`step-dot ${idx === userTurns.length - 1 ? "is-latest" : ""}`}
              title={m.content.slice(0, 60)}
              aria-label={`Jump to message ${idx + 1}`}
              onClick={() => scrollToMsg(m.id)}
            />
          ))}
        </div>
      )}

      {/* Scrollable centered conversation column */}
      <div className="chat-scroll" ref={scrollRef} onScroll={handleChatScroll}>
        <div className="chat-column">
          {chat.messages.length === 0 && !streaming && (
            <div className="chat-empty">
              <div className="chat-empty-mark">
                <IconViseMark size={32} />
              </div>
              <h1 className="chat-empty-title">Vise</h1>
              <p className="chat-empty-sub">
                {selectedModel.filePath
                  ? `${shortModelLabel} · ${selectedModel.sizeGb.toFixed(2)} GB`
                  : "Pick a local .gguf model below to start chatting"}
                {" · "}
                <span className={serverRunning ? "is-ok" : "muted"}>
                  {serverRunning
                    ? "Online"
                    : serverStarting
                      ? `Starting ${serverStartElapsedSec > 0 ? `${serverStartElapsedSec}s...` : "..."}`
                      : "Offline"}
                </span>
              </p>
              {!serverRunning && selectedModel.filePath && (
                <div className="chat-empty-actions">
                  <button
                    type="button"
                    className="btn-solid"
                    onClick={onStartServer}
                    disabled={serverStarting}
                  >
                    {serverStarting
                      ? `Starting${serverStartElapsedSec > 0 ? ` (${serverStartElapsedSec}s)` : "..."}`
                      : "Start Server"}
                  </button>
                  <button type="button" className="btn-outline" onClick={onOpenSqueezer}>
                    Tune Memory
                  </button>
                </div>
              )}
              <div className="chat-empty-hints mono">
                <span>Ctrl+K palette</span>
                <span>·</span>
                <span>@ files</span>
                <span>·</span>
                <span>/ actions</span>
              </div>
            </div>
          )}

          {chat.messages.map((msg) =>
            msg.role === "user" ? (
              <div key={msg.id} id={`msg-${msg.id}`} className="msg-row is-user">
                <div className="user-bubble">
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="msg-attachments">
                      {msg.attachments.map((a, i) => (
                        <span key={i} className="attach-pill mono">
                          <IconFile size={16} />
                          {a.name}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="user-text">{msg.content}</div>
                </div>
                <div className="user-msg-actions">
                  <button
                    type="button"
                    className="msg-action-btn"
                    title="Copy prompt"
                    aria-label="Copy prompt"
                    onClick={() => handleCopy(msg)}
                  >
                    {copiedId === msg.id ? <IconCheck size={16} /> : <IconCopy size={16} />}
                  </button>
                  {onEditUserMessage && !streaming && (
                    <button
                      type="button"
                      className="msg-action-btn"
                      title="Edit and resend"
                      aria-label="Edit and resend"
                      onClick={() => {
                        const restored = onEditUserMessage(msg.id);
                        if (restored !== null) {
                          setInput(restored);
                          window.setTimeout(() => textareaRef.current?.focus(), 0);
                        }
                      }}
                    >
                      <IconEdit size={16} />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div key={msg.id} id={`msg-${msg.id}`} className="msg-row is-assistant">
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <ToolCallsList calls={msg.toolCalls} />
                )}
                {msg.error ? (
                  <div className="assistant-error">{msg.error}</div>
                ) : (
                  <MarkdownBody content={msg.content} />
                )}
                {msg.toolCalls && msg.toolCalls.some((tc) => tc.ok && tc.relPath && tc.action) && (
                  <div className="changed-files-strip">
                    {msg.toolCalls
                      .filter((tc) => tc.ok && tc.relPath && tc.action)
                      .map((tc) => (
                        <FileDiffBadge
                          key={`sum-${tc.id}`}
                          relPath={tc.relPath!}
                          toRelPath={tc.toRelPath}
                          added={tc.added}
                          removed={tc.removed}
                          action={tc.action}
                        />
                      ))}
                  </div>
                )}
                <div className="msg-actions">
                  <button
                    type="button"
                    className="msg-action-btn"
                    title="Copy response"
                    aria-label="Copy response"
                    onClick={() => handleCopy(msg)}
                  >
                    {copiedId === msg.id ? <IconCheck size={16} /> : <IconCopy size={16} />}
                  </button>
                  <button
                    type="button"
                    className="msg-action-btn"
                    title="Regenerate"
                    aria-label="Regenerate"
                    onClick={() => onRegenerate(msg.id)}
                  >
                    <IconRefresh size={16} />
                  </button>
                  <span className="msg-meta mono">
                    {Date.now() - msg.createdAt < 60_000 ? "just now" : `${formatRelativeTime(msg.createdAt)} ago`}
                    {typeof msg.tps === "number" && ` · ${msg.tps.toFixed(1)} tok/s`}
                    {typeof msg.ttftMs === "number" && ` · ${Math.round(msg.ttftMs)}ms ttft`}
                    {typeof msg.tokens === "number" && msg.tokens > 0 && ` · ${msg.tokens} tok`}
                    {typeof msg.elapsedMs === "number" && ` · ${(msg.elapsedMs / 1000).toFixed(1)}s`}
                  </span>
                </div>
              </div>
            )
          )}

          {streaming && (
            <div className="msg-row is-assistant">
              {pendingApproval && <PendingApprovalCard approval={pendingApproval} />}
              <MarkdownBody content={streamingText} streaming />
            </div>
          )}
        </div>
      </div>

      {/* Floating bottom composer matching user reference screenshot */}
      <div className="composer-dock">
        <div className="composer-shell">
          {showJumpDown && (
            <button
              type="button"
              className="jump-bottom-btn"
              aria-label="Scroll to latest message"
              title="Jump to bottom"
              onClick={jumpToBottom}
            >
              <IconChevronDown size={16} />
            </button>
          )}
          {slashMatches.length > 0 && (
            <div ref={slashPopoverRef} className="popover is-slash" role="menu">
              {slashMatches.map((item) => (
                <button
                  key={item.cmd}
                  type="button"
                  className="popover-item"
                  onClick={() => {
                    onSlashAction(item.cmd);
                    setInput("");
                  }}
                >
                  <span className="mono popover-cmd">{item.cmd}</span>
                  <span className="popover-desc">{item.desc}</span>
                </button>
              ))}
            </div>
          )}

          {showMention && (
            <div ref={mentionPopoverRef} className="popover is-slash" role="menu" aria-label="Mention project file">
              <div className="popover-head">PROJECT FILES</div>
              <div className="popover-list">
                {mentionFiles.length === 0 ? (
                  <div className="modal-hint">No matching files in project folder.</div>
                ) : (
                  mentionFiles.map((f) => (
                    <button
                      key={f.fullPath}
                      type="button"
                      className="popover-item"
                      onClick={() => {
                        if (onAttachProjectFile) {
                          void onAttachProjectFile(f.fullPath);
                        }
                        setInput((prev) => prev.replace(/@[^\s@]*$/, ""));
                        setMentionDismissed(true);
                        textareaRef.current?.focus();
                      }}
                    >
                      <span className="popover-model-name truncate">
                        <IconFile size={16} />
                        <span className="mono small truncate">{f.relPath}</span>
                      </span>
                      <span className="popover-desc mono nowrap">
                        {f.bytes < 1024 ? `${f.bytes} B` : `${(f.bytes / 1024).toFixed(1)} KB`}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {modelOpen && (
            <div ref={modelPopoverRef} className="popover is-model" role="menu" aria-label="Select model">
              <div className="popover-head">LOCAL & REFERENCE MODELS</div>
              <div className="popover-list">
                {models.map((m) => {
                  const active = m.id === selectedModel.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`popover-item ${active ? "is-active" : ""}`}
                      onClick={() => {
                        onSelectModel(m);
                        setModelOpen(false);
                      }}
                    >
                      <div className="popover-model-copy">
                        <span className="popover-model-name">
                          {m.name}
                          <span className="popover-quant mono">{m.quant}</span>
                        </span>
                        <span className="popover-desc mono">
                          {m.sizeGb.toFixed(2)} GB
                          {(m.lazyShardGb ?? 0) > 0.1 ? ` (+${(m.lazyShardGb ?? 0).toFixed(1)}G SSD)` : ""}
                          {` · ${m.filePath ? "Local GGUF" : "Reference"}`}
                        </span>
                      </div>
                      {active && <IconCheck size={16} />}
                    </button>
                  );
                })}
              </div>
              <div className="popover-foot">
                <button
                  type="button"
                  className="popover-foot-btn"
                  onClick={() => {
                    setModelOpen(false);
                    onPickGguf();
                  }}
                >
                  <IconPlus size={16} />
                  <span>Add .gguf file</span>
                </button>
                <button
                  type="button"
                  className="popover-foot-btn"
                  onClick={() => {
                    setModelOpen(false);
                    onOpenSqueezer();
                  }}
                >
                  <IconSliders size={16} />
                  <span>Squeezer</span>
                </button>
              </div>
            </div>
          )}

          {modeOpen && (
            <div ref={modePopoverRef} className="popover is-preset is-mode" role="menu" aria-label="Agent mode">
              <div className="popover-head">AGENT MODE</div>
              {(Object.keys(AGENT_MODE_META) as AgentMode[]).map((key) => {
                const meta = AGENT_MODE_META[key];
                const active = key === effectiveMode;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`popover-item ${active ? "is-active" : ""}`}
                    onClick={() => {
                      if (onSelectAgentMode) {
                        onSelectAgentMode(key);
                      } else if (onToggleAgentTools) {
                        onToggleAgentTools();
                      }
                      setModeOpen(false);
                    }}
                  >
                    <div className="popover-model-copy">
                      <span className="popover-model-name">
                        {meta.label}
                        {key === "auto" && <span className="mode-badge-auto mono">AUTO</span>}
                      </span>
                      <span className="popover-desc">{meta.desc}</span>
                    </div>
                    {active && <IconCheck size={16} />}
                  </button>
                );
              })}
            </div>
          )}

          {presetOpen && (
            <div ref={presetPopoverRef} className="popover is-preset" role="menu" aria-label="Speed preset">
              {(Object.keys(PRESET_META) as SqueezePreset[]).map((key) => {
                const meta = PRESET_META[key];
                const active = key === preset;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`popover-item ${active ? "is-active" : ""}`}
                    onClick={() => {
                      onSelectPreset(key);
                      setPresetOpen(false);
                    }}
                  >
                    <div className="popover-model-copy">
                      <span className="popover-model-name">{meta.label}</span>
                      <span className="popover-desc">{meta.desc}</span>
                    </div>
                    {active && <IconCheck size={16} />}
                  </button>
                );
              })}
            </div>
          )}

          {attachments.length > 0 && (
            <div className="attach-strip">
              {attachments.map((a) => (
                <span key={a.path} className="attach-pill mono">
                  <IconFile size={16} />
                  <span>{a.name}</span>
                  <button
                    type="button"
                    className="attach-rm"
                    aria-label={`Remove ${a.name}`}
                    onClick={() => onRemoveAttachment(a.path)}
                  >
                    <IconCloseX size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="composer-box">
            <label htmlFor="chat-input" className="sr-only">
              Message prompt
            </label>
            <textarea
              id="chat-input"
              ref={textareaRef}
              rows={1}
              className="composer-input"
              placeholder="Ask anything, @ to mention, / for actions"
              value={input}
              onFocus={() => {
                setModelOpen(false);
                setPresetOpen(false);
                setModeOpen(false);
              }}
              onChange={(e) => {
                setInput(e.target.value);
                setSlashDismissed(false);
                setMentionDismissed(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />

            {/* Exact bottom bar directly underneath the prompt line */}
            <div className="composer-bar">
              <div className="composer-left">
                <button
                  type="button"
                  className="composer-icon-btn"
                  aria-label="Attach file"
                  title="Attach file"
                  onClick={onAttachFile}
                >
                  <IconPlus size={16} />
                </button>

                <button
                  ref={modelBtnRef}
                  type="button"
                  className={`model-picker-btn ${modelOpen ? "is-open" : ""}`}
                  aria-haspopup="menu"
                  aria-expanded={modelOpen}
                  onClick={() => {
                    setPresetOpen(false);
                    setModeOpen(false);
                    setModelOpen((v) => !v);
                  }}
                >
                  <span className={`model-dot ${serverRunning ? "is-live" : ""}`} aria-hidden="true" />
                  <span className="model-picker-label">{shortModelLabel}</span>
                  <IconChevronDown size={16} />
                </button>
              </div>

              <div className="composer-right">
                {(onSelectAgentMode || onToggleAgentTools) && (
                  <button
                    ref={modeBtnRef}
                    type="button"
                    className={`preset-btn tools-toggle-btn ${modeOpen || effectiveMode !== "ask" ? "is-open" : ""} ${effectiveMode === "auto" ? "is-auto-mode" : ""}`}
                    aria-haspopup="menu"
                    aria-expanded={modeOpen}
                    title={`Mode: ${AGENT_MODE_META[effectiveMode].label} - ${AGENT_MODE_META[effectiveMode].desc}${activeToolCount > 0 ? ` (${activeToolCount} tools)` : ""}${hasExternalMcp ? " · MCP" : ""}`}
                    onClick={() => {
                      setModelOpen(false);
                      setPresetOpen(false);
                      setModeOpen((v) => !v);
                    }}
                  >
                    <IconWrench size={16} />
                    <span>
                      {AGENT_MODE_META[effectiveMode].label}
                      {effectiveMode !== "ask" && activeToolCount > 0 ? ` ${activeToolCount}` : ""}
                    </span>
                  </button>
                )}

                <button
                  ref={presetBtnRef}
                  type="button"
                  className={`preset-btn ${presetOpen ? "is-open" : ""}`}
                  aria-haspopup="menu"
                  aria-expanded={presetOpen}
                  onClick={() => {
                    setModelOpen(false);
                    setModeOpen(false);
                    setPresetOpen((v) => !v);
                  }}
                >
                  <IconSliders size={16} />
                  <span>{PRESET_META[preset].label}</span>
                </button>

                {streaming ? (
                  <button
                    type="button"
                    className="send-btn is-stop"
                    aria-label="Stop generation"
                    title="Stop"
                    onClick={onStop}
                  >
                    <IconStop size={16} />
                  </button>
                ) : (
                  <span className={`send-wrap ${!input.trim() ? "is-disabled" : ""}`}>
                    <button
                      type="button"
                      className="send-btn"
                      aria-label="Send message"
                      title="Send (Enter)"
                      disabled={!input.trim()}
                      onClick={submit}
                    >
                      <IconArrowUp size={16} />
                    </button>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
