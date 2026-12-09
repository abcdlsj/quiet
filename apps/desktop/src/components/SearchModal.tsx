import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, FileInput, FileText, Folder, Search } from "@quiet/editor-canvas/icons";
import { api } from "../api";
import type { PageTreeNode, PathCompletionResponse, SearchResult } from "../types";
import { formatDate, parseHighlightedSnippet } from "../utils/format";
import {
  baseName,
  endsWithMarkdownExt,
  looksLikeFilePath,
  matchPagePaths,
} from "../utils/pathQuery";
import { ICON, ICON_STROKE } from "../ui/icons";
import { useT } from "../i18n";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";

/** Debounce interval for search & path completion queries while typing. */
const SEARCH_DEBOUNCE_MS = 100;
/** Minimum interval between auto-repeated ArrowUp / ArrowDown steps when holding the key. */
const ARROW_REPEAT_THROTTLE_MS = 85;

interface SearchModalProps {
  open: boolean;
  onClose: () => void;
  onSelectResult: (result: SearchResult, openInPeek?: boolean) => void;
  /** Page tree for workspace-relative path matches (`pages/foo`). */
  pageTree?: PageTreeNode[];
  /** Opens a page by id (workspace-relative path matches). */
  onSelectPage?: (id: string, openInPeek?: boolean) => void;
  /** Opens a Markdown file by path; the host validates it and reports errors. */
  onOpenPath?: (path: string) => void;
}

/** One selectable row; path rows come first, search hits after. */
type PaletteItem =
  | { type: "open-file"; key: string; query: string; resolved: string; exists: boolean }
  | { type: "completion"; key: string; display: string; path: string; isDir: boolean }
  | { type: "page-path"; key: string; node: PageTreeNode }
  | { type: "search"; key: string; result: SearchResult };

