import { useCallback, useEffect, useRef, useState } from "react";
import { PanelLeftOpen } from "lucide-react";
import { api } from "./api";
import { DocumentView } from "./components/DocumentView";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { SearchModal } from "./components/SearchModal";
import { Sidebar } from "./components/Sidebar";
import { StreamTimeline } from "./components/StreamTimeline";
import type {
  ActiveRoute,
  DocumentDetail,
  DocumentRecord,
  MonthBucket,
  PageTreeNode,
  SearchResult,
  ThemeMode,
} from "./types";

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

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(loadSavedTheme);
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
  const [activeDoc, setActiveDoc] = useState<DocumentDetail | null>(null);
  const [docLoading, setDocLoading] = useState(false);

  // Modals & triggers
  const [searchOpen, setSearchOpen] = useState(false);
  const [captureModalOpen, setCaptureModalOpen] = useState(false);
  const [inlineCaptureTrigger, setInlineCaptureTrigger] = useState(0);

  const loadingMoreRef = useRef(false);
  const benchRanRef = useRef(false);

  // Sync theme attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  const refreshWorkspace = useCallback(async () => {
    // Phase 1: minimal payload for instant first screen (< 150ms cold start target).
    const [info, streamRes, monthsRes, treeRes] = await Promise.all([
      api.getWorkspaceInfo(),
      api.listStream({ limit: FIRST_PAINT_STREAM_LIMIT, offset: 0 }),
      api.getStreamMonths(),
      api.getPageTree(),
    ]);
    setWorkspacePath(info.stats.workspace_path);
    setStreamItems(streamRes.items);
    setStreamTotal(streamRes.total);
    setStreamHasMore(streamRes.has_more);
    setStreamMonths(monthsRes);
    setPageTree(treeRes);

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

          // Hydrate full 1,200+ stream items before scrolling through the entire timeline.
          await hydrateRest();
          await yieldTick();

          // Measure virtualized scroll main-thread work across 100 full-timeline scroll steps.
          const scroller = document.querySelector<HTMLElement>(".canvas-scroll");
          const jsWorkTimes: number[] = [];
          let domCountDuringScroll = 0;
          if (scroller) {
            const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
            for (let step = 1; step <= 100; step += 1) {
              const workStart = performance.now();
              scroller.scrollTop = (maxScroll * step) / 100;
              // Force synchronous layout & style recalculation to measure true frame work.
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

          // Measure end-to-end IPC + FTS5 search latency from the live WebView.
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
    }
  }, []);

  // Initial cold-start load (purely async IPC, zero main-thread blocking).
  useEffect(() => {
    refreshWorkspace().catch((err) => {
      console.error("Failed to refresh workspace:", err);
      void api.reportBenchMetrics({ error: String(err) }).catch(() => {});
    });
  }, [refreshWorkspace]);

  // Listen to Rust file-watcher external updates.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;
    api
      .onWorkspaceChanged(() => {
        if (!active) return;
        void refreshWorkspace();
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
  }, [refreshWorkspace]);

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
        if (!cancelled) setActiveDoc(detail);
      })
      .finally(() => {
        if (!cancelled) setDocLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRoute]);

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

      if (mod && evt.key === "\\") {
        evt.preventDefault();
        setSidebarCollapsed((prev) => !prev);
        setSidebarPeeking(false);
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

      if (
        !mod &&
        !evt.altKey &&
        !isEditing &&
        !searchOpen &&
        !captureModalOpen &&
        activeRoute.view === "stream" &&
        evt.key.toLowerCase() === "n"
      ) {
        evt.preventDefault();
        setInlineCaptureTrigger((n) => n + 1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeRoute.view, captureModalOpen, navigateBack, navigateForward, searchOpen]);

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

  const handleSelectSearchResult = useCallback(
    (result: SearchResult) => {
      if (result.kind === "page") {
        navigate({ view: "page", id: result.id });
      } else {
        navigate({ view: "stream", focusId: result.id });
      }
    },
    [navigate]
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

  const handleCycleTheme = useCallback(() => {
    setTheme((prev) =>
      prev === "system" ? "light" : prev === "light" ? "dark" : "system"
    );
  }, []);

  const handleReindex = useCallback(async () => {
    await api.reindexWorkspace();
    await refreshWorkspace();
  }, [refreshWorkspace]);

  const handleSwitchWorkspace = useCallback(
    async (path: string) => {
      await api.switchWorkspace(path);
      setActiveDoc(null);
      setHistory([{ view: "stream" }]);
      setHistoryIndex(0);
      await refreshWorkspace();
    },
    [refreshWorkspace]
  );

  return (
    <div className="app-shell">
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
        activeRoute={activeRoute}
        theme={theme}
        workspacePath={workspacePath}
        onSelectStream={() => navigate({ view: "stream" })}
        onSelectPage={(id) => navigate({ view: "page", id })}
        onOpenSearch={() => setSearchOpen(true)}
        onToggleCollapse={() => {
          setSidebarCollapsed((c) => !c);
          setSidebarPeeking(false);
        }}
        onCycleTheme={handleCycleTheme}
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
              <PanelLeftOpen size={15} strokeWidth={1.7} />
            </button>
          )}
        </div>

        {activeRoute.view === "stream" ? (
          <StreamTimeline
            items={streamItems}
            total={streamTotal}
            hasMore={streamHasMore}
            months={streamMonths}
            focusId={activeRoute.focusId}
            captureTrigger={inlineCaptureTrigger}
            onLoadMore={() => void handleLoadMoreStream()}
            onAddEntry={handleAddStreamEntry}
          />
        ) : (
          <DocumentView
            detail={activeDoc}
            loading={docLoading}
            onSelectPage={(id) => navigate({ view: "page", id })}
          />
        )}
      </main>

      <SearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectResult={handleSelectSearchResult}
      />

      <QuickCaptureModal
        open={captureModalOpen}
        onClose={() => setCaptureModalOpen(false)}
        onSubmit={handleAddStreamEntry}
      />
    </div>
  );
}
