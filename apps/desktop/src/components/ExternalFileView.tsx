import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import { Eye } from "@quiet/editor-canvas/icons";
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
import { useDateFormat } from "../settings/dateFormat";
import { useHideMarkdownTitle } from "../settings/markdownTitle";
import { useI18n } from "../i18n";

interface ExternalFileViewProps {
  /** Absolute path of a Markdown file outside the workspace. */
  path: string;
  onError: (message: string) => void;
  /** Called once the external document finishes loading (used for recent history). */
  onLoaded?: (doc: ExternalDocument) => void;
  /** Controlled display state when PageOptionsMenu is rendered in the fixed titlebar. */
  display?: PageDisplay;
  onChangeDisplay?: (next: PageDisplay) => void;
}

/**
 * Read-only temporary view for a Markdown file outside the workspace.
 *
 * The source file is never modified or auto-indexed. Outside edits on disk
 * still live-reload through the Rust single-file watcher. To keep the file in
 * the sidebar Inbox (either by copying into the workspace or pinning a link),
 * the user uses the top-right Follow action.
 */
export function ExternalFileView({
  path,
  onError,
  onLoaded,
  display: controlledDisplay,
  onChangeDisplay,
}: ExternalFileViewProps) {
  const hideMarkdownTitle = useHideMarkdownTitle();
  const dateFormat = useDateFormat();
  const { t, locale } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const [doc, setDoc] = useState<ExternalDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // App-local (never written into the user's file); see settings/pageDisplay.ts.
  const [localDisplay, setLocalDisplay] = useState<PageDisplay>(() =>
    loadExternalPageDisplay(path)
  );
  const display = controlledDisplay ?? localDisplay;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    setLocalDisplay(loadExternalPageDisplay(path));
  }, [path]);

  const changeDisplay = useCallback(
    (next: PageDisplay) => {
      if (onChangeDisplay) {
        onChangeDisplay(next);
      } else {
        setLocalDisplay(next);
        saveExternalPageDisplay(path, next);
      }
    },
    [onChangeDisplay, path]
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
          onErrorRef.current(tRef.current.external.cantOpenFile(String(err)));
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
            <span className="quiet-badge doc-temp-pill" data-color="amber">
              <Eye size={ICON_SM} strokeWidth={ICON_STROKE} />
              <span>{t.external.tempReadOnly}</span>
            </span>
            {/* LRM marks keep the path's own LTR order inside the RTL truncation box. */}
            <span className="doc-external-path">{`\u200E${path}\u200E`}</span>
          </div>
          {!controlledDisplay && (
            <div className="doc-topbar-actions">
              <PageOptionsMenu display={display} onChange={changeDisplay} />
            </div>
          )}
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
              hideLeadingHeading={hideMarkdownTitle}
              readOnly
              placeholder=""
              dateFormat={dateFormat}
              locale={locale}
              onOpenLink={openLink}
            />
          </>
        )}
      </div>

      {doc && (
        <div className="doc-floating-count tabular-nums">
          {t.common.chars(formatCount(doc.char_count))}
        </div>
      )}
    </div>
  );
}
