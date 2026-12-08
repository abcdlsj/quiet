import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight, Clock, FileText, Folder, Search } from "@quiet/editor-canvas/icons";
import type { PageTreeNode } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { useT } from "../i18n";

export interface PageTreeRootOption {
  value: string;
  label: string;
  hint?: string;
  icon: "stream" | "root";
}

interface PageTreePickerProps {
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  /** Top-level special option (e.g. Timeline or Root `pages/`). */
  rootOption: PageTreeRootOption;
  pageTree: PageTreeNode[];
  /** Selected value: either `rootOption.value` or a page node `id`. */
  value: string;
  onChange: (value: string) => void;
  /** Optional full-width trigger (e.g. inside PromoteModal). */
  fullWidth?: boolean;
}

interface PopoverPos {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
}

function findTrailIds(nodes: PageTreeNode[], targetId: string, trail: string[] = []): string[] | null {
  for (const node of nodes) {
    if (node.id === targetId) return [...trail, node.id];
    const found = findTrailIds(node.children, targetId, [...trail, node.id]);
    if (found) return found;
  }
  return null;
}

function findTitleTrail(nodes: PageTreeNode[], targetId: string, trail: string[] = []): string[] | null {
  for (const node of nodes) {
    const label = node.title || "Untitled";
    if (node.id === targetId) return [...trail, label];
    const found = findTitleTrail(node.children, targetId, [...trail, label]);
    if (found) return found;
  }
  return null;
}

function countPages(nodes: PageTreeNode[]): number {
  let n = 0;
  for (const node of nodes) {
    n += 1 + countPages(node.children);
  }
  return n;
}

function filterTree(nodes: PageTreeNode[], q: string): PageTreeNode[] {
  const out: PageTreeNode[] = [];
  for (const node of nodes) {
    const title = (node.title || "Untitled").toLowerCase();
    const matchedChildren = filterTree(node.children, q);
    if (title.includes(q) || matchedChildren.length > 0) {
      out.push({ ...node, children: matchedChildren });
    }
  }
  return out;
}

function computePosition(trigger: HTMLElement, fullWidth: boolean): PopoverPos {
  const rect = trigger.getBoundingClientRect();
  const width = fullWidth ? Math.max(rect.width, 280) : Math.max(rect.width, 280);
  const estimatedHeight = 320;
  const spaceBelow = window.innerHeight - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const left = fullWidth
    ? Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
    : Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));

  if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
    return {
      bottom: window.innerHeight - rect.top + 6,
      left,
      width,
    };
  }
  return {
    top: rect.bottom + 6,
    left,
    width,
  };
}

/**
 * Self-drawn hierarchical page tree picker with collapsible nested levels,
 * tree guide lines, optional live filter, and portal positioning.
 */
