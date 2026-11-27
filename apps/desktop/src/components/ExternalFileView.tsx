import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import { FileSymlink } from "lucide-react";
import { api } from "../api";
import { openLink } from "../utils/links";
import type { ExternalDocument } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount } from "../utils/format";
import {
  loadExternalPageDisplay,
  pageFontStack,
  saveExternalPageDisplay,
  type PageDisplay,
} from "../settings/pageDisplay";
import { PageOptionsMenu } from "./PageOptionsMenu";

interface ExternalFileViewProps {
  /** Absolute path of a Markdown file outside the workspace. */
  path: string;
  onError: (message: string) => void;
  /** Called once the external document finishes loading (used for recent history). */
  onLoaded?: (doc: ExternalDocument) => void;
}

/**
 * Edits a Markdown file outside the workspace in place: saves go back to the
 * same file (frontmatter kept verbatim), nothing is copied or indexed. Outside
 * edits are picked up through the Rust single-file watcher.
 */
export function ExternalFileView({ path, onError, onLoaded }: ExternalFileViewProps) {
  const [doc, setDoc] = useState<ExternalDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // App-local (never written into the user's file); see settings/pageDisplay.ts.
  const [display, setDisplay] = useState<PageDisplay>(() => loadExternalPageDisplay(path));
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    setDisplay(loadExternalPageDisplay(path));
  }, [path]);

  const changeDisplay = useCallback(
    (next: PageDisplay) => {
      setDisplay(next);
      saveExternalPageDisplay(path, next);
    },
    [path]
  );

  const fontStack = pageFontStack(display.font);
  const measureStyle = fontStack ? ({ "--font-content": fontStack } as CSSProperties) : undefined;

  useEffect(() => {
    let active = true;
    setDoc(null);
    setLoadError(null);

    const load = (recordView = false) =>
      api
        .readExternalFile(path)
        .then((fresh) => {
          if (!active) return;
          setDoc(fresh);
          if (recordView) onLoadedRef.current?.(fresh);
        })
        .catch((err) => {
          if (!active) return;
          setLoadError(String(err));
          onErrorRef.current(`Can't open file: ${String(err)}`);
        });

    void load(true);
    let unlisten: (() => void) | undefined;
    void api
      .onExternalFileChanged((changed) => {
        if (active && changed === path) void load();
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });

    return () => {
      active = false;
      unlisten?.();
      void api.closeExternalFile().catch(() => {});
    };
  }, [path]);

  const handleSave = useCallback(
    async (markdown: string) => {
      try {
        const saved = await api.saveExternalFile(path, markdown);
        setDoc((prev) =>
          prev && prev.path === saved.path ? { ...saved, body_markdown: markdown } : prev
        );
      } catch (err) {
        onErrorRef.current(`Couldn't save ${path}: ${String(err)}`);
      }
    },
    [path]
  );

  return (
    <div className="canvas-scroll">
      <div
        className="doc-measure"
        data-width={display.width}
        data-font={display.font}
        style={measureStyle}
      >
        <div className="doc-topbar">
          <div className="doc-external-badge" title={path}>
            <FileSymlink size={ICON_SM} strokeWidth={ICON_STROKE} />
            <span className="doc-external-label">External file</span>
            {/* LRM marks keep the path's own LTR order inside the RTL truncation box. */}
            <span className="doc-external-path">{`\u200E${path}\u200E`}</span>
          </div>
          <div className="doc-topbar-actions">
            <PageOptionsMenu display={display} onChange={changeDisplay} />
          </div>
        </div>

        {loadError ? (
          <div className="doc-loading">{loadError}</div>
        ) : !doc ? (
          <div className="doc-loading" aria-busy="true" />
        ) : (
          <>
            <header className="doc-header">
              <h1 className="doc-title">{doc.title}</h1>
            </header>
            <EditorCanvas
              documentId={`external:${doc.path}`}
              markdown={doc.body_markdown}
              placeholder="Write here..."
              onSave={handleSave}
              onOpenLink={openLink}
            />
          </>
        )}
      </div>

      {doc && (
        <div className="doc-floating-count tabular-nums">
          {formatCount(doc.char_count)} chars
        </div>
      )}
    </div>
  );
}
