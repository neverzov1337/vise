import React from "react";
import { formatRelativeTime, type ChatProject, type ViewId } from "../types";
import {
  IconExternal,
  IconFolder,
  IconFolderPlus,
  IconGauge,
  IconLayers,
  IconPlus,
  IconSettings,
  IconTrash,
} from "./Icons";

export const Sidebar: React.FC<{
  open: boolean;
  view: ViewId;
  projects: ChatProject[];
  activeProjectId: string;
  activeChatId: string;
  onChangeView: (v: ViewId) => void;
  onNewChat: (projectId?: string) => void;
  onSelectChat: (projectId: string, chatId: string) => void;
  onAddProjectFolder: () => void;
  onOpenOrLinkFolder: (projectId: string) => void;
  onDeleteChat: (projectId: string, chatId: string) => void;
  onToggleProject: (projectId: string) => void;
  onToggleShowAll: (projectId: string) => void;
}> = ({
  open,
  view,
  projects,
  activeProjectId,
  activeChatId,
  onChangeView,
  onNewChat,
  onSelectChat,
  onAddProjectFolder,
  onOpenOrLinkFolder,
  onDeleteChat,
  onToggleProject,
  onToggleShowAll,
}) => {
  if (!open) return null;

  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <div className="sidebar-top">
        <button
          type="button"
          className="new-chat-btn"
          onClick={() => onNewChat(activeProjectId)}
        >
          <IconPlus size={16} />
          <span>New Conversation</span>
        </button>

        <nav className="side-nav" aria-label="Tools">
          <button
            type="button"
            className={`side-nav-item ${view === "squeezer" ? "is-active" : ""}`}
            onClick={() => onChangeView("squeezer")}
          >
            <IconGauge size={16} />
            <span>Squeezer</span>
          </button>
          <button
            type="button"
            className={`side-nav-item ${view === "models" ? "is-active" : ""}`}
            onClick={() => onChangeView("models")}
          >
            <IconLayers size={16} />
            <span>Models</span>
          </button>
        </nav>

        <div className="projects-section">
          <div className="projects-header">
            <span className="projects-label">Projects</span>
            <button
              type="button"
              className="icon-btn-xs"
              aria-label="Open project folder"
              title="Add project from folder"
              onClick={onAddProjectFolder}
            >
              <IconFolderPlus size={16} />
            </button>
          </div>

          <div className="projects-tree">
            {projects.map((proj) => {
              const collapsed = Boolean(proj.collapsed);
              const limit = proj.showAll ? proj.chats.length : 5;
              const visible = proj.chats.slice(0, limit);
              const hiddenCount = Math.max(0, proj.chats.length - visible.length);

              return (
                <div key={proj.id} className="project-group">
                  <div className="project-row">
                    <button
                      type="button"
                      className="project-toggle"
                      onClick={() => onToggleProject(proj.id)}
                      aria-expanded={!collapsed}
                      title={proj.rootPath ? proj.rootPath : "No folder linked yet"}
                    >
                      <IconFolder size={16} />
                      <span className="project-name">{proj.name}</span>
                    </button>
                    <div className="project-actions">
                      <button
                        type="button"
                        className="icon-btn-xs project-add"
                        aria-label={proj.rootPath ? `Open folder ${proj.name}` : `Link folder to ${proj.name}`}
                        title={proj.rootPath ? `Open in Explorer: ${proj.rootPath}` : "Link folder to project"}
                        onClick={() => onOpenOrLinkFolder(proj.id)}
                      >
                        <IconExternal size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn-xs project-add"
                        aria-label={`New chat in ${proj.name}`}
                        title={`New chat in ${proj.name}`}
                        onClick={() => onNewChat(proj.id)}
                      >
                        <IconPlus size={16} />
                      </button>
                    </div>
                  </div>

                  {!collapsed && (
                    <div className="chat-list">
                      {visible.map((chat) => {
                        const isActive = view === "chat" && chat.id === activeChatId && proj.id === activeProjectId;
                        return (
                          <div key={chat.id} className={`chat-row ${isActive ? "is-active" : ""}`}>
                            <button
                              type="button"
                              className="chat-item"
                              onClick={() => onSelectChat(proj.id, chat.id)}
                              title={chat.title}
                            >
                              <span className="chat-title">{chat.title}</span>
                              <span className="chat-age">{formatRelativeTime(chat.updatedAt)}</span>
                            </button>
                            <button
                              type="button"
                              className="chat-del"
                              aria-label={`Delete ${chat.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteChat(proj.id, chat.id);
                              }}
                            >
                              <IconTrash size={16} />
                            </button>
                          </div>
                        );
                      })}
                      {proj.chats.length > 5 && (
                        <button
                          type="button"
                          className="show-more-btn"
                          onClick={() => onToggleShowAll(proj.id)}
                        >
                          {proj.showAll ? "Show Less" : `Show ${hiddenCount} More`}
                        </button>
                      )}
                      {proj.chats.length === 0 && (
                        <span className="chat-empty-hint">No conversations yet</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="sidebar-bottom">
        <button
          type="button"
          className={`side-nav-item ${view === "settings" ? "is-active" : ""}`}
          onClick={() => onChangeView("settings")}
        >
          <IconSettings size={16} />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  );
};
