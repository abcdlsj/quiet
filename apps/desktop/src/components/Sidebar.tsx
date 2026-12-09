import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  ChevronRight,
  Clock,
  FileSymlink,
  FileText,
  FolderOpen,
  Monitor,
  Moon,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Star,
  Sun,
  X,
} from "@quiet/editor-canvas/icons";
import { usePresence } from "../state/usePresence";
import type { ActiveRoute, FollowedExternalFile, PageTreeNode, ThemeMode } from "../types";
import { formatCount } from "../utils/format";
import { baseName, stripWindowsVerbatimPrefix } from "../utils/pathQuery";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { useFeedName } from "../settings/feedName";
import { useT } from "../i18n";

type DropPosition = "before" | "inside" | "after";

/** Row left inset; matches `.nav-item` so tree icons share the nav icon column. */
const TREE_ROW_INSET = 6;
/** One icon slot (20px) + gap (6px): a child's icon sits under its parent's title. */
const TREE_INDENT = 26;
/** Must match the `quiet-tree-out` animation duration in app.css. */
const TREE_GROUP_EXIT_MS = 120;

interface DropHint {
  targetId: string;
  position: DropPosition;
}

interface SidebarProps {
  width: number;
  collapsed: boolean;
  peeking: boolean;
  streamCount: number;
  pageTree: PageTreeNode[];
  followedFiles?: FollowedExternalFile[];
  activeRoute: ActiveRoute;
  peekDocId: string | null;
  deletingIds?: ReadonlySet<string>;
  theme: ThemeMode;
  workspacePath: string;
  onSelectStream: () => void;
  onSelectPage: (id: string, openInPeek?: boolean) => void;
  onOpenExternalPath?: (path: string) => void;
  onUnfollowExternal?: (path: string) => void;
  onOpenFileDialog?: () => void;
  onCreatePage: (parentId: string | null) => void;
  onDeletePage?: (node: PageTreeNode) => void;
  onToggleFavorite?: (node: PageTreeNode) => void;
  onReorderFavorites?: (orderedIds: string[]) => void;
  onMovePage: (pageId: string, newParentId: string | null, newIndex: number) => void;
  onOpenSearch: () => void;
  onToggleCollapse: () => void;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
  onReindex: () => Promise<void> | void;
  onSwitchWorkspace: (path: string) => void;
  onStartResize: (evt: MouseEvent) => void;
  onPeekLeave: () => void;
  /** Optional minimalist update indicator placed in the sidebar footer. */
  updateSlot?: ReactNode;
  initialExpandedIds?: Record<string, boolean> | null;
  onExpandedIdsChange?: (ids: Record<string, boolean>) => void;
}

const INBOX_PAGE_REL_PATH = "pages/Inbox.md";

interface FavoriteEntry {
  node: PageTreeNode;
  parentTitle: string | null;
}

function collectFavorites(
  nodes: PageTreeNode[],
  parentTitle: string | null = null,
  acc: FavoriteEntry[] = []
): FavoriteEntry[] {
  for (const node of nodes) {
    if (node.is_favorite) {
      acc.push({ node, parentTitle });
    }
    if (node.children.length > 0) {
      collectFavorites(node.children, node.title || "Untitled", acc);
    }
  }
  return acc;
}