export function SearchModal({
  open,
  onClose,
  onSelectResult,
  pageTree = [],
  onSelectPage,
  onOpenPath,
}: SearchModalProps) {
  const t = useT();
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [completion, setCompletion] = useState<PathCompletionResponse | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);
  const completionSeq = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const isComposingRef = useRef(false);

  // Guard against cursor-under-scroll "teleporting": ignore hover events until the
  // pointer actually moves after a keyboard navigation step.
  const navModeRef = useRef<"keyboard" | "pointer">("keyboard");
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const lastArrowRepeatAtRef = useRef(0);

  const trimmed = query.trim();
  const debouncedTrimmed = debouncedQuery.trim();
  const pathMode = Boolean(onOpenPath) && looksLikeFilePath(debouncedTrimmed);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery("");
    setDebouncedQuery("");
    setResults([]);
    setCompletion(null);
    setElapsedMs(null);
    setSelectedIndex(0);
    navModeRef.current = "keyboard";
    lastPointerRef.current = null;
    lastArrowRepeatAtRef.current = 0;
    isComposingRef.current = false;
  }, [open]);
  useFocusOnOpen(inputRef, open, presence);

  // Debounce typed queries (clearing to empty stays instant; IME composition waits for commit).
  useEffect(() => {
    if (!open) return;
    if (isComposingRef.current) return;
    if (!query.trim()) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    if (!debouncedTrimmed) {
      requestSeq.current += 1;
      setResults([]);
      setElapsedMs(null);
      setSelectedIndex(0);
      return;
    }

    const seq = ++requestSeq.current;
    api
      .searchDocuments(debouncedTrimmed, 30)
      .then((res) => {
        if (seq !== requestSeq.current) return;
        setResults(res.results);
        setElapsedMs(res.elapsed_ms);
        setSelectedIndex(0);
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        setResults([]);
      });
  }, [open, debouncedTrimmed]);

  // Path completion runs alongside search for path-looking queries.
  useEffect(() => {
    if (!open || !pathMode) {
      completionSeq.current += 1;
      setCompletion(null);
      return;
    }
    const seq = ++completionSeq.current;
    api
      .completePath(debouncedTrimmed, 40)
      .then((res) => {
        if (seq !== completionSeq.current) return;
        setCompletion(res);
        setSelectedIndex(0);
      })
      .catch(() => {
        if (seq !== completionSeq.current) return;
        setCompletion(null);
      });
  }, [open, pathMode, debouncedTrimmed]);

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];
    if (pathMode && completion && !/[\\/]$/.test(debouncedTrimmed)) {
      // Shown once the path is a real Markdown file, or when the user typed an
      // explicit `.md` name (Enter then reports why it can't be opened).
      if (completion.is_markdown_file || endsWithMarkdownExt(debouncedTrimmed)) {
        out.push({
          type: "open-file",
          key: "open-file",
          query: debouncedTrimmed,
          resolved: completion.resolved,
          exists: completion.is_markdown_file,
        });
      }
    }
    if (pathMode && completion) {
      for (const entry of completion.entries) {
        // The exact file is already the "Open file" row.
        if (!entry.is_dir && entry.path === completion.resolved) continue;
        out.push({
          type: "completion",
          key: `c:${entry.path}`,
          display: entry.display,
          path: entry.path,
          isDir: entry.is_dir,
        });
      }
    }
    const pathMatched = new Set<string>();
    if (onSelectPage && debouncedTrimmed) {
      for (const { node } of matchPagePaths(pageTree, debouncedTrimmed)) {
        pathMatched.add(node.id);
        out.push({ type: "page-path", key: `p:${node.id}`, node });
      }
    }
    for (const result of results) {
      if (pathMatched.has(result.id)) continue;
      out.push({ type: "search", key: result.id, result });
    }
    return out;
  }, [completion, debouncedTrimmed, onSelectPage, pageTree, pathMode, results]);

  const activeIndex = items.length === 0 ? 0 : Math.min(selectedIndex, items.length - 1);

  // Keep the keyboard selection in view without fighting pointer hover.
  useEffect(() => {
    if (navModeRef.current !== "keyboard") return;
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${activeIndex}"]`
    );
    el?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  const completeTo = (display: string) => {
    setQuery(display);
    setDebouncedQuery(display);
    setSelectedIndex(0);
  };

  const activate = (item: PaletteItem, altKey: boolean) => {
    switch (item.type) {
      case "open-file":
        onOpenPath?.(item.query);
        onClose();
        return;
      case "completion":
        if (item.isDir) {
          completeTo(item.display);
          return;
        }
        onOpenPath?.(item.path);
        onClose();
        return;
      case "page-path":
        onSelectPage?.(item.node.id, altKey);
        onClose();
        return;
      case "search":
        onSelectResult(item.result, altKey);
        onClose();
        return;
    }
  };

  const keyHandlerRef = useRef<(evt: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (evt: KeyboardEvent) => {
    // Do not hijack keys while an IME (Chinese/Japanese/Korean) composition is active.
    if (evt.isComposing || evt.keyCode === 229 || isComposingRef.current) return;
    const count = items.length;
    if (evt.key === "Escape") {
      evt.preventDefault();
      evt.stopPropagation();
      onClose();
    } else if (evt.key === "ArrowDown" || evt.key === "ArrowUp") {
      evt.preventDefault();
      if (count === 0) return;

      const now = performance.now();
      if (evt.repeat) {
        if (now - lastArrowRepeatAtRef.current < ARROW_REPEAT_THROTTLE_MS) {
          return;
        }
      }
      lastArrowRepeatAtRef.current = now;
      navModeRef.current = "keyboard";

      const delta = evt.key === "ArrowDown" ? 1 : -1;
      setSelectedIndex((idx) => {
        const cur = Math.min(idx, count - 1);
        const next = cur + delta;
        // Stop cleanly at list boundaries while holding the key; wrap only on fresh presses.
        if (evt.repeat) {
          return Math.max(0, Math.min(count - 1, next));
        }
        return (next + count) % count;
      });
    } else if (evt.key === "Tab" && pathMode) {
      // Tab completes the selected path row (or the first suggestion).
      evt.preventDefault();
      const selected = items[activeIndex];
      const target =
        selected?.type === "completion"
          ? selected
          : items.find((it) => it.type === "completion");
      if (target?.type === "completion") completeTo(target.display);
    } else if (evt.key === "Enter" && items[activeIndex]) {
      evt.preventDefault();
      evt.stopPropagation();
      activate(items[activeIndex], evt.altKey);
    }
  };

  // Listen on window while open so Enter/Arrows/Esc work even if focus drifts outside the input.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (evt: KeyboardEvent) => keyHandlerRef.current(evt);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (presence === "unmounted") return null;

  const hitCount = results.length;

  const handleListPointerMove = (evt: React.PointerEvent<HTMLDivElement>) => {
    const prev = lastPointerRef.current;
    lastPointerRef.current = { x: evt.clientX, y: evt.clientY };
    if (!prev) return;
    // Require actual cursor travel (>= 2px) so list scrolling under a stationary
    // cursor never hijacks keyboard selection.
    if (Math.hypot(evt.clientX - prev.x, evt.clientY - prev.y) < 2) return;
    navModeRef.current = "pointer";
    const row = (evt.target as HTMLElement | null)?.closest<HTMLElement>("[data-index]");
    if (!row) return;
    const idx = Number(row.dataset.index);
    if (Number.isInteger(idx) && idx >= 0 && idx < items.length) {
      setSelectedIndex(idx);
    }
  };

  return (
    <div
      className="modal-backdrop"
      data-state={presence === "exiting" ? "closing" : "open"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t.search.dialogAria}
    >
      <div className="search-modal">
        <div className="search-input-row">
          <Search size={ICON} strokeWidth={ICON_STROKE} className="search-input-icon" />
          <input
            ref={inputRef}
            type="text"
            className="search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              isComposingRef.current = false;
              const nextVal = e.currentTarget.value;
              setQuery(nextVal);
              setDebouncedQuery(nextVal);
            }}
            placeholder={t.search.placeholder}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
          {elapsedMs !== null && (
            <span className="search-timing tabular-nums">
              {t.search.hitsTiming(hitCount, elapsedMs.toFixed(2))}
            </span>
          )}
        </div>

        <div
          className="search-results"
          ref={listRef}
          onPointerMove={handleListPointerMove}
        >
          {trimmed.length === 0 ? (
            <div className="search-empty">
              {t.search.emptyPrefix}
              <code>rszy</code>
              {t.search.emptyMiddle}
              <code>~/notes/</code>
              {t.search.emptySuffix}
            </div>
          ) : items.length === 0 ? (
            <div className="search-empty">
              {pathMode ? t.search.noMatchingPaths : t.search.noMatchingDocs}
            </div>
          ) : (
            items.map((item, index) => (
              <PaletteRow
                key={item.key}
                item={item}
                index={index}
                selected={index === activeIndex}
                onActivate={(altKey) => activate(item, altKey)}
              />
            ))
          )}
        </div>

        <div className="search-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> {t.search.footerNavigate}
          </span>
          <span>
            <kbd>↵</kbd> {t.search.footerOpen}
          </span>
          {pathMode ? (
            <span>
              <kbd>Tab</kbd> {t.search.footerComplete}
            </span>
          ) : (
            <span>
              <kbd>⌥↵</kbd> {t.search.footerSidePeek}
            </span>
          )}
          <span>
            <kbd>Esc</kbd> {t.search.footerClose}
          </span>
        </div>
      </div>
    </div>
  );
}

