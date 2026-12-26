import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ChatThread, ModelSpec } from "../types";
import { IconCloseX, IconLayers, IconSearch, IconSliders } from "./Icons";

export interface PaletteAction {
  id: string;
  label: string;
  desc: string;
  shortcut?: string;
  group: "Actions" | "Models" | "Conversations";
  run: () => void;
}

export const CommandPalette: React.FC<{
  open: boolean;
  onClose: () => void;
  actions: PaletteAction[];
  models: ModelSpec[];
  selectedModelId: string;
  conversations: Array<{ projectId: string; projectName: string; chat: ChatThread }>;
  onSelectModel: (m: ModelSpec) => void;
  onSelectChat: (projectId: string, chatId: string) => void;
}> = ({
  open,
  onClose,
  actions,
  models,
  selectedModelId,
  conversations,
  onSelectModel,
  onSelectChat,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const items = useMemo<PaletteAction[]>(() => {
    const q = query.trim().toLowerCase();
    const matchedActions = actions.filter(
      (a) => !q || `${a.label} ${a.desc}`.toLowerCase().includes(q)
    );
    const matchedModels: PaletteAction[] = models
      .filter((m) => !q || `${m.name} ${m.quant} ${m.arch}`.toLowerCase().includes(q))
      .slice(0, q ? 8 : 3)
      .map((m) => ({
        id: `model:${m.id}`,
        label: m.name,
        desc: `${m.quant} · ${m.sizeGb.toFixed(1)} GB${m.id === selectedModelId ? " · Active" : ""}`,
        group: "Models",
        run: () => onSelectModel(m),
      }));
    const matchedChats: PaletteAction[] = conversations
      .filter(
        (c) =>
          !q ||
          c.chat.title.toLowerCase().includes(q) ||
          c.projectName.toLowerCase().includes(q) ||
          c.chat.messages.some((msg) => msg.content.toLowerCase().includes(q))
      )
      .slice(0, q ? 12 : 4)
      .map((c) => ({
        id: `chat:${c.chat.id}`,
        label: c.chat.title,
        desc: c.projectName,
        group: "Conversations",
        run: () => onSelectChat(c.projectId, c.chat.id),
      }));
    return [...matchedActions, ...matchedModels, ...matchedChats];
  }, [actions, models, selectedModelId, conversations, query, onSelectModel, onSelectChat]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLButtonElement>(`[data-idx="${activeIdx}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  if (!open) return null;

  const runItem = (item: PaletteAction | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  let lastGroup = "";

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-box is-palette"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Command palette"
      >
        <div className="modal-search-row">
          <IconSearch size={16} />
          <input
            ref={inputRef}
            type="text"
            placeholder="Run a command, switch model, or search chats..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => (items.length === 0 ? 0 : (i - 1 + items.length) % items.length));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runItem(items[activeIdx]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <span className="kbd-hint mono">Esc</span>
          <button type="button" className="icon-btn-xs" aria-label="Close" onClick={onClose}>
            <IconCloseX size={10} />
          </button>
        </div>

        <div className="modal-results" ref={listRef}>
          {items.length === 0 ? (
            <div className="modal-hint">No matching commands, models, or chats.</div>
          ) : (
            items.map((item, idx) => {
              const showHead = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <React.Fragment key={item.id}>
                  {showHead && <div className="palette-group-label">{item.group}</div>}
                  <button
                    type="button"
                    data-idx={idx}
                    className={`popover-item palette-item ${idx === activeIdx ? "is-active" : ""}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => runItem(item)}
                  >
                    <div className="popover-model-copy">
                      <span className="popover-model-name">
                        {item.group === "Models" ? (
                          <IconLayers size={16} />
                        ) : item.group === "Actions" ? (
                          <IconSliders size={16} />
                        ) : null}
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className="popover-desc truncate">{item.desc}</span>
                    </div>
                    {item.shortcut && <span className="kbd-hint mono">{item.shortcut}</span>}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
