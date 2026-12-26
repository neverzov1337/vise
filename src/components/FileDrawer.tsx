import React, { useEffect, useState } from "react";
import type { ChatAttachment, ProjectFileEntry } from "../types";
import { IconCloseX, IconCopy, IconFile, IconFolderPlus, IconPlus, IconSearch } from "./Icons";

export const FileDrawer: React.FC<{
  open: boolean;
  projectName: string;
  rootPath: string | null;
  onClose: () => void;
  onLinkFolder: () => void;
  onListFiles: (query: string) => Promise<ProjectFileEntry[]>;
  onReadFile: (fullPath: string) => Promise<ChatAttachment | null>;
  onAttachFile: (att: ChatAttachment) => void;
  onCopy: (text: string, label: string) => void;
}> = ({
  open,
  projectName,
  rootPath,
  onClose,
  onLinkFolder,
  onListFiles,
  onReadFile,
  onAttachFile,
  onCopy,
}) => {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<ProjectFileEntry[]>([]);
  const [preview, setPreview] = useState<ChatAttachment | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setPreview(null);
  }, [rootPath]);

  useEffect(() => {
    if (!open || !rootPath) {
      setFiles([]);
      setPreview(null);
      return;
    }
    let alive = true;
    setLoading(true);
    const t = window.setTimeout(() => {
      void onListFiles(query)
        .then((rows) => {
          if (alive) setFiles(rows);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 80);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [open, rootPath, query, onListFiles]);

  if (!open) return null;

  return (
    <aside className="file-drawer" aria-label="Project files">
      <div className="file-drawer-head">
        <div className="file-drawer-title">
          <span className="projects-label">Workspace</span>
          <span className="small strong truncate">{projectName}</span>
        </div>
        <button type="button" className="icon-btn-xs" aria-label="Close workspace panel" onClick={onClose}>
          <IconCloseX size={10} />
        </button>
      </div>

      {!rootPath ? (
        <div className="file-drawer-empty">
          <p className="field-hint">Link a local folder to browse files, preview code, and enable @mentions or agent tools.</p>
          <button type="button" className="btn-outline is-sm" onClick={onLinkFolder}>
            <IconFolderPlus size={16} />
            <span>Link Folder</span>
          </button>
        </div>
      ) : preview ? (
        <div className="file-preview-pane">
          <div className="file-preview-bar">
            <button type="button" className="link-btn" onClick={() => setPreview(null)}>
              Back
            </button>
            <span className="mono small truncate flex-1" title={preview.path}>
              {preview.name}
            </span>
            <button
              type="button"
              className="icon-btn-xs"
              title="Copy content"
              aria-label="Copy content"
              onClick={() => onCopy(preview.content, `Copied ${preview.name}`)}
            >
              <IconCopy size={16} />
            </button>
            <button
              type="button"
              className="btn-solid is-xs"
              onClick={() => onAttachFile(preview)}
            >
              <IconPlus size={16} />
              <span>Attach</span>
            </button>
          </div>
          <pre className="file-preview-code mono">
            {preview.content.split("\n").slice(0, 400).map((line, idx) => (
              <div key={idx} className="code-ln-row">
                <span className="code-ln">{idx + 1}</span>
                <span className="code-txt">{line || " "}</span>
              </div>
            ))}
          </pre>
        </div>
      ) : (
        <>
          <div className="file-drawer-search">
            <IconSearch size={16} />
            <input
              type="text"
              placeholder="Filter files..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="file-drawer-list">
            {loading && files.length === 0 ? (
              <div className="modal-hint">Scanning folder...</div>
            ) : files.length === 0 ? (
              <div className="modal-hint">No matching files.</div>
            ) : (
              files.map((f) => (
                <button
                  key={f.fullPath}
                  type="button"
                  className="file-drawer-item"
                  onClick={() => {
                    void onReadFile(f.fullPath).then((att) => {
                      if (att) setPreview(att);
                    });
                  }}
                >
                  <IconFile size={16} />
                  <span className="mono small truncate flex-1">{f.relPath}</span>
                  <span className="popover-desc mono nowrap">
                    {f.bytes < 1024 ? `${f.bytes}B` : `${(f.bytes / 1024).toFixed(0)}K`}
                  </span>
                </button>
              ))
            )}
          </div>
        </>
      )}
    </aside>
  );
};
