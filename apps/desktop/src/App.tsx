import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { PanelLeftOpen } from "lucide-react";
import { api } from "./api";
import { DocumentView } from "./components/DocumentView";
import { ContextMenu } from "./components/ContextMenu";
import { ExternalFileView } from "./components/ExternalFileView";
import { FollowExternalMenu } from "./components/FollowExternalMenu";
import { PromoteModal } from "./components/PromoteModal";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { RecentHistoryMenu } from "./components/RecentHistoryMenu";
import { SearchModal } from "./components/SearchModal";
import { SettingsModal } from "./components/SettingsModal";
import { SidePeek } from "./components/SidePeek";
import { INITIAL_PEEK, computePeekLayout, peekReducer } from "./state/peek";
import { useElementWidth } from "./state/useElementWidth";
import { prefersReducedMotion } from "./state/motion";
import { Sidebar } from "./components/Sidebar";
import { StreamTimeline } from "./components/StreamTimeline";
import { runM2LiveVerification } from "./verifyM2";
import type {
  ActiveRoute,
  DocumentDetail,
  DocumentRecord,
  ExternalDocument,
  FollowedExternalFile,
  MonthBucket,
  PageTreeNode,
  RecentViewEntry,
  RecordRecentViewInput,
  SearchResult,
  ThemeMode,
  WorkspaceChangeEvent,
} from "./types";
import { formatTimestamp, setActiveDateFormat } from "./utils/format";
import { ICON, ICON_STROKE } from "./ui/icons";
import {
  applyTypography,
  loadTypography,
  saveTypography,
  type TypographySettings,
} from "./settings/typography";
import {
  pageDisplayFromMeta,
  pageDisplayToFields,
  type PageDisplay,
} from "./settings/pageDisplay";
import { FeedNameContext, loadFeedName, saveFeedName } from "./settings/feedName";
import {
  DateFormatContext,
  loadDateFormat,
  saveDateFormat,
} from "./settings/dateFormat";
import {
  MetadataVisibilityContext,
  loadMetadataVisibility,
  saveMetadataVisibility,
  type MetadataVisibility,
} from "./settings/metadataVisibility";
import { loadViewMode, type ListViewMode } from "./utils/viewMode";

const FIRST_PAINT_STREAM_LIMIT = 60;
const PAGE_STREAM_LIMIT = 500;
const THEME_STORAGE_KEY = "quiet.theme";

function loadSavedTheme(): ThemeMode {
  const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === "light" || saved === "dark" || saved === "system") {
    return saved;
  }
  return "system";
}

