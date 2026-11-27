import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, FileInput, FileText, Folder, Search } from "lucide-react";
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
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";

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
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [completion, setCompletion] = useState<PathCompletionResponse | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);
  const completionSeq = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);

  const trimmed = query.trim();
  const pathMode = Boolean(onOpenPath) && looksLikeFilePath(trimmed);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery("");
    setResults([]);
    setCompletion(null);
    setElapsedMs(null);
    setSelectedIndex(0);
  }, [open]);
  useFocusOnOpen(inputRef, open, presence);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setResults([]);
      setElapsedMs(null);
      setSelectedIndex(0);
      return;
    }

    const seq = ++requestSeq.current;
    api
      .searchDocuments(q, 30)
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
  }, [open, query]);

  // Path completion runs alongside search for path-looking queries.
  useEffect(() => {
    if (!open || !pathMode) {
      setCompletion(null);
      return;
    }
    const seq = ++completionSeq.current;
    api
      .completePath(query.trim(), 40)
      .then((res) => {
        if (seq !== completionSeq.current) return;
        setCompletion(res);
        setSelectedIndex(0);
      })
      .catch(() => {
        if (seq !== completionSeq.current) return;
        setCompletion(null);
      });
  }, [open, pathMode, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];
    if (pathMode && completion && !trimmed.endsWith("/")) {
      // Shown once the path is a real Markdown file, or when the user typed an
      // explicit `.md` name (Enter then reports why it can't be opened).
      if (completion.is_markdown_file || endsWithMarkdownExt(trimmed)) {
        out.push({
          type: "open-file",
          key: "open-file",
          query: trimmed,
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
    if (onSelectPage) {
      for (const { node } of matchPagePaths(pageTree, trimmed)) {
        pathMatched.add(node.id);
        out.push({ type: "page-path", key: `p:${node.id}`, node });
      }
    }
    for (const result of results) {
      if (pathMatched.has(result.id)) continue;
      out.push({ type: "search", key: result.id, result });
    }
    return out;
  }, [completion, onSelectPage, pageTree, pathMode, results, trimmed]);

  const activeIndex = items.length === 0 ? 0 : Math.min(selectedIndex, items.length - 1);

  // Keep the keyboard selection in view.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${activeIndex}"]`
    );
    el?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  const completeTo = (display: string) => {
    setQuery(display);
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
    if (evt.isComposing || evt.keyCode === 229) return;
    const count = items.length;
    if (evt.key === "Escape") {
      evt.preventDefault();
      evt.stopPropagation();
      onClose();
    } else if (evt.key === "ArrowDown") {
      evt.preventDefault();
      setSelectedIndex((idx) => (count === 0 ? 0 : (Math.min(idx, count - 1) + 1) % count));
    } else if (evt.key === "ArrowUp") {
      evt.preventDefault();
      setSelectedIndex((idx) => (count === 0 ? 0 : (Math.min(idx, count - 1) - 1 + count) % count));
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

  return (
    <div
      className="modal-backdrop"
      data-state={presence === "exiting" ? "closing" : "open"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Search"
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
            placeholder="Search notes, pages, Chinese, or Pinyin..."
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
          {elapsedMs !== null && (
            <span className="search-timing tabular-nums">
              {hitCount} {hitCount === 1 ? "hit" : "hits"} · {elapsedMs.toFixed(2)} ms
            </span>
          )}
        </div>

        <div className="search-results" ref={listRef}>
          {trimmed.length === 0 ? (
            <div className="search-empty">
              Type keywords, Chinese characters, or Pinyin initials (e.g.{" "}
              <code>rszy</code>) to search instantly. Type a path like{" "}
              <code>~/notes/</code> to open a Markdown file.
            </div>
          ) : items.length === 0 ? (
            <div className="search-empty">
              {pathMode ? "No matching folders or Markdown files." : "No matching documents found."}
            </div>
          ) : (
            items.map((item, index) => (
              <PaletteRow
                key={item.key}
                item={item}
                index={index}
                selected={index === activeIndex}
                onHover={() => setSelectedIndex(index)}
                onActivate={(altKey) => activate(item, altKey)}
              />
            ))
          )}
        </div>

        <div className="search-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> Navigate
          </span>
          <span>
            <kbd>↵</kbd> Open
          </span>
          {pathMode ? (
            <span>
              <kbd>Tab</kbd> Complete
            </span>
          ) : (
            <span>
              <kbd>⌥↵</kbd> Side Peek
            </span>
          )}
          <span>
            <kbd>Esc</kbd> Close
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
  onHover: () => void;
  onActivate: (altKey: boolean) => void;
}

function PaletteRow({ item, index, selected, onHover, onActivate }: PaletteRowProps) {
  let icon: React.ReactNode;
  let title: React.ReactNode;
  let meta: React.ReactNode = null;
  let snippet: React.ReactNode = null;
  let extraClass = "";

  switch (item.type) {
    case "open-file":
      icon = <FileInput size={ICON} strokeWidth={ICON_STROKE} />;
      title = <>Open {baseName(item.resolved)}</>;
      meta = item.exists ? "Open file" : "Not found";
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
      meta = item.isDir ? "Folder" : "Markdown file";
      break;
    case "page-path":
      icon = <FileText size={ICON} strokeWidth={ICON_STROKE} />;
      title = item.node.title || "Untitled";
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
      onMouseEnter={onHover}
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
