import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { Maximize2 } from "../icons";
import { normalizeImageLayout, type ImageAlign } from "../markdown";
import { getEditorMessages, type EditorLocale } from "../i18n";

interface ImageLayoutMenuProps {
  editor: Editor | null;
  locale?: EditorLocale;
  onOpenLightbox: (src: string, alt: string) => void;
}

interface MenuState {
  pos: number;
  /** Selected image's viewport rect. */
  rectTop: number;
  rectBottom: number;
  left: number;
  align: ImageAlign;
  width: number | null;
}

/** Transaction meta set when a click/tap selects an image. */
export const IMAGE_SELECT_META = "quietImageSelect";

const WIDTHS = [
  { value: 33, key: "small" },
  { value: 50, key: "medium" },
  { value: 100, key: "full" },
] as const;

/** Text-wrap glyphs: a filled image block with lines of text beside or below it. */
function LayoutGlyph({ align }: { align: ImageAlign }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    "aria-hidden": true,
  };
  if (align === "center") {
    return (
      <svg {...common}>
        <rect x="3.75" y="2.75" width="8.5" height="6.5" rx="1.25" fill="currentColor" stroke="none" />
        <path d="M2.5 12h11M2.5 14.25h7" />
      </svg>
    );
  }
  const imageX = align === "left" ? 1.75 : 8.25;
  const lineX1 = align === "left" ? 9.5 : 2.5;
  const lineX2 = align === "left" ? 14 : 6.75;
  return (
    <svg {...common}>
      <rect x={imageX} y="2.75" width="6" height="6" rx="1.25" fill="currentColor" stroke="none" />
      <path d={`M${lineX1} 3.75H${lineX2}M${lineX1} 7.5H${lineX2}M2.5 11.75h11M2.5 14.25h7`} />
    </svg>
  );
}

/**
 * Floating layout toolbar for a selected image: wrap left / own line / wrap
 * right, a width preset, and open-in-viewer. Shown whenever an image node is
 * selected in an editable editor (desktop click or iOS tap).
 */
