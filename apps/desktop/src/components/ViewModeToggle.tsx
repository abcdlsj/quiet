import { LayoutGrid, List } from "@quiet/editor-canvas/icons";
import type { ListViewMode } from "../utils/viewMode";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { useT } from "../i18n";

/** Two-icon segmented switch between list and card grid. */
export function ViewModeToggle({
  mode,
  onChange,
}: {
  mode: ListViewMode;
  onChange: (mode: ListViewMode) => void;
}) {
  const t = useT();
  return (
    <div className="segmented segmented--icons" role="radiogroup" aria-label={t.viewMode.layoutAria}>
      <button
        type="button"
        role="radio"
        aria-checked={mode === "list"}
        aria-label={t.viewMode.listView}
        title={t.viewMode.listView}
        className={`segmented-btn ${mode === "list" ? "segmented-btn--active" : ""}`}
        onClick={() => onChange("list")}
      >
        <List size={ICON_SM} strokeWidth={ICON_STROKE} />
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={mode === "grid"}
        aria-label={t.viewMode.gridView}
        title={t.viewMode.gridView}
        className={`segmented-btn ${mode === "grid" ? "segmented-btn--active" : ""}`}
        onClick={() => onChange("grid")}
      >
        <LayoutGrid size={ICON_SM} strokeWidth={ICON_STROKE} />
      </button>
    </div>
  );
}