function resolveRelativeWorkspacePath(currentRelPath: string, rawHref: string): string {
  const withoutHash = rawHref.split("#")[0].split("?")[0].trim();
  let decoded = withoutHash;
  try {
    decoded = decodeURIComponent(withoutHash);
  } catch {
    // Keep raw path if percent-encoding is malformed.
  }
  const clean = decoded.replace(/^\/+/, "");
  if (clean.startsWith("pages/") || clean.startsWith("stream/")) {
    return clean;
  }
  const baseParts = currentRelPath.split("/").slice(0, -1);
  for (const part of clean.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
}

function findPageInTreeByHref(tree: PageTreeNode[], resolvedRel: string, rawHref: string): PageTreeNode | null {
  const norm = resolvedRel.toLowerCase();
  const baseStem = rawHref
    .split("#")[0]
    .split("?")[0]
    .split("/")
    .pop()
    ?.replace(/\.(md|markdown)$/i, "")
    .toLowerCase();

  let fallback: PageTreeNode | null = null;
  const walk = (nodes: PageTreeNode[]): PageTreeNode | null => {
    for (const node of nodes) {
      if (node.rel_path.toLowerCase() === norm) return node;
      if (!fallback && baseStem) {
        const nodeStem = node.rel_path
          .split("/")
          .pop()
          ?.replace(/\.md$/i, "")
          .toLowerCase();
        if (node.title.toLowerCase() === baseStem || nodeStem === baseStem) {
          fallback = node;
        }
      }
      const found = walk(node.children);
      if (found) return found;
    }
    return null;
  };
  return walk(tree) ?? fallback;
}

function countTreeDescendants(node: PageTreeNode): number {
  return node.children.reduce((acc, c) => acc + 1 + countTreeDescendants(c), 0);
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(loadSavedTheme);
  const [typography, setTypography] = useState<TypographySettings>(loadTypography);
  const [feedName, setFeedName] = useState<string>(loadFeedName);
  const [dateFormat, setDateFormat] = useState<string>(() => {
    const initial = loadDateFormat();
    setActiveDateFormat(initial);
    return initial;
  });
  const [metadataVisibility, setMetadataVisibility] = useState<MetadataVisibility>(
    loadMetadataVisibility
  );
  const [streamViewMode, setStreamViewMode] = useState<ListViewMode>(() => loadViewMode("stream"));
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    title: string;
    descendantCount: number;
  } | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(230);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarPeeking, setSidebarPeeking] = useState(false);

  // Navigation history stack (Cmd+[ / Cmd+])
  const [history, setHistory] = useState<ActiveRoute[]>([{ view: "stream" }]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const activeRoute = history[historyIndex] ?? { view: "stream" };

  // Workspace data
  const [workspacePath, setWorkspacePath] = useState("");
  const [streamItems, setStreamItems] = useState<DocumentRecord[]>([]);
  const [streamTotal, setStreamTotal] = useState(0);
  const [streamHasMore, setStreamHasMore] = useState(false);
  const [streamMonths, setStreamMonths] = useState<MonthBucket[]>([]);
  const [pageTree, setPageTree] = useState<PageTreeNode[]>([]);
  const [followedFiles, setFollowedFiles] = useState<FollowedExternalFile[]>([]);
  const [recentViews, setRecentViews] = useState<RecentViewEntry[]>([]);
  const [dropHover, setDropHover] = useState(false);
  const [activeDoc, setActiveDoc] = useState<DocumentDetail | null>(null);
  const [docLoading, setDocLoading] = useState(false);

  // Side peek: right-side slide-in detail panel (replaces the M2 Split Reference
  // Pane; DESIGN.md §7.2, docs/DECISIONS.md §8).
  const [peek, dispatchPeek] = useReducer(peekReducer, INITIAL_PEEK);
  const peekDocId = peek.docId;
  const [peekDoc, setPeekDoc] = useState<DocumentDetail | null>(null);
  const [peekLoading, setPeekLoading] = useState(false);
  const panesRef = useRef<HTMLDivElement>(null);
  const panesWidth = useElementWidth(panesRef);
  const primaryMeasure = (() => {
    if (activeRoute.view === "stream") {
      return streamViewMode === "grid" ? 1040 : 680;
    }
    if (activeRoute.view === "page" && activeDoc) {
      const w = pageDisplayFromMeta(activeDoc.record.meta_json).width;
      if (w === "full") return Number.POSITIVE_INFINITY;
      if (w === "wide") return 960;
    }
    return 680;
  })();
  const peekLayout = computePeekLayout(panesWidth, primaryMeasure);
  const openPeek = useCallback((id: string) => dispatchPeek({ type: "open", docId: id }), []);
  const closePeek = useCallback(() => dispatchPeek({ type: "close" }), []);

  // Selected stream entry for Cmd+Shift+P promotion
  const [selectedStreamEntry, setSelectedStreamEntry] = useState<DocumentRecord | null>(
    null
  );

  // Modals & triggers
  const [searchOpen, setSearchOpen] = useState(false);
  const [captureModalOpen, setCaptureModalOpen] = useState(false);
  const [promoteModalOpen, setPromoteModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inlineCaptureTrigger, setInlineCaptureTrigger] = useState(0);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);

  const loadingMoreRef = useRef(false);
  const benchRanRef = useRef(false);
  const verifyRanRef = useRef(false);
  const activeDocRef = useRef<DocumentDetail | null>(null);
  activeDocRef.current = activeDoc;
  const peekDocRef = useRef<DocumentDetail | null>(null);
  peekDocRef.current = peekDoc;

  // Sync theme attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // Apply typography CSS variables live and persist them (Settings → Typography).
  useEffect(() => {
    applyTypography(typography);
    saveTypography(typography);
  }, [typography]);

  // Persist the feed display name (Settings → Appearance); components read it from context.
  useEffect(() => {
    saveFeedName(feedName);
  }, [feedName]);

  // Persist date/time format pattern and sync module fallback.
  useEffect(() => {
    setActiveDateFormat(dateFormat);
    saveDateFormat(dateFormat);
  }, [dateFormat]);

  // Persist global metadata visibility (Settings → Metadata and Threads header menu).
  useEffect(() => {
    saveMetadataVisibility(metadataVisibility);
  }, [metadataVisibility]);

  const refreshWorkspace = useCallback(async () => {
    // Phase 1: minimal payload for instant first screen.
    const [info, streamRes, monthsRes, treeRes, recentRes, followedRes] = await Promise.all([
      api.getWorkspaceInfo(),
      api.listStream({ limit: FIRST_PAINT_STREAM_LIMIT, offset: 0 }),
      api.getStreamMonths(),
      api.getPageTree(),
      api.listRecentViews().catch(() => [] as RecentViewEntry[]),
      api.listFollowedFiles().catch(() => [] as FollowedExternalFile[]),
    ]);
    setWorkspacePath(info.stats.workspace_path);
    setStreamItems(streamRes.items);
    setStreamTotal(streamRes.total);
    setStreamHasMore(streamRes.has_more);
    setStreamMonths(monthsRes);
    setPageTree(treeRes);
    setRecentViews(recentRes);
    setFollowedFiles(followedRes);

    // Phase 2: hydrate remaining stream metadata asynchronously after first paint.
    const hydrateRest = async () => {
      if (!streamRes.has_more) return;
      const rest = await api.listStream({
        limit: 1500,
        offset: streamRes.items.length,
      });
      setStreamItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const extra = rest.items.filter((item) => !seen.has(item.id));
        return [...prev, ...extra];
      });
      setStreamTotal(rest.total);
      setStreamHasMore(rest.has_more);
    };

    // Optional automated macOS desktop benchmark harness (active only when QUIET_BENCH_REPORT is set).
    if (info.bench_mode && !benchRanRef.current) {
      benchRanRef.current = true;
      const afterDataMs = performance.now();
      const yieldTick = () =>
        new Promise<void>((resolve) => {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => resolve();
          ch.port2.postMessage(null);
        });

      void (async () => {
        try {
          await yieldTick();
          const firstPaintDeltaMs = performance.now() - afterDataMs;
          const coldStartTotalMs = info.startup_ms + firstPaintDeltaMs;

          await hydrateRest();
          await yieldTick();

          const scroller = document.querySelector<HTMLElement>(".canvas-scroll");
          const jsWorkTimes: number[] = [];
          let domCountDuringScroll = 0;
          if (scroller) {
            const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
            for (let step = 1; step <= 100; step += 1) {
              const workStart = performance.now();
              scroller.scrollTop = (maxScroll * step) / 100;
              void scroller.scrollHeight;
              jsWorkTimes.push(performance.now() - workStart);
              await yieldTick();
              if (step === 50) {
                domCountDuringScroll = document.querySelectorAll(".stream-entry").length;
              }
            }
          }

          jsWorkTimes.sort((a, b) => a - b);
          const avgJsWork =
            jsWorkTimes.reduce((acc, v) => acc + v, 0) / Math.max(1, jsWorkTimes.length);
          const p50JsWork = jsWorkTimes[Math.floor(jsWorkTimes.length * 0.5)] ?? 0;
          const p95JsWork = jsWorkTimes[Math.floor(jsWorkTimes.length * 0.95)] ?? 0;
          const maxJsWork = jsWorkTimes[jsWorkTimes.length - 1] ?? 0;

          const queries = ["影", "食之", "guancezhan", "rish", "rszy", "tauri"];
          const searches: Record<string, { hits: number; rust_ms: number; ipc_ms: number }> = {};
          for (const q of queries) {
            const t0 = performance.now();
            const res = await api.searchDocuments(q, 30);
            const ipcMs = performance.now() - t0;
            searches[q] = {
              hits: res.results.length,
              rust_ms: Number(res.elapsed_ms.toFixed(3)),
              ipc_ms: Number(ipcMs.toFixed(3)),
            };
          }

          await api.reportBenchMetrics({
            workspace_path: info.stats.workspace_path,
            stream_count: info.stats.stream_count,
            page_count: info.stats.page_count,
            cold_start_rust_to_ipc_ms: Number(info.startup_ms.toFixed(2)),
            cold_start_total_first_paint_ms: Number(coldStartTotalMs.toFixed(2)),
            scroll_steps: jsWorkTimes.length,
            scroll_main_thread_p50_ms: Number(p50JsWork.toFixed(3)),
            scroll_main_thread_avg_ms: Number(avgJsWork.toFixed(3)),
            scroll_main_thread_p95_ms: Number(p95JsWork.toFixed(3)),
            scroll_main_thread_max_ms: Number(maxJsWork.toFixed(3)),
            rendered_dom_entries_mid_scroll: domCountDuringScroll,
            searches,
          });
        } catch (err) {
          await api.reportBenchMetrics({ error: String(err) });
        }
      })();
    } else {
      void hydrateRest();
      if (info.verify_mode && !verifyRanRef.current) {
        verifyRanRef.current = true;
        void runM2LiveVerification({
          setTheme,
          setSearchOpen,
          navigate: (route) => {
            setHistory((prev) => [...prev, route]);
            setHistoryIndex((idx) => idx + 1);
          },
          openSplit: (id) => (id ? openPeek(id) : closePeek()),
        });
      }
    }
  }, []);

  // Initial cold-start load (purely async IPC, zero main-thread blocking).
  useEffect(() => {
    refreshWorkspace().catch((err) => {
      console.error("Failed to refresh workspace:", err);
      void api.reportBenchMetrics({ error: String(err) }).catch(() => {});
    });
  }, [refreshWorkspace]);

  // Listen to Rust file-watcher external updates (live CLI-to-editor closed loop).
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;
    api
      .onWorkspaceChanged((evt: WorkspaceChangeEvent) => {
        if (!active) return;
        void refreshWorkspace();

        const isFullSync =
          evt.changed_paths.length === 0 && evt.removed_paths.length === 0;

        // Live-reload open primary page if updated externally (EditorCanvas IME/view merge protects active edits).
        const curPrimary = activeDocRef.current;
        if (
          curPrimary &&
          (isFullSync || evt.changed_paths.includes(curPrimary.record.rel_path))
        ) {
          api
            .readDocument(curPrimary.record.id)
            .then((fresh) => {
              if (active) setActiveDoc(fresh);
            })
            .catch(() => {});
        }

        // Live-reload the side peek document if updated externally.
        const curSplit = peekDocRef.current;
        if (
          curSplit &&
          (isFullSync || evt.changed_paths.includes(curSplit.record.rel_path))
        ) {
          api
            .readDocument(curSplit.record.id)
            .then((fresh) => {
              if (active) setPeekDoc(fresh);
            })
            .catch(() => {});
        }
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [closePeek, openPeek, refreshWorkspace]);

  const recordView = useCallback((input: RecordRecentViewInput) => {
    api
      .recordRecentView(input)
      .then((updated) => setRecentViews(updated))
      .catch(() => {});
  }, []);

  // Load selected structured page on demand.
  useEffect(() => {
    if (activeRoute.view !== "page") {
      return;
    }
    let cancelled = false;
    setDocLoading(true);
    api
      .readDocument(activeRoute.id)
      .then((detail) => {
        if (!cancelled) {
          setActiveDoc(detail);
          recordView({
            key: detail.record.id,
            kind: detail.record.kind,
            doc_id: detail.record.id,
            path: detail.record.rel_path,
            title:
              detail.record.title ||
              (detail.record.kind === "stream"
                ? formatTimestamp(detail.record.created_ms)
                : "Untitled"),
          });
        }
      })
      .finally(() => {
        if (!cancelled) setDocLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRoute, recordView]);

  // Load the side peek document on demand (kept while the panel slides out).
  useEffect(() => {
    if (!peekDocId) {
      setPeekDoc(null);
      return;
    }
    let cancelled = false;
    setPeekLoading(true);
    api
      .readDocument(peekDocId)
      .then((detail) => {
        if (!cancelled) {
          setPeekDoc(detail);
          recordView({
            key: detail.record.id,
            kind: detail.record.kind,
            doc_id: detail.record.id,
            path: detail.record.rel_path,
            title:
              detail.record.title ||
              (detail.record.kind === "stream"
                ? formatTimestamp(detail.record.created_ms)
                : "Untitled"),
          });
        }
      })
      .finally(() => {
        if (!cancelled) setPeekLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [peekDocId, recordView]);

  const navigate = useCallback(
    (next: ActiveRoute) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        return [...sliced, next];
      });
      setHistoryIndex((idx) => idx + 1);
      setSidebarPeeking(false);
    },
    [historyIndex]
  );

  const navigateBack = useCallback(() => {
    setHistoryIndex((idx) => Math.max(0, idx - 1));
  }, []);

  const navigateForward = useCallback(() => {
    setHistoryIndex((idx) => Math.min(history.length - 1, idx + 1));
  }, [history.length]);

  const openPage = useCallback(
    (id: string, openInPeek = false) => {
      if (openInPeek) {
        openPeek(id);
        setSidebarPeeking(false);
      } else {
        navigate({ view: "page", id });
      }
    },
    [navigate, openPeek]
  );

  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Opens any Markdown path: workspace documents as pages / stream entries,
  // everything else as an in-place external file. Rust validates the path.
  const openPath = useCallback(
    async (path: string) => {
      try {
        const target = await api.resolveOpenPath(path);
        if (target.kind === "external") {
          navigate({ view: "external", path: target.path });
        } else if (target.record.kind === "page") {
          navigate({ view: "page", id: target.record.id });
        } else {
          navigate({ view: "stream", focusId: target.record.id });
        }
      } catch (err) {
        showToast(`Can't open ${path}: ${String(err)}`);
      }
    },
    [navigate, showToast]
  );
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;

  // Paths from argv / Finder "Open With" / `quiet <file>` are queued in Rust;
  // drain once on mount and whenever Rust signals new ones.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    const drain = () => {
      api
        .takePendingOpenPaths()
        .then(async (paths) => {
          for (const p of paths) {
            if (!active) return;
            await openPathRef.current(p);
          }
        })
        .catch(() => {});
    };
    void api
      .onOpenPathsPending(drain)
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {})
      .finally(() => {
        if (active) drain();
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Visual feedback when dragging Markdown files from Finder onto the window.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void api
      .onDragDropHover((hovering) => {
        if (active) setDropHover(hovering);
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleOpenFileDialog = useCallback(async () => {
    try {
      const picked = await api.pickMarkdownFile();
      if (picked) {
        await openPath(picked);
      }
    } catch (err) {
      showToast(`Couldn't open file picker: ${String(err)}`);
    }
  }, [openPath, showToast]);

  const handleImportExternalToInbox = useCallback(
    async (path: string) => {
      try {
        const imported = await api.importExternalToInbox(path);
        await refreshWorkspace();
        navigate({ view: "page", id: imported.id });
        showToast(`Copied "${imported.title}" to Inbox`);
      } catch (err) {
        showToast(`Couldn't copy to Inbox: ${String(err)}`);
      }
    },
    [navigate, refreshWorkspace, showToast]
  );

  const handleFollowExternal = useCallback(
    async (path: string) => {
      try {
        const updated = await api.followExternalFile(path);
        setFollowedFiles(updated);
        showToast("Pinned to sidebar Inbox");
      } catch (err) {
        showToast(`Couldn't follow file: ${String(err)}`);
      }
    },
    [showToast]
  );

  const handleUnfollowExternal = useCallback(
    async (path: string) => {
      try {
        const updated = await api.unfollowExternalFile(path);
        setFollowedFiles(updated);
      } catch (err) {
        showToast(`Couldn't unfollow file: ${String(err)}`);
      }
    },
    [showToast]
  );

  const handleExternalLoaded = useCallback(
    (doc: ExternalDocument) => {
      recordView({
        key: doc.path,
        kind: "external",
        doc_id: null,
        path: doc.path,
        title: doc.title,
      });
    },
    [recordView]
  );

  const handleSelectRecentEntry = useCallback(
    (entry: RecentViewEntry, openInPeek: boolean) => {
      if (entry.kind === "external") {
        void openPath(entry.path);
      } else if (entry.doc_id) {
        openPage(entry.doc_id, openInPeek);
      }
    },
    [openPage, openPath]
  );

  const handleClearRecentViews = useCallback(() => {
    api
      .clearRecentViews()
      .then(() => setRecentViews([]))
      .catch(() => {});
  }, []);

  const expandPeek = useCallback(() => {
    if (!peekDocId) return;
    navigate({ view: "page", id: peekDocId });
    dispatchPeek({ type: "close" });
  }, [navigate, peekDocId]);

  // Desktop keyboard shortcut matrix (DESIGN.md §7.3)
  useEffect(() => {
    const onKeyDown = (evt: KeyboardEvent) => {
      const mod = evt.metaKey || evt.ctrlKey;
      const target = evt.target as HTMLElement | null;
      const isEditing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (mod && evt.key.toLowerCase() === "k") {
        evt.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }

      // Cmd+Shift+\ (DESIGN.md §7.2) and Esc close the side peek.
      if (mod && evt.shiftKey && evt.key === "\\") {
        evt.preventDefault();
        closePeek();
        return;
      }

      if (
        evt.key === "Escape" &&
        !evt.defaultPrevented &&
        peek.phase === "open" &&
        !searchOpen &&
        !captureModalOpen &&
        !promoteModalOpen &&
        !settingsOpen
      ) {
        evt.preventDefault();
        closePeek();
        return;
      }

      if (mod && !evt.shiftKey && evt.key === "\\") {
        evt.preventDefault();
        setSidebarCollapsed((prev) => !prev);
        setSidebarPeeking(false);
        return;
      }

      if (mod && evt.key === ",") {
        evt.preventDefault();
        setSettingsOpen((prev) => !prev);
        return;
      }

      if (mod && evt.key.toLowerCase() === "o") {
        evt.preventDefault();
        void handleOpenFileDialog();
        return;
      }

      if (mod && evt.key.toLowerCase() === "j") {
        evt.preventDefault();
        setCaptureModalOpen(true);
        return;
      }

      if (mod && evt.key === "[") {
        evt.preventDefault();
        navigateBack();
        return;
      }

      if (mod && evt.key === "]") {
        evt.preventDefault();
        navigateForward();
        return;
      }

      // Cmd+Shift+P promotes active/selected stream entry into page tree (DESIGN.md §7.3)
      if (mod && evt.shiftKey && evt.key.toLowerCase() === "p") {
        if (activeRoute.view === "stream" && (selectedStreamEntry || streamItems[0])) {
          evt.preventDefault();
          if (!selectedStreamEntry && streamItems[0]) {
            setSelectedStreamEntry(streamItems[0]);
          }
          setPromoteModalOpen(true);
        }
        return;
      }

      if (
        !mod &&
        !evt.altKey &&
        !isEditing &&
        !searchOpen &&
        !captureModalOpen &&
        !promoteModalOpen &&
        activeRoute.view === "stream" &&
        evt.key.toLowerCase() === "n"
      ) {
        evt.preventDefault();
        setInlineCaptureTrigger((n) => n + 1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeRoute.view,
    captureModalOpen,
    closePeek,
    handleOpenFileDialog,
    peek.phase,
    settingsOpen,
    navigateBack,
    navigateForward,
    promoteModalOpen,
    searchOpen,
    selectedStreamEntry,
    streamItems,
  ]);

  const handleLoadMoreStream = useCallback(async () => {
    if (loadingMoreRef.current || !streamHasMore) return;
    loadingMoreRef.current = true;
    try {
      const res = await api.listStream({
        limit: PAGE_STREAM_LIMIT,
        offset: streamItems.length,
      });
      setStreamItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const extra = res.items.filter((item) => !seen.has(item.id));
        return [...prev, ...extra];
      });
      setStreamTotal(res.total);
      setStreamHasMore(res.has_more);
    } finally {
      loadingMoreRef.current = false;
    }
  }, [streamHasMore, streamItems.length]);

  const handleAddStreamEntry = useCallback(
    async (content: string, tags: string[]) => {
      const created = await api.addStreamEntry(content, tags);
      setStreamItems((prev) => [created, ...prev]);
      setStreamTotal((t) => t + 1);
      const monthsRes = await api.getStreamMonths();
      setStreamMonths(monthsRes);
    },
    []
  );

  const handleSaveDocument = useCallback(
    async (id: string, bodyMarkdown: string, title?: string) => {
      const updated = await api.saveDocument(id, bodyMarkdown, title);

      // Update local state optimistically without triggering watcher round-trip.
      setActiveDoc((prev) =>
        prev && prev.record.id === id
          ? { ...prev, record: updated, body_markdown: bodyMarkdown }
          : prev
      );
      setPeekDoc((prev) =>
        prev && prev.record.id === id
          ? { ...prev, record: updated, body_markdown: bodyMarkdown }
          : prev
      );
      if (updated.kind === "stream") {
        setStreamItems((prev) =>
          prev.map((item) => (item.id === id ? updated : item))
        );
      } else {
        const treeRes = await api.getPageTree();
        setPageTree(treeRes);
      }
    },
    []
  );

  const handleSetPageDisplay = useCallback(
    async (id: string, display: PageDisplay) => {
      try {
        const updated = await api.setDocumentProperties(id, pageDisplayToFields(display));
        const apply = (prev: DocumentDetail | null) =>
          prev && prev.record.id === id ? { ...prev, record: updated } : prev;
        setActiveDoc(apply);
        setPeekDoc(apply);
      } catch (err) {
        showToast(`Couldn't save page options: ${String(err)}`);
        throw err;
      }
    },
    [showToast]
  );

  const handleUpdateTimestamp = useCallback(
    async (id: string, field: "created" | "updated", nextMs: number) => {
      try {
        const updated = await api.updateDocumentTimestamps(
          id,
          field === "created" ? nextMs : null,
          field === "updated" ? nextMs : null
        );
        const apply = (prev: DocumentDetail | null) =>
          prev && prev.record.id === id ? { ...prev, record: updated } : prev;
        setActiveDoc(apply);
        setPeekDoc(apply);
        if (updated.kind === "stream") {
          setStreamItems((prev) =>
            prev
              .map((item) => (item.id === id ? updated : item))
              .sort((a, b) => b.created_ms - a.created_ms || b.id.localeCompare(a.id))
          );
          const monthsRes = await api.getStreamMonths();
          setStreamMonths(monthsRes);
        }
      } catch (err) {
        showToast(`Couldn't update time: ${String(err)}`);
      }
    },
    [showToast]
  );

  const handleDeleteDocument = useCallback(
    async (id: string, title: string) => {
      try {
        const res = await api.deleteDocument(id);
        const deletedSet = new Set(res.deleted_ids);
        if (peekDocId && deletedSet.has(peekDocId)) {
          dispatchPeek({ type: "close" });
          setPeekDoc(null);
        }
        if (activeRoute.view === "page" && deletedSet.has(activeRoute.id)) {
          setActiveDoc(null);
          navigate({ view: "stream" });
        }
        await refreshWorkspace();
        showToast(
          res.deleted_count > 1
            ? `Deleted "${title}" and ${res.deleted_count - 1} subpages`
            : `Deleted "${title}"`
        );
      } catch (err) {
        showToast(`Couldn't delete "${title}": ${String(err)}`);
      }
    },
    [activeRoute, navigate, peekDocId, refreshWorkspace, showToast]
  );

  const handleOpenInternalLink = useCallback(
    async (href: string, currentRelPath: string, openInPeek = false) => {
      const resolved = resolveRelativeWorkspacePath(currentRelPath, href);
      try {
        const target = await api.resolveOpenPath(resolved);
        if (target.kind === "workspace") {
          if (target.record.kind === "page" || openInPeek) {
            openPage(target.record.id, openInPeek);
          } else {
            navigate({ view: "stream", focusId: target.record.id });
          }
          return;
        }
      } catch {
        // Fall through to in-memory page tree lookup (handles shorthand or decoded names).
      }

      const matched = findPageInTreeByHref(pageTree, resolved, href);
      if (matched) {
        openPage(matched.id, openInPeek);
        return;
      }
      showToast(`Couldn't find linked page: ${href}`);
    },
    [navigate, openPage, pageTree, showToast]
  );

  const handleCreatePage = useCallback(
    async (parentId: string | null) => {
      const created = await api.createPage("Untitled", parentId);
      const treeRes = await api.getPageTree();
      setPageTree(treeRes);
      navigate({ view: "page", id: created.id });
    },
    [navigate]
  );

  const handleMovePage = useCallback(
    async (pageId: string, newParentId: string | null, newIndex: number) => {
      try {
        const nextTree = await api.movePage(pageId, newParentId, newIndex);
        setPageTree(nextTree);
        if (activeDocRef.current?.record.id === pageId) {
          const fresh = await api.readDocument(pageId);
          setActiveDoc(fresh);
        }
      } catch (err) {
        console.error("Failed to move page:", err);
      }
    },
    []
  );

  const handlePromoteStream = useCallback(
    async (streamId: string, title: string, parentId: string | null) => {
      const promoted = await api.promoteStreamToPage(streamId, title, parentId);
      await refreshWorkspace();
      navigate({ view: "page", id: promoted.id });
    },
    [navigate, refreshWorkspace]
  );

  const handleSelectSearchResult = useCallback(
    (result: SearchResult, openInPeek = false) => {
      if (openInPeek) {
        openPeek(result.id);
        return;
      }
      if (result.kind === "page") {
        navigate({ view: "page", id: result.id });
      } else {
        navigate({ view: "stream", focusId: result.id });
      }
    },
    [navigate, openPeek]
  );

  const handleStartResize = useCallback(
    (evt: React.MouseEvent) => {
      evt.preventDefault();
      const startX = evt.clientX;
      const startWidth = sidebarWidth;

      const onMove = (moveEvt: MouseEvent) => {
        const next = Math.min(360, Math.max(185, startWidth + moveEvt.clientX - startX));
        setSidebarWidth(next);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [sidebarWidth]
  );

  // Theme switch: "dip" through an opaque overlay in the target canvas colour.
  // The overlay only animates opacity (composited); the theme flips while it
  // fully covers the window, so the one repaint is never seen half-way. The View
  // Transitions API was rejected because it blocks rendering for a frame while
  // capturing snapshots (measured as a 33ms frame).
  const themeFadeRef = useRef<HTMLDivElement>(null);
  const changeTheme = useCallback((next: ThemeMode) => {
    const overlay = themeFadeRef.current;
    if (!overlay || typeof overlay.animate !== "function" || prefersReducedMotion()) {
      setTheme(next);
      return;
    }
    const dark =
      next === "dark" ||
      (next === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    overlay.style.backgroundColor = dark ? "#191919" : "#ffffff";
    const fadeIn = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 110,
      easing: "ease-in",
      fill: "forwards",
    });
    fadeIn.onfinish = () => {
      flushSync(() => setTheme(next));
      document.documentElement.setAttribute("data-theme", next);
      const fadeOut = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 170,
        easing: "ease-out",
        fill: "forwards",
      });
      fadeOut.onfinish = () => {
        fadeIn.cancel();
        fadeOut.cancel();
      };
    };
  }, []);

  const handleCycleTheme = useCallback(() => {
    changeTheme(theme === "system" ? "light" : theme === "light" ? "dark" : "system");
  }, [changeTheme, theme]);

  const handleReindex = useCallback(async () => {
    await api.reindexWorkspace();
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const handleSwitchWorkspace = useCallback(
    async (path: string) => {
      await api.switchWorkspace(path);
      setActiveDoc(null);
      dispatchPeek({ type: "close" });
      setPeekDoc(null);
      setHistory([{ view: "stream" }]);
      setHistoryIndex(0);
      await refreshWorkspace();
    },
    [refreshWorkspace]
  );

  return (
    <FeedNameContext.Provider value={feedName}>
      <DateFormatContext.Provider value={dateFormat}>
      <MetadataVisibilityContext.Provider value={metadataVisibility}>
      <div className="app-shell">
        <div ref={themeFadeRef} className="theme-fade" aria-hidden="true" />
        {/* Left edge hover trigger for Notion Peek Sidebar when collapsed */}
        {sidebarCollapsed && !sidebarPeeking && (
          <div
            className="peek-hotzone"
            onMouseEnter={() => setSidebarPeeking(true)}
            aria-hidden="true"
          />
        )}

        <Sidebar
          width={sidebarWidth}
          collapsed={sidebarCollapsed}
          peeking={sidebarPeeking}
          streamCount={streamTotal}
          pageTree={pageTree}
          followedFiles={followedFiles}
          activeRoute={activeRoute}
          peekDocId={peek.phase === "open" ? peekDocId : null}
          theme={theme}
          workspacePath={workspacePath}
          onSelectStream={() => navigate({ view: "stream" })}
          onSelectPage={openPage}
          onOpenExternalPath={(p) => void openPath(p)}
          onUnfollowExternal={(p) => void handleUnfollowExternal(p)}
          onOpenFileDialog={() => void handleOpenFileDialog()}
          onCreatePage={(parentId) => void handleCreatePage(parentId)}
          onDeletePage={(node) =>
            setPendingDelete({
              id: node.id,
              title: node.title || "Untitled",
              descendantCount: countTreeDescendants(node),
            })
          }
          onMovePage={(pageId, newParentId, newIndex) =>
            void handleMovePage(pageId, newParentId, newIndex)
          }
          onOpenSearch={() => setSearchOpen(true)}
          onToggleCollapse={() => {
            setSidebarCollapsed((c) => !c);
            setSidebarPeeking(false);
          }}
          onCycleTheme={handleCycleTheme}
          onOpenSettings={() => setSettingsOpen(true)}
          onReindex={() => void handleReindex()}
          onSwitchWorkspace={(path) => void handleSwitchWorkspace(path)}
          onStartResize={handleStartResize}
          onPeekLeave={() => setSidebarPeeking(false)}
        />

        <main className="main-canvas">
          {/* Clean draggable overlay titlebar strip (zero tabs, zero toolbar) */}
          <div className="canvas-titlebar" data-tauri-drag-region>
            {sidebarCollapsed && (
              <button
                type="button"
                className="icon-btn canvas-expand-sidebar-btn"
                onClick={() => {
                  setSidebarCollapsed(false);
                  setSidebarPeeking(false);
                }}
                title="Show sidebar (⌘\)"
                aria-label="Show sidebar"
              >
                <PanelLeftOpen size={ICON} strokeWidth={ICON_STROKE} />
              </button>
            )}
            <div className="canvas-titlebar-spacer" data-tauri-drag-region />
            <div className="canvas-titlebar-actions">
              {activeRoute.view === "external" && (
                <FollowExternalMenu
                  isFollowed={followedFiles.some((f) => f.path === activeRoute.path)}
                  onCopyToInbox={() => handleImportExternalToInbox(activeRoute.path)}
                  onFollowInPlace={() => handleFollowExternal(activeRoute.path)}
                  onUnfollow={() => handleUnfollowExternal(activeRoute.path)}
                />
              )}
              <RecentHistoryMenu
                entries={recentViews}
                activeRoute={activeRoute}
                workspacePath={workspacePath}
                onSelectEntry={handleSelectRecentEntry}
                onClear={handleClearRecentViews}
              />
            </div>
          </div>

          <div ref={panesRef} className="canvas-panes">
            <section
              className={`canvas-pane canvas-pane--primary ${
                peek.phase === "open" && peekLayout.shift > 0 ? "canvas-pane--shifted" : ""
              }`}
              style={{ ["--peek-shift" as string]: `${-peekLayout.shift}px` }}
            >
              {activeRoute.view === "stream" ? (
                <StreamTimeline
                  items={streamItems}
                  total={streamTotal}
                  hasMore={streamHasMore}
                  months={streamMonths}
                  focusId={activeRoute.focusId}
                  selectedStreamId={selectedStreamEntry?.id ?? null}
                  captureTrigger={inlineCaptureTrigger}
                  onLoadMore={() => void handleLoadMoreStream()}
                  onAddEntry={handleAddStreamEntry}
                  onSaveEntry={(id, md) => handleSaveDocument(id, md)}
                  onUpdateTimestamp={(id, ms) => handleUpdateTimestamp(id, "created", ms)}
                  onChangeMetadataVisibility={setMetadataVisibility}
                  onViewModeChange={setStreamViewMode}
                  onOpenInternalLink={(href, rel, inPeek) =>
                    void handleOpenInternalLink(href, rel, inPeek)
                  }
                  onSelectEntry={(rec) => setSelectedStreamEntry(rec)}
                  onPromoteEntry={(rec) => {
                    setSelectedStreamEntry(rec);
                    setPromoteModalOpen(true);
                  }}
                  onOpenEntry={(rec, inPeek) => openPage(rec.id, inPeek)}
                />
              ) : activeRoute.view === "external" ? (
                <ExternalFileView
                  path={activeRoute.path}
                  onError={showToast}
                  onLoaded={handleExternalLoaded}
                />
              ) : (
                <DocumentView
                  detail={activeDoc}
                  loading={docLoading}
                  onSelectPage={openPage}
                  onSaveDocument={handleSaveDocument}
                  onSetPageDisplay={handleSetPageDisplay}
                  onUpdateTimestamp={handleUpdateTimestamp}
                  onDeleteDocument={(id, title) => handleDeleteDocument(id, title)}
                  onOpenInternalLink={(href, rel, inPeek) =>
                    void handleOpenInternalLink(href, rel, inPeek)
                  }
                  onCreateSubpage={(pid) => handleCreatePage(pid)}
                  pageTree={pageTree}
                  onOpenStream={() => navigate({ view: "stream" })}
                />
              )}
            </section>

            {peekDocId && (
              <SidePeek
                phase={peek.phase}
                width={peekLayout.width}
                onClosed={() => dispatchPeek({ type: "closed" })}
              >
                <DocumentView
                  detail={peekDoc}
                  loading={peekLoading}
                  isPeek
                  onSelectPage={openPage}
                  onSaveDocument={handleSaveDocument}
                  onSetPageDisplay={handleSetPageDisplay}
                  onUpdateTimestamp={handleUpdateTimestamp}
                  onDeleteDocument={(id, title) => handleDeleteDocument(id, title)}
                  onOpenInternalLink={(href, rel, inPeek) =>
                    void handleOpenInternalLink(href, rel, inPeek)
                  }
                  onCreateSubpage={(pid) => handleCreatePage(pid)}
                  onClosePeek={closePeek}
                  onExpandPeek={expandPeek}
                  pageTree={pageTree}
                  onOpenStream={() => {
                    closePeek();
                    navigate({ view: "stream" });
                  }}
                />
              </SidePeek>
            )}
          </div>
        </main>

        <SearchModal
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSelectResult={handleSelectSearchResult}
          pageTree={pageTree}
          onSelectPage={openPage}
          onOpenPath={(path) => void openPath(path)}
        />

        <QuickCaptureModal
          open={captureModalOpen}
          onClose={() => setCaptureModalOpen(false)}
          onSubmit={handleAddStreamEntry}
        />

        <SettingsModal
          open={settingsOpen}
          theme={theme}
          typography={typography}
          feedName={feedName}
          dateFormat={dateFormat}
          metadataVisibility={metadataVisibility}
          onChangeTheme={changeTheme}
          onChangeTypography={setTypography}
          onChangeFeedName={setFeedName}
          onChangeDateFormat={setDateFormat}
          onChangeMetadataVisibility={setMetadataVisibility}
          onClose={() => setSettingsOpen(false)}
        />

        <PromoteModal
          open={promoteModalOpen}
          entry={selectedStreamEntry}
          pageTree={pageTree}
          onClose={() => setPromoteModalOpen(false)}
          onPromote={handlePromoteStream}
        />

        <ContextMenu
          onOpenInternalLink={(href) => {
            const currentRel =
              peekDoc?.record.rel_path ?? activeDoc?.record.rel_path ?? "pages/";
            void handleOpenInternalLink(href, currentRel, false);
          }}
        />

        {pendingDelete && (
          <div
            className="modal-backdrop"
            data-state="open"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setPendingDelete(null);
            }}
          >
            <div
              className="confirm-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Delete page"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setPendingDelete(null);
                }
              }}
            >
              <h3 className="confirm-modal-title">Delete “{pendingDelete.title}”?</h3>
              <p className="confirm-modal-body">
                {pendingDelete.descendantCount > 0
                  ? `This will permanently delete this page and its ${pendingDelete.descendantCount} nested ${
                      pendingDelete.descendantCount === 1 ? "subpage" : "subpages"
                    } from disk.`
                  : "This will permanently delete this Markdown file from disk."}
              </p>
              <div className="confirm-modal-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setPendingDelete(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  autoFocus
                  onClick={() => {
                    const target = pendingDelete;
                    setPendingDelete(null);
                    void handleDeleteDocument(target.id, target.title);
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}

        {dropHover && (
          <div className="drop-overlay" aria-live="polite">
            <div className="drop-overlay-card">Drop Markdown file to open in temporary view</div>
          </div>
        )}

        {toast && (
          <div key={toast.id} className="toast" role="alert" onClick={() => setToast(null)}>
            {toast.message}
          </div>
        )}
      </div>
      </MetadataVisibilityContext.Provider>
      </DateFormatContext.Provider>
    </FeedNameContext.Provider>
  );
}
