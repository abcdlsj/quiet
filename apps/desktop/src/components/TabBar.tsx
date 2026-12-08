import { Clock, FileSymlink, FileText, X } from "@quiet/editor-canvas/icons";
import type { WorkspaceTab } from "../state/tabs";
import { ICON_STROKE } from "../ui/icons";
import { useT } from "../i18n";

interface TabBarProps {
  tabs: WorkspaceTab[];
  activeKey: string;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
}

/**
 * Compact Obsidian-style top tab strip rendered inside `.canvas-titlebar` when
 * multi-tab mode (`Settings → Workspace → Open files in tabs`) is enabled.
 */
export function TabBar({ tabs, activeKey, onSelect, onClose }: TabBarProps) {
  const t = useT();
  return (
    <div className="canvas-tabs" role="tablist" aria-label={t.tabs.openFilesAria}>
      {tabs.map((tab) => {
        const active = tab.key === activeKey;
        const Icon =
          tab.route.view === "stream"
            ? Clock
            : tab.route.view === "external"
            ? FileSymlink
            : FileText;
        return (
          <div
            key={tab.key}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            className={`canvas-tab ${active ? "canvas-tab--active" : ""}`}
            title={tab.title}
            onClick={() => onSelect(tab.key)}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(tab.key);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(tab.key);
              }
            }}
          >
            <Icon size={13} strokeWidth={ICON_STROKE} className="canvas-tab-icon" />
            <span className="canvas-tab-title">{tab.title}</span>
            <button
              type="button"
              className="canvas-tab-close"
              aria-label={t.tabs.closeTabAria(tab.title)}
              title={t.tabs.closeTabTitle}
              onClick={(e) => {
                e.stopPropagation();
                onClose(tab.key);
              }}
            >
              <X size={12} strokeWidth={ICON_STROKE} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
