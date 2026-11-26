import { useMemo, useState } from "react";
import {
  AlignLeft,
  CalendarPlus,
  ChevronDown,
  CircleCheck,
  FolderOpen,
  Hash,
  History,
  Layers,
  List,
  Tags,
  ToggleLeft,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { DocumentRecord } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { badgeColorForTag, formatCount, formatTimestamp } from "../utils/format";
import { buildPageProperties, type PageProperty } from "../utils/properties";

/** Rows shown before the "more properties" toggle keeps the header compact (DESIGN.md §6.1). */
export const PROPERTIES_PREVIEW_COUNT = 5;

const CORE_ICONS: Record<string, LucideIcon> = {
  created: CalendarPlus,
  updated: History,
  tags: Tags,
  kind: Layers,
  chars: Type,
  agent_processed: CircleCheck,
  path: FolderOpen,
};

function iconFor(prop: PageProperty): LucideIcon {
  if (!prop.custom) return CORE_ICONS[prop.key] ?? AlignLeft;
  switch (prop.value.type) {
    case "number":
      return Hash;
    case "boolean":
      return ToggleLeft;
    case "tags":
      return List;
    default:
      return AlignLeft;
  }
}

function PropertyValueView({ prop }: { prop: PageProperty }) {
  const v = prop.value;
  switch (v.type) {
    case "date":
      return <span className="tabular-nums">{formatTimestamp(v.ms)}</span>;
    case "number":
      return <span className="tabular-nums">{formatCount(v.value)}</span>;
    case "boolean":
      return <span>{v.value ? "Yes" : "No"}</span>;
    case "tags":
      return (
        <span className="page-prop-tags">
          {v.tags.map((tag) => (
            <span key={tag} className="quiet-badge" data-color={badgeColorForTag(tag)}>
              {tag}
            </span>
          ))}
        </span>
      );
    case "path":
      return <span className="page-prop-path">{v.value}</span>;
    default:
      return <span>{v.value}</span>;
  }
}

/**
 * Compact read-only properties area under the page title: created / updated,
 * tags, type, size, and every extra frontmatter field the core indexed.
 */
export function PageProperties({ record }: { record: DocumentRecord }) {
  const props = useMemo(() => buildPageProperties(record), [record]);
  const [expanded, setExpanded] = useState(false);
  const hiddenCount = Math.max(0, props.length - PROPERTIES_PREVIEW_COUNT);
  const visible = expanded ? props : props.slice(0, PROPERTIES_PREVIEW_COUNT);

  return (
    <div className="page-props" aria-label="Page properties">
      <dl className="page-props-list">
        {visible.map((prop) => {
          const Icon = iconFor(prop);
          return (
            <div key={prop.key} className="page-prop-row">
              <dt className="page-prop-label">
                <Icon size={ICON_SM} strokeWidth={ICON_STROKE} />
                <span>{prop.label}</span>
              </dt>
              <dd className="page-prop-value">
                <PropertyValueView prop={prop} />
              </dd>
            </div>
          );
        })}
      </dl>
      {hiddenCount > 0 && (
        <button
          type="button"
          className="page-props-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
        >
          <ChevronDown
            size={ICON_SM}
            strokeWidth={ICON_STROKE}
            className={expanded ? "page-props-chevron--open" : undefined}
          />
          <span>
            {expanded
              ? "Hide properties"
              : `${hiddenCount} more ${hiddenCount === 1 ? "property" : "properties"}`}
          </span>
        </button>
      )}
    </div>
  );
}
