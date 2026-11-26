import { useEffect, useRef, useState } from "react";
import { Clock, FileText, Search } from "lucide-react";
import { api } from "../api";
import type { SearchResult } from "../types";
import { formatDate, parseHighlightedSnippet } from "../utils/format";
import { ICON, ICON_STROKE } from "../ui/icons";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";

interface SearchModalProps {
  open: boolean;
  onClose: () => void;
  onSelectResult: (result: SearchResult, openInPeek?: boolean) => void;
}

export function SearchModal({
  open,
  onClose,
  onSelectResult,
}: SearchModalProps) {
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery("");
    setResults([]);
    setElapsedMs(null);
    setSelectedIndex(0);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setElapsedMs(null);
      setSelectedIndex(0);
      return;
    }

    const seq = ++requestSeq.current;
    api
      .searchDocuments(trimmed, 30)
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

  if (presence === "unmounted") return null;

  const handleKeyDown = (evt: React.KeyboardEvent) => {
    if (evt.key === "Escape") {
      evt.preventDefault();
      onClose();
    } else if (evt.key === "ArrowDown") {
      evt.preventDefault();
      setSelectedIndex((idx) =>
        results.length === 0 ? 0 : (idx + 1) % results.length
      );
    } else if (evt.key === "ArrowUp") {
      evt.preventDefault();
      setSelectedIndex((idx) =>
        results.length === 0 ? 0 : (idx - 1 + results.length) % results.length
      );
    } else if (evt.key === "Enter" && results[selectedIndex]) {
      evt.preventDefault();
      onSelectResult(results[selectedIndex], evt.altKey);
      onClose();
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
      aria-label="Quick Search"
    >
      <div className="search-modal" onKeyDown={handleKeyDown}>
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
          />
          {elapsedMs !== null && (
            <span className="search-timing tabular-nums">
              {results.length} {results.length === 1 ? "hit" : "hits"} ·{" "}
              {elapsedMs.toFixed(2)} ms
            </span>
          )}
        </div>

        <div className="search-results">
          {query.trim().length === 0 ? (
            <div className="search-empty">
              Type keywords, Chinese characters, or Pinyin initials (e.g.{" "}
              <code>rszy</code>) to search instantly.
            </div>
          ) : results.length === 0 ? (
            <div className="search-empty">No matching documents found.</div>
          ) : (
            results.map((item, index) => {
              const isSelected = index === selectedIndex;
              const parts = parseHighlightedSnippet(item.snippet);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`search-result-row ${
                    isSelected ? "search-result-row--active" : ""
                  }`}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={(evt) => {
                    onSelectResult(item, evt.altKey);
                    onClose();
                  }}
                >
                  <div className="search-result-head">
                    <span className="search-result-icon">
                      {item.kind === "page" ? (
                        <FileText size={ICON} strokeWidth={ICON_STROKE} />
                      ) : (
                        <Clock size={ICON} strokeWidth={ICON_STROKE} />
                      )}
                    </span>
                    <span className="search-result-title">
                      {item.title || formatDate(item.created_ms)}
                    </span>
                    <span className="search-result-meta tabular-nums">
                      {item.kind === "page"
                        ? item.rel_path
                        : formatDate(item.created_ms)}
                    </span>
                  </div>
                  {parts.length > 0 && (
                    <div className="search-result-snippet">
                      {parts.map((part, i) =>
                        part.highlighted ? (
                          <mark key={i} className="search-mark">
                            {part.text}
                          </mark>
                        ) : (
                          <span key={i}>{part.text}</span>
                        )
                      )}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="search-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> Navigate
          </span>
          <span>
            <kbd>↵</kbd> Open
          </span>
          <span>
            <kbd>⌥↵</kbd> Side Peek
          </span>
          <span>
            <kbd>Esc</kbd> Close
          </span>
        </div>
      </div>
    </div>
  );
}
