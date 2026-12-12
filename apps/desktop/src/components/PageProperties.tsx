import { useMemo, useState } from "react";
import {
  AlignLeft,
  CalendarPlus,
  ChevronDown,
  CircleCheck,
  FolderOpen,
  Hash,
  History,
  List,
  Tags,
  ToggleLeft,
  Type,
  type QuietIcon,
} from "@quiet/editor-canvas/icons";
import type { DocumentRecord } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatWithPattern, parseWithPattern, useDateFormat } from "../settings/dateFormat";
import { useMetadataVisibility } from "../settings/metadataVisibility";
import { badgeColorForTag, formatCount, formatTimestamp } from "../utils/format";
import { runAfterPointerUp } from "../utils/deferBlur";
import {
  buildPageProperties,
  filterVisibleProperties,
  type PageProperty,
} from "../utils/properties";
import { useT } from "../i18n";

/** Rows shown before the "more properties" toggle keeps the header compact (DESIGN.md §6.1). */
export const PROPERTIES_PREVIEW_COUNT = 5;

const CORE_ICONS: Record<string, QuietIcon> = {
  created: CalendarPlus,
  updated: History,
  tags: Tags,
  chars: Type,
  agent_processed: CircleCheck,
  path: FolderOpen,
};

function iconFor(prop: PageProperty): QuietIcon {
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

function EditableDateValue({
  label,
  ms,
  dateFormat,
  onCommit,
}: {
  label: string;
  ms: number;
  dateFormat: string;
  onCommit?: (nextMs: number) => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);

  if (!onCommit) {
    return <span className="tabular-nums">{formatTimestamp(ms, dateFormat)}</span>;
  }

  if (editing) {
    const tryCommit = (keepOnInvalid: boolean) => {
      const parsed = parseWithPattern(draft, dateFormat, ms);
      if (parsed === null) {
        if (keepOnInvalid) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        setEditing(false);
        return;
      }
      setInvalid(false);
      setEditing(false);
      if (parsed !== ms) {
        onCommit(parsed);
      }
    };
    return (
      <input
        type="text"
        className="page-prop-date-input tabular-nums"
        aria-label={t.pageProperties.editDateAria(label, dateFormat)}
        aria-invalid={invalid || undefined}
        placeholder={dateFormat}
        title={t.stream.formatTitle(dateFormat)}
        size={Math.max(dateFormat.length + 1, 10)}
        value={draft}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setDraft(e.target.value);
          if (invalid) setInvalid(false);
        }}
        onBlur={() => runAfterPointerUp(() => tryCommit(false))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            tryCommit(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            setInvalid(false);
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className="page-prop-date-btn tabular-nums"
      title={t.pageProperties.clickToEditDate(label, dateFormat)}
      onClick={() => {
        setDraft(formatWithPattern(ms, dateFormat));
        setInvalid(false);
        setEditing(true);
      }}
    >
      {formatTimestamp(ms, dateFormat)}
    </button>
  );
}

function PropertyValueView({
  prop,
  label,
  dateFormat,
  onUpdateTimestamp,
}: {
  prop: PageProperty;
  label: string;
  dateFormat: string;
  onUpdateTimestamp?: (field: "created" | "updated", nextMs: number) => void;
}) {
  const t = useT();
  const v = prop.value;
  switch (v.type) {
    case "date": {
      const field = prop.key === "created" || prop.key === "updated" ? prop.key : null;
      return (
        <EditableDateValue
          label={label}
          ms={v.ms}
          dateFormat={dateFormat}
          onCommit={
            field && onUpdateTimestamp
              ? (nextMs) => onUpdateTimestamp(field, nextMs)
              : undefined
          }
        />
      );
    }
    case "number":
      return <span className="tabular-nums">{formatCount(v.value)}</span>;
    case "boolean":
      return <span>{v.value ? t.common.yes : t.common.no}</span>;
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
 * Compact properties area under the page title: created / updated (editable),
 * tags, size, and every extra frontmatter field the core indexed.
 */
export function PageProperties({
  record,
  onUpdateTimestamp,
}: {
  record: DocumentRecord;
  onUpdateTimestamp?: (field: "created" | "updated", nextMs: number) => void;
}) {
  const t = useT();
  const dateFormat = useDateFormat();
  const visibility = useMetadataVisibility();
  const props = useMemo(
    () => filterVisibleProperties(buildPageProperties(record), visibility),
    [record, visibility]
  );
  const [expanded, setExpanded] = useState(false);
  if (props.length === 0) return null;
  const hiddenCount = Math.max(0, props.length - PROPERTIES_PREVIEW_COUNT);
  const visible = expanded ? props : props.slice(0, PROPERTIES_PREVIEW_COUNT);

  return (
    <div className="page-props" aria-label={t.pageProperties.ariaLabel}>
      <dl className="page-props-list">
        {visible.map((prop) => {
          const Icon = iconFor(prop);
          const displayLabel = prop.custom
            ? prop.label
            : t.metadata[prop.key as keyof typeof t.metadata] ?? prop.label;
          return (
            <div key={prop.key} className="page-prop-row">
              <dt className="page-prop-label">
                <Icon size={ICON_SM} strokeWidth={ICON_STROKE} />
                <span>{displayLabel}</span>
              </dt>
              <dd className="page-prop-value">
                <PropertyValueView
                  prop={prop}
                  label={displayLabel}
                  dateFormat={dateFormat}
                  onUpdateTimestamp={onUpdateTimestamp}
                />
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
              ? t.pageProperties.hideProperties
              : t.pageProperties.moreProperties(hiddenCount)}
          </span>
        </button>
      )}
    </div>
  );
}
