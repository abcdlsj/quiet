import { useState, type MouseEvent } from "react";
import {
  ChevronRight,
  Clock,
  FileText,
  FolderOpen,
  Monitor,
  Moon,
  PanelLeftClose,
  RefreshCw,
  Search,
  Sun,
} from "lucide-react";
import type { ActiveRoute, PageTreeNode, ThemeMode } from "../types";
import { formatCount } from "../utils/format";

interface SidebarProps {
  width: number;
  collapsed: boolean;
  peeking: boolean;
  streamCount: number;
  pageTree: PageTreeNode[];
  activeRoute: ActiveRoute;
  theme: ThemeMode;
  workspacePath: string;
  onSelectStream: () => void;
  onSelectPage: (id: string) => void;
  onOpenSearch: () => void;
  onToggleCollapse: () => void;
  onCycleTheme: () => void;
  onReindex: () => void;
  onSwitchWorkspace: (path: string) => void;
  onStartResize: (evt: MouseEvent) => void;
  onPeekLeave: () => void;
}

export function Sidebar({
  width,
  collapsed,
  peeking,
  streamCount,
  pageTree,
  activeRoute,
  theme,
  workspacePath,
  onSelectStream,
  onSelectPage,
  onOpenSearch,
  onToggleCollapse,
  onCycleTheme,
  onReindex,
  onSwitchWorkspace,
  onStartResize,
  onPeekLeave,
}: SidebarProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [switching, setSwitching] = useState(false);
  const [pathDraft, setPathDraft] = useState(workspacePath);

  const toggleExpand = (id: string, evt: MouseEvent) => {
    evt.stopPropagation();
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleWorkspaceSubmit = (evt: React.FormEvent) => {
    evt.preventDefault();
    const trimmed = pathDraft.trim();
    if (trimmed) {
      onSwitchWorkspace(trimmed);
      setSwitching(false);
    }
  };

  const isVisible = !collapsed || peeking;
  const className = [
    "sidebar",
    collapsed && peeking ? "sidebar--peek" : "",
    !isVisible ? "sidebar--hidden" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  const themeLabel =
    theme === "dark" ? "Dark" : theme === "light" ? "Light" : "System";

  const shortWorkspace = workspacePath.split("/").filter(Boolean).slice(-2).join("/");

  return (
    <aside
      className={className}
      style={{ width: `${width}px` }}
      onMouseLeave={collapsed && peeking ? onPeekLeave : undefined}
      aria-label="Workspace navigation"
    >
      {/* Top 40px safe area for macOS overlay traffic lights + drag region */}
      <div className="sidebar-titlebar" data-tauri-drag-region>
        <div className="sidebar-titlebar-spacer" data-tauri-drag-region />
        {!collapsed && (
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleCollapse}
            title="Hide sidebar (⌘\)"
            aria-label="Hide sidebar"
          >
            <PanelLeftClose size={15} strokeWidth={1.7} />
          </button>
        )}
      </div>

      {/* Fixed top dual entry points (DESIGN.md §7.2) */}
      <div className="sidebar-primary-nav">
        <button
          type="button"
          className="nav-item"
          onClick={onOpenSearch}
          title="Quick Search (⌘K)"
        >
          <Search size={15} strokeWidth={1.75} className="nav-item-icon" />
          <span className="nav-item-label">Quick Search</span>
          <span className="nav-item-hint tabular-nums">⌘K</span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeRoute.view === "stream" ? "nav-item--active" : ""}`}
          onClick={onSelectStream}
        >
          <Clock size={15} strokeWidth={1.75} className="nav-item-icon" />
          <span className="nav-item-label">Stream &amp; Notes</span>
          <span className="nav-item-count tabular-nums">
            {formatCount(streamCount)}
          </span>
        </button>
      </div>

      {/* Unified Pages Tree */}
      <div className="sidebar-section-header">Pages</div>
      <div className="sidebar-tree" role="tree" aria-label="Pages">
        {pageTree.length === 0 ? (
          <div className="sidebar-empty">
            No pages yet. Add Markdown files under <code>pages/</code>.
          </div>
        ) : (
          pageTree.map((node) => (
            <TreeItem
              key={node.id}
              node={node}
              depth={0}
              activePageId={activeRoute.view === "page" ? activeRoute.id : null}
              expandedIds={expandedIds}
              onToggleExpand={toggleExpand}
              onSelectPage={onSelectPage}
            />
          ))
        )}
      </div>

      {/* Subtle footer for workspace switcher, reindex, and theme */}
      <div className="sidebar-footer">
        {switching ? (
          <form className="workspace-form" onSubmit={handleWorkspaceSubmit}>
            <input
              type="text"
              className="workspace-input"
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              placeholder="~/Documents/Quiet"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Escape") setSwitching(false);
              }}
            />
          </form>
        ) : (
          <button
            type="button"
            className="sidebar-workspace-btn"
            onClick={() => {
              setPathDraft(workspacePath);
              setSwitching(true);
            }}
            title={`Workspace: ${workspacePath} (click to switch)`}
          >
            <FolderOpen size={13} strokeWidth={1.7} />
            <span className="sidebar-workspace-name">
              {shortWorkspace || workspacePath}
            </span>
          </button>
        )}

        <div className="sidebar-footer-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onReindex}
            title="Rebuild local index"
            aria-label="Rebuild local index"
          >
            <RefreshCw size={13} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onCycleTheme}
            title={`Theme: ${themeLabel} (click to cycle)`}
            aria-label={`Switch theme (current: ${themeLabel})`}
          >
            <ThemeIcon size={14} strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div
          className="sidebar-resizer"
          onMouseDown={onStartResize}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
        />
      )}
    </aside>
  );
}

interface TreeItemProps {
  node: PageTreeNode;
  depth: number;
  activePageId: string | null;
  expandedIds: Record<string, boolean>;
  onToggleExpand: (id: string, evt: MouseEvent) => void;
  onSelectPage: (id: string) => void;
}

function TreeItem({
  node,
  depth,
  activePageId,
  expandedIds,
  onToggleExpand,
  onSelectPage,
}: TreeItemProps) {
  const hasChildren = node.children.length > 0;
  const isExpanded = Boolean(expandedIds[node.id]);
  const isActive = activePageId === node.id;

  return (
    <div role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined}>
      <div
        className={`tree-row ${isActive ? "tree-row--active" : ""}`}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        onClick={() => onSelectPage(node.id)}
      >
        {hasChildren ? (
          <button
            type="button"
            className={`tree-chevron ${isExpanded ? "tree-chevron--open" : ""}`}
            onClick={(evt) => onToggleExpand(node.id, evt)}
            aria-label={isExpanded ? "Collapse section" : "Expand section"}
          >
            <ChevronRight size={13} strokeWidth={1.9} />
          </button>
        ) : (
          <span className="tree-chevron-placeholder">
            <FileText size={13} strokeWidth={1.6} />
          </span>
        )}
        <span className="tree-row-title">{node.title}</span>
      </div>

      {hasChildren && isExpanded && (
        <div role="group">
          {node.children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              activePageId={activePageId}
              expandedIds={expandedIds}
              onToggleExpand={onToggleExpand}
              onSelectPage={onSelectPage}
            />
          ))}
        </div>
      )}
    </div>
  );
}