interface PaletteRowProps {
  item: PaletteItem;
  index: number;
  selected: boolean;
  onActivate: (altKey: boolean) => void;
}

function PaletteRow({ item, index, selected, onActivate }: PaletteRowProps) {
  const t = useT();
  let icon: React.ReactNode;
  let title: React.ReactNode;
  let meta: React.ReactNode = null;
  let snippet: React.ReactNode = null;
  let extraClass = "";

  switch (item.type) {
    case "open-file":
      icon = <FileInput size={ICON} strokeWidth={ICON_STROKE} />;
      title = <>{t.search.openPrefix(baseName(item.resolved))}</>;
      meta = item.exists ? t.search.openFile : t.search.notFound;
      snippet = <span className="search-result-path">{item.resolved}</span>;
      extraClass = item.exists ? "" : "search-result-row--muted";
      break;
    case "completion":
      icon = item.isDir ? (
        <Folder size={ICON} strokeWidth={ICON_STROKE} />
      ) : (
        <FileText size={ICON} strokeWidth={ICON_STROKE} />
      );
      title = <span className="search-result-path">{item.display}</span>;
      meta = item.isDir ? t.search.folder : t.search.markdownFile;
      break;
    case "page-path":
      icon = <FileText size={ICON} strokeWidth={ICON_STROKE} />;
      title = item.node.title || t.common.untitled;
      meta = item.node.rel_path;
      break;
    case "search": {
      const result = item.result;
      const parts = parseHighlightedSnippet(result.snippet);
      icon =
        result.kind === "page" ? (
          <FileText size={ICON} strokeWidth={ICON_STROKE} />
        ) : (
          <Clock size={ICON} strokeWidth={ICON_STROKE} />
        );
      title = result.title || formatDate(result.created_ms);
      meta = result.kind === "page" ? result.rel_path : formatDate(result.created_ms);
      if (parts.length > 0) {
        snippet = parts.map((part, i) =>
          part.highlighted ? (
            <mark key={i} className="search-mark">
              {part.text}
            </mark>
          ) : (
            <span key={i}>{part.text}</span>
          )
        );
      }
      break;
    }
  }

  return (
    <button
      type="button"
      data-index={index}
      data-kind={item.type}
      className={`search-result-row ${selected ? "search-result-row--active" : ""} ${extraClass}`}
      onClick={(evt) => onActivate(evt.altKey)}
    >
      <div className="search-result-head">
        <span className="search-result-icon">{icon}</span>
        <span className="search-result-title">{title}</span>
        {meta && <span className="search-result-meta tabular-nums">{meta}</span>}
      </div>
      {snippet && <div className="search-result-snippet">{snippet}</div>}
    </button>
  );
}