export function PageTreePicker({
  id,
  ariaLabel,
  ariaLabelledBy,
  rootOption,
  pageTree,
  value,
  onChange,
  fullWidth = false,
}: PageTreePickerProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [pos, setPos] = useState<PopoverPos | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const totalPages = useMemo(() => countPages(pageTree), [pageTree]);
  const selectedTrail = useMemo(
    () => (value === rootOption.value ? null : findTitleTrail(pageTree, value)),
    [pageTree, rootOption.value, value]
  );
  const isRootSelected = !selectedTrail;
  const triggerLabel = selectedTrail
    ? selectedTrail[selectedTrail.length - 1]
    : rootOption.label;
  const triggerTitle = selectedTrail ? selectedTrail.join(" / ") : rootOption.label;

  const trimmedQuery = query.trim().toLowerCase();
  const visibleTree = useMemo(
    () => (trimmedQuery ? filterTree(pageTree, trimmedQuery) : pageTree),
    [pageTree, trimmedQuery]
  );
  const showRootOption =
    !trimmedQuery ||
    rootOption.label.toLowerCase().includes(trimmedQuery) ||
    (rootOption.hint?.toLowerCase().includes(trimmedQuery) ?? false);

  // When opening, expand ancestors of the currently selected page (and top-level folders if small tree).
  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const next = new Set<string>();
    if (value !== rootOption.value) {
      const trailIds = findTrailIds(pageTree, value);
      if (trailIds) {
        for (const ancestorId of trailIds.slice(0, -1)) {
          next.add(ancestorId);
        }
      }
    }
    if (pageTree.length <= 6) {
      for (const node of pageTree) {
        if (node.children.length > 0) next.add(node.id);
      }
    }
    setExpanded(next);
    if (totalPages > 6) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, pageTree, rootOption.value, totalPages, value]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    setPos(computePosition(triggerRef.current, fullWidth));
  }, [fullWidth, open]);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      if (triggerRef.current) setPos(computePosition(triggerRef.current, fullWidth));
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [fullWidth, open]);

  const toggleExpand = (nodeId: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const selectValue = (nextVal: string) => {
    onChange(nextVal);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const RootIcon = rootOption.icon === "stream" ? Clock : Folder;

  const renderNodes = (nodes: PageTreeNode[], depth: number) =>
    nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = Boolean(trimmedQuery) || expanded.has(node.id);
      const isSelected = value === node.id;
      const label = node.title || "Untitled";

      return (
        <div key={node.id} className="quiet-tree-picker-branch">
          <div
            role="option"
            aria-selected={isSelected}
            tabIndex={0}
            className={`quiet-tree-picker-row ${
              isSelected ? "quiet-tree-picker-row--selected" : ""
            }`}
            style={{ paddingLeft: `${8 + depth * 16}px` }}
            onClick={() => selectValue(node.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                selectValue(node.id);
              } else if (e.key === "ArrowRight" && hasChildren && !isExpanded) {
                e.preventDefault();
                toggleExpand(node.id);
              } else if (e.key === "ArrowLeft" && hasChildren && isExpanded) {
                e.preventDefault();
                toggleExpand(node.id);
              }
            }}
          >
            {depth > 0 && (
              <span
                className="quiet-tree-picker-guide"
                style={{ left: `${depth * 16 - 2}px` }}
                aria-hidden="true"
              />
            )}

            {hasChildren ? (
              <button
                type="button"
                className="quiet-tree-picker-chevron"
                aria-label={isExpanded ? t.picker.collapseAria(label) : t.picker.expandAria(label)}
                aria-expanded={isExpanded}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpand(node.id);
                }}
              >
                {isExpanded ? (
                  <ChevronDown size={13} strokeWidth={ICON_STROKE} />
                ) : (
                  <ChevronRight size={13} strokeWidth={ICON_STROKE} />
                )}
              </button>
            ) : (
              <span className="quiet-tree-picker-spacer" aria-hidden="true" />
            )}

            <FileText
              size={ICON_SM}
              strokeWidth={ICON_STROKE}
              className="quiet-tree-picker-icon"
            />
            <span className="quiet-tree-picker-label" title={label}>
              {label}
            </span>
            {isSelected && (
              <Check size={ICON_SM} strokeWidth={ICON_STROKE} className="quiet-picker-check" />
            )}
          </div>

          {hasChildren && isExpanded && (
            <div className="quiet-tree-picker-children">{renderNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  const popoverStyle: CSSProperties = pos
    ? {
        position: "fixed",
        top: pos.top,
        bottom: pos.bottom,
        left: pos.left,
        width: pos.width,
      }
    : {};

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        title={triggerTitle}
        className={`quiet-picker-trigger ${fullWidth ? "quiet-picker-trigger--full" : "quiet-picker-trigger--wide"} ${
          open ? "quiet-picker-trigger--open" : ""
        }`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="quiet-picker-trigger-content">
          {isRootSelected ? (
            <RootIcon size={ICON_SM} strokeWidth={ICON_STROKE} className="quiet-tree-picker-icon" />
          ) : (
            <FileText size={ICON_SM} strokeWidth={ICON_STROKE} className="quiet-tree-picker-icon" />
          )}
          <span className="quiet-picker-trigger-label">{triggerLabel}</span>
        </span>
        <ChevronDown
          size={ICON_SM}
          strokeWidth={ICON_STROKE}
          className={`quiet-picker-chevron ${open ? "quiet-picker-chevron--open" : ""}`}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            className="quiet-picker-popover quiet-tree-picker-popover"
            style={popoverStyle}
            role="listbox"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
          >
            {totalPages > 6 && (
              <div className="quiet-tree-picker-search">
                <Search size={13} strokeWidth={ICON_STROKE} className="quiet-tree-picker-search-icon" />
                <input
                  ref={searchRef}
                  type="text"
                  className="quiet-tree-picker-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.picker.filterPlaceholder}
                  aria-label={t.picker.filterAria}
                />
              </div>
            )}

            <div className="quiet-picker-list quiet-tree-picker-scroll">
              {showRootOption && (
                <div
                  role="option"
                  aria-selected={isRootSelected}
                  tabIndex={0}
                  className={`quiet-tree-picker-row quiet-tree-picker-row--root ${
                    isRootSelected ? "quiet-tree-picker-row--selected" : ""
                  }`}
                  onClick={() => selectValue(rootOption.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      selectValue(rootOption.value);
                    }
                  }}
                >
                  <RootIcon
                    size={ICON_SM}
                    strokeWidth={ICON_STROKE}
                    className="quiet-tree-picker-icon"
                  />
                  <span className="quiet-tree-picker-label">{rootOption.label}</span>
                  {rootOption.hint && (
                    <span className="quiet-tree-picker-hint">{rootOption.hint}</span>
                  )}
                  {isRootSelected && (
                    <Check
                      size={ICON_SM}
                      strokeWidth={ICON_STROKE}
                      className="quiet-picker-check"
                    />
                  )}
                </div>
              )}

              {visibleTree.length > 0 && (
                <>
                  {showRootOption && <div className="quiet-tree-picker-divider" />}
                  <div className="quiet-tree-picker-section-label">{t.picker.pagesSection}</div>
                  {renderNodes(visibleTree, 0)}
                </>
              )}

              {!showRootOption && visibleTree.length === 0 && (
                <div className="quiet-tree-picker-empty">{t.picker.noMatchingPages}</div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