export function ImageLayoutMenu({ editor, locale = "en", onOpenLightbox }: ImageLayoutMenuProps) {
  const m = getEditorMessages(locale).imageLayout;
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Keep the toolbar inside the viewport when the image hugs an edge.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !menu) return;
    const half = el.offsetWidth / 2;
    const height = el.offsetHeight;
    const margin = 8;
    // Above the image, or below it when there is no room at the top.
    const top =
      menu.rectTop - height - margin >= margin
        ? menu.rectTop - height - margin
        : Math.min(menu.rectBottom + margin, window.innerHeight - height - margin);
    el.style.top = `${top}px`;
    const left = Math.min(
      Math.max(menu.left, half + margin),
      window.innerWidth - half - margin
    );
    el.style.left = `${left}px`;
  }, [menu]);

  useEffect(() => {
    if (!editor) return;
    // A document that starts with an image opens with that image node
    // selected; only show the toolbar once the user picked the image (click,
    // tap, or keyboard while focused).
    let armedPos: number | null = null;
    let activeDom: HTMLElement | null = null;
    const setActiveDom = (dom: HTMLElement | null) => {
      if (activeDom === dom) return;
      activeDom?.removeAttribute("data-layout-active");
      dom?.setAttribute("data-layout-active", "");
      activeDom = dom;
    };

    const update = () => {
      const { selection } = editor.state;
      const dom =
        selection instanceof NodeSelection && selection.node.type.name === "image"
          ? editor.view.nodeDOM(selection.from)
          : null;
      if (
        !editor.isEditable ||
        !(selection instanceof NodeSelection) ||
        !(dom instanceof HTMLElement) ||
        (armedPos !== selection.from && !editor.view.hasFocus())
      ) {
        if (!(selection instanceof NodeSelection) || armedPos !== selection.from) armedPos = null;
        setActiveDom(null);
        setMenu(null);
        return;
      }
      armedPos = selection.from;
      setActiveDom(dom);
      const rect = dom.getBoundingClientRect();
      const attrs = selection.node.attrs;
      const align: ImageAlign =
        attrs.align === "left" || attrs.align === "right" ? attrs.align : "center";
      const width = Number(attrs.width) > 0 ? Number(attrs.width) : null;
      setMenu({
        pos: selection.from,
        rectTop: rect.top,
        rectBottom: rect.bottom,
        left: rect.left + rect.width / 2,
        align,
        width,
      });
    };

    const onTransaction = ({ transaction }: { transaction: { getMeta: (k: string) => unknown } }) => {
      if (transaction.getMeta(IMAGE_SELECT_META)) {
        const sel = editor.state.selection;
        armedPos = sel instanceof NodeSelection ? sel.from : null;
      }
      update();
    };

    update();
    editor.on("transaction", onTransaction);
    editor.on("focus", update);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      editor.off("transaction", onTransaction);
      editor.off("focus", update);
      setActiveDom(null);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [editor]);

  if (!editor || !menu) return null;

  const apply = (next: { align?: ImageAlign; width?: number | null }) => {
    let align = next.align ?? menu.align;
    let width = next.width !== undefined ? next.width : menu.width;
    // Floating from "own line" picks a sensible half width; floating a
    // full-width image would leave no room for text.
    if (next.align && next.align !== "center" && (width === null || width >= 100)) width = 50;
    if (next.width === 100) align = "center";
    const layout = normalizeImageLayout({ align, width });
    const { tr } = editor.state;
    const node = tr.doc.nodeAt(menu.pos);
    if (!node || node.type.name !== "image") return;
    tr.setNodeMarkup(menu.pos, undefined, {
      ...node.attrs,
      align: layout.align,
      width: layout.width,
    });
    tr.setSelection(NodeSelection.create(tr.doc, menu.pos));
    tr.setMeta(IMAGE_SELECT_META, true);
    editor.view.dispatch(tr);
  };

  const openViewer = () => {
    const dom = editor.view.nodeDOM(menu.pos);
    if (dom instanceof HTMLImageElement) onOpenLightbox(dom.currentSrc || dom.src, dom.alt || "");
  };

  const alignButtons: Array<{ align: ImageAlign; label: string }> = [
    { align: "left", label: m.wrapLeft },
    { align: "center", label: m.ownLine },
    { align: "right", label: m.wrapRight },
  ];

  return (
    <div
      ref={menuRef}
      className="quiet-bubble-menu quiet-image-menu"
      style={{ left: `${menu.left}px` }}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label={m.toolbarAria}
    >
      {alignButtons.map((b) => (
        <button
          key={b.align}
          type="button"
          className={`quiet-bubble-btn ${menu.align === b.align ? "is-active" : ""}`}
          aria-pressed={menu.align === b.align}
          onClick={() => apply({ align: b.align })}
          title={b.label}
          aria-label={b.label}
        >
          <LayoutGlyph align={b.align} />
        </button>
      ))}
      <span className="quiet-bubble-divider" aria-hidden="true" />
      {WIDTHS.map((w) => {
        const active = menu.width === w.value;
        return (
          <button
            key={w.value}
            type="button"
            className={`quiet-bubble-btn quiet-image-menu-size ${active ? "is-active" : ""}`}
            aria-pressed={active}
            onClick={() => apply({ width: active && menu.align === "center" ? null : w.value })}
            title={m.widths[w.key]}
            aria-label={m.widths[w.key]}
          >
            {m.widthShort[w.key]}
          </button>
        );
      })}
      <span className="quiet-bubble-divider" aria-hidden="true" />
      <button
        type="button"
        className="quiet-bubble-btn"
        onClick={openViewer}
        title={m.view}
        aria-label={m.view}
      >
        <Maximize2 size={15} strokeWidth={1.75} />
      </button>
    </div>
  );
}