export function Sidebar({
  width,
  collapsed,
  peeking,
  streamCount,
  pageTree,
  followedFiles = [],
  activeRoute,
  peekDocId,
  deletingIds,
  theme,
  workspacePath,
  onSelectStream,
  onSelectPage,
  onOpenExternalPath,
  onUnfollowExternal,
  onOpenFileDialog,
  onCreatePage,
  onDeletePage,
  onToggleFavorite,
  onReorderFavorites,
  onMovePage,
  onOpenSearch,
  onToggleCollapse,
  onCycleTheme,
  onOpenSettings,
  onReindex,
  onSwitchWorkspace,
  onStartResize,
  onPeekLeave,
  updateSlot,
  initialExpandedIds,
  onExpandedIdsChange,
}: SidebarProps) {
  const feedName = useFeedName();
  const t = useT();
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(
    () => initialExpandedIds ?? {}
  );
  useEffect(() => {
    if (initialExpandedIds) {
      setExpandedIds(initialExpandedIds);
    }
  }, [initialExpandedIds]);
  useEffect(() => {
    onExpandedIdsChange?.(expandedIds);
  }, [expandedIds, onExpandedIdsChange]);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleReindexClick = useCallback(async () => {
    if (reindexing) return;
    setReindexing(true);
    try {
      await Promise.all([
        Promise.resolve(onReindex()),
        new Promise<void>((resolve) => window.setTimeout(resolve, 600)),
      ]);
    } finally {
      if (mountedRef.current) setReindexing(false);
    }
  }, [onReindex, reindexing]);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [pathDraft, setPathDraft] = useState(workspacePath);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const [favDraggingId, setFavDraggingId] = useState<string | null>(null);
  const [favDropTargetId, setFavDropTargetId] = useState<string | null>(null);
  const [pageMenu, setPageMenu] = useState<{
    x: number;
    y: number;
    node: PageTreeNode;
  } | null>(null);
  const pageMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pageMenu) return;
    const onPointerDown = (evt: PointerEvent) => {
      if (!pageMenuRef.current?.contains(evt.target as Node)) setPageMenu(null);
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") setPageMenu(null);
    };
    const close = () => setPageMenu(null);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
    };
  }, [pageMenu]);

  const handleOpenPageContextMenu = useCallback(
    (node: PageTreeNode, evt: MouseEvent) => {
      evt.preventDefault();
      evt.stopPropagation();
      const x = Math.min(evt.clientX, Math.max(8, window.innerWidth - 196));
      const y = Math.min(evt.clientY, Math.max(8, window.innerHeight - 156));
      setPageMenu({ x, y, node });
    },
    []
  );

  const toggleExpand = (id: string, evt: MouseEvent) => {
    evt.stopPropagation();
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const closeWorkspaceMenu = () => {
    setWorkspaceMenuOpen(false);
    setSwitching(false);
  };

  // Dismiss the workspace popover on outside click or Escape.
  useEffect(() => {
    if (!workspaceMenuOpen) return;
    const onPointerDown = (evt: PointerEvent) => {
      if (!workspaceRef.current?.contains(evt.target as Node)) closeWorkspaceMenu();
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") closeWorkspaceMenu();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [workspaceMenuOpen]);

  const handleWorkspaceSubmit = (evt: React.FormEvent) => {
    evt.preventDefault();
    const trimmed = pathDraft.trim();
    if (trimmed) {
      onSwitchWorkspace(trimmed);
      closeWorkspaceMenu();
    }
  };

  // dragover fires continuously (~every 50ms) even without movement; only re-render
  // the tree when the drop target or position actually changes.
  const updateDropHint = useCallback((hint: DropHint | null) => {
    setDropHint((prev) =>
      prev?.targetId === hint?.targetId && prev?.position === hint?.position ? prev : hint
    );
  }, []);

  const clearDrag = () => {
    setDraggingId(null);
    setDropHint(null);
    setRootDropActive(false);
  };

  const handleDropOnNode = (
    targetNode: PageTreeNode,
    parentId: string | null,
    siblingIndex: number,
    position: DropPosition
  ) => {
    const sourceId = draggingId;
    clearDrag();
    if (!sourceId || sourceId === targetNode.id) return;

    if (position === "inside") {
      setExpandedIds((prev) => ({ ...prev, [targetNode.id]: true }));
      onMovePage(sourceId, targetNode.id, targetNode.children.length);
    } else if (position === "before") {
      onMovePage(sourceId, parentId, siblingIndex);
    } else {
      onMovePage(sourceId, parentId, siblingIndex + 1);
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
  const themeLabel = t.theme[theme];

  const displayWorkspacePath = stripWindowsVerbatimPrefix(workspacePath);
  const workspaceName = baseName(displayWorkspacePath);
  const inboxNode = pageTree.find((node) => node.rel_path === INBOX_PAGE_REL_PATH) ?? null;
  const regularPages = inboxNode
    ? pageTree.filter((node) => node.id !== inboxNode.id)
    : pageTree;
  const inboxChildren = inboxNode?.children ?? [];
  const showInbox =
    followedFiles.length > 0 ||
    inboxChildren.length > 0 ||
    (inboxNode !== null && activeRoute.view === "page" && activeRoute.id === inboxNode.id);

  const favorites = collectFavorites(pageTree).sort((a, b) => {
    const ao = a.node.favorite_order ?? Number.MAX_SAFE_INTEGER;
    const bo = b.node.favorite_order ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return (a.node.title || "").localeCompare(b.node.title || "");
  });

  const handleDropFavorite = (targetId: string) => {
    const sourceId = favDraggingId;
    setFavDraggingId(null);
    setFavDropTargetId(null);
    if (!sourceId || sourceId === targetId || !onReorderFavorites) return;
    const ids = favorites.map((f) => f.node.id);
    const fromIdx = ids.indexOf(sourceId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, sourceId);
    onReorderFavorites(ids);
  };

  return (
    <aside
      className={className}
      style={{ width: `${width}px` }}
      onMouseLeave={collapsed && peeking ? onPeekLeave : undefined}
      aria-label={t.sidebar.ariaNav}
    >
      {/* Top 40px safe area for macOS overlay traffic lights + drag region */}
      <div className="sidebar-titlebar" data-tauri-drag-region>
        <div className="sidebar-titlebar-spacer" data-tauri-drag-region />
        {!collapsed && (
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleCollapse}
            title={t.sidebar.hideSidebarTitle}
            aria-label={t.sidebar.hideSidebar}
          >
            <PanelLeftClose size={ICON} strokeWidth={ICON_STROKE} />
          </button>
        )}
      </div>

      {/* Fixed top dual entry points (DESIGN.md §7.2) */}
      <div className="sidebar-primary-nav">
        <button
          type="button"
          className="nav-item"
          onClick={onOpenSearch}
          title={t.sidebar.quickSearchTitle}
        >
          <Search size={ICON} strokeWidth={ICON_STROKE} className="nav-item-icon" />
          <span className="nav-item-label">{t.sidebar.quickSearch}</span>
          <span className="nav-item-hint tabular-nums">⌘K</span>
        </button>

        <button
          type="button"
          className={`nav-item ${activeRoute.view === "stream" ? "nav-item--active" : ""}`}
          onClick={onSelectStream}
        >
          <Clock size={ICON} strokeWidth={ICON_STROKE} className="nav-item-icon" />
          <span className="nav-item-label">{feedName}</span>
          <span className="nav-item-count tabular-nums">
            {formatCount(streamCount)}
          </span>
        </button>
      </div>

      {/* Inbox: followed external files and copied Inbox pages */}
      {showInbox && (
        <>
          <div className="sidebar-section-header">
            <span>{t.sidebar.inbox}</span>
            <span className="sidebar-section-count tabular-nums">
              {inboxChildren.length + followedFiles.length}
            </span>
          </div>
          <div className="sidebar-inbox" role="list" aria-label={t.sidebar.inbox}>
            {inboxChildren.map((node, index) => (
              <TreeItem
                key={node.id}
                node={node}
                parentId={inboxNode?.id ?? null}
                siblingIndex={index}
                depth={0}
                activePageId={activeRoute.view === "page" ? activeRoute.id : null}
                peekDocId={peekDocId}
                deletingIds={deletingIds}
                expandedIds={expandedIds}
                draggingId={draggingId}
                dropHint={dropHint}
                onToggleExpand={toggleExpand}
                onSelectPage={onSelectPage}
                onCreateSubpage={(pid) => {
                  setExpandedIds((prev) => ({ ...prev, [pid]: true }));
                  onCreatePage(pid);
                }}
                onContextMenuNode={handleOpenPageContextMenu}
                onDragStartNode={(id) => setDraggingId(id)}
                onDragOverNode={updateDropHint}
                onDropOnNode={handleDropOnNode}
                onDragEndNode={clearDrag}
              />
            ))}
            {followedFiles.map((file) => {
              const isActive =
                activeRoute.view === "external" && activeRoute.path === file.path;
              return (
                <div
                  key={file.path}
                  role="listitem"
                  className={`tree-row inbox-external-row ${
                    isActive ? "tree-row--active" : ""
                  }`}
                  style={{ paddingLeft: `${TREE_ROW_INSET}px` }}
                  onClick={() => onOpenExternalPath?.(file.path)}
                  title={t.sidebar.tempReadOnlyTitle(file.path)}
                >
                  <span className="tree-chevron-placeholder">
                    <FileSymlink size={ICON_SM} strokeWidth={ICON_STROKE} />
                  </span>
                  <span className="tree-row-title">{file.title}</span>
                  {onUnfollowExternal && (
                    <button
                      type="button"
                      className="tree-row-add"
                      onClick={(evt) => {
                        evt.stopPropagation();
                        onUnfollowExternal(file.path);
                      }}
                      title={t.sidebar.unfollowFromInbox}
                      aria-label={t.sidebar.unfollowAria(file.title)}
                    >
                      <X size={ICON_SM} strokeWidth={ICON_STROKE} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Favorites: pinned pages for one-click access */}
      {favorites.length > 0 && (
        <>
          <div className="sidebar-section-header">
            <span>{t.sidebar.favorites}</span>
            <span className="sidebar-section-count tabular-nums">
              {favorites.length}
            </span>
          </div>
          <div className="sidebar-favorites" role="list" aria-label={t.sidebar.favorites}>
            {favorites.map(({ node, parentTitle }) => {
              const isActive =
                activeRoute.view === "page" && activeRoute.id === node.id;
              const isPeek = peekDocId === node.id;
              const isDeleting = deletingIds?.has(node.id) ?? false;
              const isDropTarget =
                favDropTargetId === node.id && favDraggingId !== node.id;
              return (
                <div
                  key={node.id}
                  role="listitem"
                  draggable={!isDeleting && Boolean(onReorderFavorites)}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", node.id);
                    setFavDraggingId(node.id);
                  }}
                  onDragOver={(e) => {
                    if (!favDraggingId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (favDropTargetId !== node.id) setFavDropTargetId(node.id);
                  }}
                  onDragLeave={() => {
                    if (favDropTargetId === node.id) setFavDropTargetId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleDropFavorite(node.id);
                  }}
                  onDragEnd={() => {
                    setFavDraggingId(null);
                    setFavDropTargetId(null);
                  }}
                  className={[
                    "tree-row",
                    "favorite-row",
                    isActive ? "tree-row--active" : "",
                    isPeek ? "tree-row--peek" : "",
                    isDeleting ? "tree-row--deleting" : "",
                    favDraggingId === node.id ? "tree-row--dragging" : "",
                    isDropTarget ? "tree-row--drop-before" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{ paddingLeft: `${TREE_ROW_INSET}px` }}
                  onClick={(e) => {
                    if (isDeleting) return;
                    onSelectPage(node.id, e.altKey);
                  }}
                  onContextMenu={(e) => {
                    if (isDeleting) {
                      e.preventDefault();
                      return;
                    }
                    handleOpenPageContextMenu(node, e);
                  }}
                  title={t.sidebar.favoriteTitle(node.title || t.common.untitled, parentTitle)}
                >
                  <span className="tree-chevron-placeholder">
                    <Star
                      size={ICON_SM}
                      strokeWidth={ICON_STROKE}
                      className="favorite-row-icon"
                    />
                  </span>
                  <span className="tree-row-title">{node.title || t.common.untitled}</span>
                  {parentTitle && (
                    <span className="favorite-row-parent">{parentTitle}</span>
                  )}
                  {onToggleFavorite && (
                    <button
                      type="button"
                      className="tree-row-add"
                      onClick={(evt) => {
                        evt.stopPropagation();
                        onToggleFavorite(node);
                      }}
                      title={t.sidebar.removeFromFavorites}
                      aria-label={t.sidebar.removeFromFavoritesAria(node.title || t.common.untitled)}
                    >
                      <X size={ICON_SM} strokeWidth={ICON_STROKE} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Unified Pages Tree with unlimited nesting & drag-and-drop */}
      <div className="sidebar-section-header">
        <span>{t.sidebar.pages}</span>
        <button
          type="button"
          className="icon-btn icon-btn--sm sidebar-add-page-btn"
          onClick={() => onCreatePage(null)}
          title={t.sidebar.newPage}
          aria-label={t.sidebar.newPage}
        >
          <Plus size={ICON_SM} strokeWidth={ICON_STROKE} />
        </button>
      </div>

      <div className="sidebar-tree" role="tree" aria-label={t.sidebar.pages}>
        {regularPages.length === 0 ? (
          <div className="sidebar-empty">
            {t.sidebar.noPagesPrefix}
            <strong>+</strong>
            {t.sidebar.noPagesMiddle}
            <code>pages/</code>
            {t.sidebar.noPagesSuffix}
          </div>
        ) : (
          regularPages.map((node, index) => (
            <TreeItem
              key={node.id}
              node={node}
              parentId={null}
              siblingIndex={index}
              depth={0}
              activePageId={activeRoute.view === "page" ? activeRoute.id : null}
              peekDocId={peekDocId}
              deletingIds={deletingIds}
              expandedIds={expandedIds}
              draggingId={draggingId}
              dropHint={dropHint}
              onToggleExpand={toggleExpand}
              onSelectPage={onSelectPage}
              onCreateSubpage={(pid) => {
                setExpandedIds((prev) => ({ ...prev, [pid]: true }));
                onCreatePage(pid);
              }}
              onContextMenuNode={handleOpenPageContextMenu}
              onDragStartNode={(id) => setDraggingId(id)}
              onDragOverNode={updateDropHint}
              onDropOnNode={handleDropOnNode}
              onDragEndNode={clearDrag}
            />
          ))
        )}

        {/* Root-level drop target for un-nesting dragged subpages */}
        {draggingId && (
          <div
            className={`tree-root-dropzone ${
              rootDropActive ? "tree-root-dropzone--active" : ""
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              updateDropHint(null);
              setRootDropActive(true);
            }}
            onDragLeave={() => setRootDropActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              const sourceId = draggingId;
              clearDrag();
              if (sourceId) {
                onMovePage(sourceId, null, pageTree.length);
              }
            }}
          >
            {t.sidebar.dropToRoot}
          </div>
        )}
      </div>

      {/* Subtle footer for workspace switcher, reindex, and theme */}
      <div className="sidebar-footer">
        <div className="sidebar-workspace" ref={workspaceRef}>
          <button
            type="button"
            className={`sidebar-workspace-btn ${
              workspaceMenuOpen ? "sidebar-workspace-btn--open" : ""
            }`}
            onClick={() => {
              if (workspaceMenuOpen) {
                closeWorkspaceMenu();
              } else {
                setPathDraft(displayWorkspacePath);
                setWorkspaceMenuOpen(true);
              }
            }}
            aria-haspopup="dialog"
            aria-expanded={workspaceMenuOpen}
            aria-label={t.sidebar.workspaceAria(displayWorkspacePath)}
          >
            <FolderOpen size={ICON_SM} strokeWidth={ICON_STROKE} />
            <span className="sidebar-workspace-name">
              {workspaceName || displayWorkspacePath}
            </span>
          </button>
          {!workspaceMenuOpen && displayWorkspacePath && (
            <div className="sidebar-workspace-tooltip" role="tooltip">
              {displayWorkspacePath}
            </div>
          )}
          {workspaceMenuOpen && (
            <div className="workspace-popover" role="dialog" aria-label={t.sidebar.workspaceDialog}>
              <div className="workspace-popover-label">{t.sidebar.currentWorkspace}</div>
              <div className="workspace-popover-path">{displayWorkspacePath}</div>
              {switching ? (
                <form className="workspace-form" onSubmit={handleWorkspaceSubmit}>
                  <input
                    type="text"
                    className="workspace-input"
                    value={pathDraft}
                    onChange={(e) => setPathDraft(e.target.value)}
                    placeholder="~/Documents/Quiet"
                    aria-label={t.sidebar.newWorkspacePath}
                    autoFocus
                  />
                </form>
              ) : (
                <div className="workspace-popover-actions">
                  <button
                    type="button"
                    className="workspace-popover-action"
                    onClick={() => setSwitching(true)}
                  >
                    {t.sidebar.switchWorkspace}
                  </button>
                  {onOpenFileDialog && (
                    <button
                      type="button"
                      className="workspace-popover-action"
                      onClick={() => {
                        closeWorkspaceMenu();
                        onOpenFileDialog();
                      }}
                    >
                      {t.sidebar.openMarkdownFile}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="sidebar-footer-actions">
          {updateSlot}
          <button
            type="button"
            className="icon-btn"
            onClick={() => void handleReindexClick()}
            disabled={reindexing}
            aria-busy={reindexing || undefined}
            title={t.sidebar.rebuildIndex}
            aria-label={t.sidebar.rebuildIndex}
          >
            <RefreshCw
              size={ICON_SM}
              strokeWidth={ICON_STROKE}
              className={reindexing ? "icon-spin" : undefined}
            />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onCycleTheme}
            title={t.sidebar.themeTitle(themeLabel)}
            aria-label={t.sidebar.themeAria(themeLabel)}
          >
            <ThemeIcon size={ICON_SM} strokeWidth={ICON_STROKE} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenSettings}
            title={t.sidebar.settingsTitle}
            aria-label={t.sidebar.openSettings}
          >
            <Settings size={ICON_SM} strokeWidth={ICON_STROKE} />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div
          className="sidebar-resizer"
          onMouseDown={onStartResize}
          role="separator"
          aria-orientation="vertical"
          aria-label={t.sidebar.resizeSidebar}
        />
      )}

      {pageMenu && (
        <div
          ref={pageMenuRef}
          className="context-menu"
          role="menu"
          data-state="open"
          style={{ left: pageMenu.x, top: pageMenu.y }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => {
              const target = pageMenu.node;
              setPageMenu(null);
              onSelectPage(target.id, true);
            }}
          >
            <span>{t.sidebar.openInSidePeek}</span>
            <kbd className="context-menu-shortcut">{t.sidebar.altClick}</kbd>
          </button>
          {onToggleFavorite && (
            <button
              type="button"
              role="menuitem"
              className="context-menu-item"
              onClick={() => {
                const target = pageMenu.node;
                setPageMenu(null);
                onToggleFavorite(target);
              }}
            >
              <span>
                {pageMenu.node.is_favorite
                  ? t.sidebar.removeFromFavorites
                  : t.sidebar.addToFavorites}
              </span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => {
              const target = pageMenu.node;
              setPageMenu(null);
              setExpandedIds((prev) => ({ ...prev, [target.id]: true }));
              onCreatePage(target.id);
            }}
          >
            <span>{t.sidebar.addSubpage}</span>
          </button>
          {onDeletePage && (
            <>
              <div className="context-menu-separator" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="context-menu-item context-menu-item--danger"
                onClick={() => {
                  const target = pageMenu.node;
                  setPageMenu(null);
                  onDeletePage(target);
                }}
              >
                <span>{t.sidebar.deletePage}</span>
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

interface TreeItemProps {
  node: PageTreeNode;
  parentId: string | null;
  siblingIndex: number;
  depth: number;
  activePageId: string | null;
  peekDocId: string | null;
  deletingIds?: ReadonlySet<string>;
  expandedIds: Record<string, boolean>;
  draggingId: string | null;
  dropHint: DropHint | null;
  onToggleExpand: (id: string, evt: MouseEvent) => void;
  onSelectPage: (id: string, openInPeek?: boolean) => void;
  onCreateSubpage: (parentId: string) => void;
  onContextMenuNode: (node: PageTreeNode, evt: MouseEvent) => void;
  onDragStartNode: (id: string) => void;
  onDragOverNode: (hint: DropHint | null) => void;
  onDropOnNode: (
    targetNode: PageTreeNode,
    parentId: string | null,
    siblingIndex: number,
    position: DropPosition
  ) => void;
  onDragEndNode: () => void;
}

function TreeItem({
  node,
  parentId,
  siblingIndex,
  depth,
  activePageId,
  peekDocId,
  deletingIds,
  expandedIds,
  draggingId,
  dropHint,
  onToggleExpand,
  onSelectPage,
  onCreateSubpage,
  onContextMenuNode,
  onDragStartNode,
  onDragOverNode,
  onDropOnNode,
  onDragEndNode,
}: TreeItemProps) {
  const t = useT();
  const hasChildren = node.children.length > 0;
  const isExpanded = Boolean(expandedIds[node.id]);
  const isActive = activePageId === node.id;
  const isPeeked = peekDocId === node.id;
  const isDragging = draggingId === node.id;
  const isDeleting = Boolean(deletingIds?.has(node.id));
  const activeDropPos = dropHint?.targetId === node.id ? dropHint.position : null;
  const groupPresence = usePresence(hasChildren && isExpanded, TREE_GROUP_EXIT_MS);

  const computeDropPosition = (evt: DragEvent<HTMLDivElement>): DropPosition => {
    const rect = evt.currentTarget.getBoundingClientRect();
    const ratio = (evt.clientY - rect.top) / Math.max(1, rect.height);
    if (ratio < 0.28) return "before";
    if (ratio > 0.72) return "after";
    return "inside";
  };

  return (
    <div role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined}>
      <div
        className={[
          "tree-row",
          isActive ? "tree-row--active" : "",
          isPeeked ? "tree-row--peek" : "",
          isDragging ? "tree-row--dragging" : "",
          isDeleting ? "tree-row--deleting" : "",
          activeDropPos === "before" ? "tree-row--drop-before" : "",
          activeDropPos === "inside" ? "tree-row--drop-inside" : "",
          activeDropPos === "after" ? "tree-row--drop-after" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ paddingLeft: `${TREE_ROW_INSET + depth * TREE_INDENT}px` }}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", node.id);
          onDragStartNode(node.id);
        }}
        onDragOver={(e) => {
          if (!draggingId || draggingId === node.id) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          onDragOverNode({
            targetId: node.id,
            position: computeDropPosition(e),
          });
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onDropOnNode(node, parentId, siblingIndex, computeDropPosition(e));
        }}
        onDragEnd={onDragEndNode}
        onClick={(e) => onSelectPage(node.id, e.altKey)}
        onContextMenu={(e) => onContextMenuNode(node, e)}
        title={node.title}
      >
        {hasChildren ? (
          <button
            type="button"
            className={`tree-chevron ${isExpanded ? "tree-chevron--open" : ""}`}
            onClick={(evt) => onToggleExpand(node.id, evt)}
            aria-label={isExpanded ? t.sidebar.collapseSection : t.sidebar.expandSection}
          >
            <ChevronRight size={ICON_SM} strokeWidth={ICON_STROKE} />
          </button>
        ) : (
          <span className="tree-chevron-placeholder">
            <FileText size={ICON} strokeWidth={ICON_STROKE} />
          </span>
        )}
        <span className="tree-row-title">{node.title}</span>
        <button
          type="button"
          className="tree-row-add"
          onClick={(evt) => {
            evt.stopPropagation();
            onCreateSubpage(node.id);
          }}
          title={t.sidebar.addSubpageLower}
          aria-label={t.sidebar.addSubpageUnder(node.title)}
        >
          <Plus size={ICON_SM} strokeWidth={ICON_STROKE} />
        </button>
      </div>

      {hasChildren && groupPresence !== "unmounted" && (
        <div
          role="group"
          className={`tree-group ${groupPresence === "exiting" ? "tree-group--closing" : ""}`}
        >
          {node.children.map((child, idx) => (
            <TreeItem
              key={child.id}
              node={child}
              parentId={node.id}
              siblingIndex={idx}
              depth={depth + 1}
              activePageId={activePageId}
              peekDocId={peekDocId}
              deletingIds={deletingIds}
              expandedIds={expandedIds}
              draggingId={draggingId}
              dropHint={dropHint}
              onToggleExpand={onToggleExpand}
              onSelectPage={onSelectPage}
              onCreateSubpage={onCreateSubpage}
              onContextMenuNode={onContextMenuNode}
              onDragStartNode={onDragStartNode}
              onDragOverNode={onDragOverNode}
              onDropOnNode={onDropOnNode}
              onDragEndNode={onDragEndNode}
            />
          ))}
        </div>
      )}
    </div>
  );
}
