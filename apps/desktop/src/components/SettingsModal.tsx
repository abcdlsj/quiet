import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Monitor, Moon, RotateCcw, Sun, X } from "lucide-react";
import { api } from "../api";
import { APP_NAME, APP_VERSION, GITHUB_REPO_LABEL, GITHUB_REPO_URL } from "../appMeta";
import { openLink } from "../utils/links";
import type { DefaultMarkdownStatus, PageTreeNode, ThemeMode, UpdateStatus } from "../types";
import {
  CONTENT_FONT_PRESETS,
  CONTENT_LEADING_RANGE,
  CONTENT_SIZE_RANGE,
  DEFAULT_TYPOGRAPHY,
  UI_FONT_PRESETS,
  fontStack,
  type FontPreset,
  type TypographySettings,
} from "../settings/typography";
import {
  TYPOGRAPHY_PREVIEW_LINES,
  TYPOGRAPHY_PREVIEW_TITLE,
} from "../settings/typographyPreview";
import {
  DEFAULT_FEED_NAME,
  FEED_NAME_MAX_LENGTH,
  FEED_NAME_PRESETS,
  isFeedNamePreset,
  sanitizeFeedName,
} from "../settings/feedName";
import {
  DATE_FORMAT_MAX_LENGTH,
  DATE_FORMAT_PRESETS,
  DEFAULT_DATE_FORMAT,
  formatWithPattern,
  isDateFormatPreset,
  sanitizeDateFormat,
} from "../settings/dateFormat";
import {
  DEFAULT_METADATA_VISIBILITY,
  METADATA_FIELD_OPTIONS,
  isDefaultMetadataVisibility,
  type MetadataVisibility,
} from "../settings/metadataVisibility";
import {
  DEFAULT_STARTUP_PAGE,
  isDefaultStartupPage,
  pageExistsInTree,
  type StartupPageSetting,
} from "../settings/startupPage";
import { DEFAULT_TABS_ENABLED } from "../settings/tabs";
import { DEFAULT_HIDE_MARKDOWN_TITLE } from "../settings/markdownTitle";
import { DEFAULT_SHOW_SUBPAGES } from "../settings/showSubpages";
import { DEFAULT_SHOW_LINKED_REFERENCES } from "../settings/showLinkedReferences";
import { CustomSelect } from "./CustomSelect";
import { PageTreePicker } from "./PageTreePicker";
import { SyncSettingsSection } from "./SyncSettingsSection";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";

interface SettingsModalProps {
  open: boolean;
  theme: ThemeMode;
  typography: TypographySettings;
  /** Display name of the short-note feed (sanitized). */
  feedName: string;
  /** Date/time format pattern (defaults to `DEFAULT_DATE_FORMAT`). */
  dateFormat?: string;
  /** Visibility toggles for document & thread metadata fields. */
  metadataVisibility?: MetadataVisibility;
  /** Whether opening pages/files adds tabs in the top titlebar. */
  tabsEnabled?: boolean;
  /** Whether to hide a document's leading `# Title` heading from the body. */
  hideMarkdownTitle?: boolean;
  /** Whether pages show the bottom Subpages section by default (per-page overrides win). */
  showSubpages?: boolean;
  /** Whether pages show the bottom Linked References section by default (per-page overrides win). */
  showLinkedReferences?: boolean;
  /** Default home view opened on app launch (feed or any workspace page). */
  startupPage?: StartupPageSetting;
  /** Workspace page tree used to populate the Startup page selector. */
  pageTree?: PageTreeNode[];
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeFeedName: (name: string) => void;
  onChangeDateFormat?: (pattern: string) => void;
  onChangeMetadataVisibility?: (next: MetadataVisibility) => void;
  onChangeTabsEnabled?: (enabled: boolean) => void;
  onChangeHideMarkdownTitle?: (hide: boolean) => void;
  onChangeShowSubpages?: (show: boolean) => void;
  onChangeShowLinkedReferences?: (show: boolean) => void;
  onChangeStartupPage?: (next: StartupPageSetting) => void;
  onChangeTypography: (next: TypographySettings) => void;
  onClose: () => void;
  updateStatus?: UpdateStatus;
  onCheckForUpdates?: () => void;
  onActivateUpdate?: () => void;
}

const THEME_OPTIONS: { id: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { id: "system", label: "System", Icon: Monitor },
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
];

/** Settings screen: appearance (theme) and independent UI / content typography. */
export function SettingsModal({
  open,
  theme,
  typography,
  feedName,
  dateFormat = DEFAULT_DATE_FORMAT,
  metadataVisibility = DEFAULT_METADATA_VISIBILITY,
  tabsEnabled = DEFAULT_TABS_ENABLED,
  hideMarkdownTitle = DEFAULT_HIDE_MARKDOWN_TITLE,
  showSubpages = DEFAULT_SHOW_SUBPAGES,
  showLinkedReferences = DEFAULT_SHOW_LINKED_REFERENCES,
  startupPage = DEFAULT_STARTUP_PAGE,
  pageTree = [],
  onChangeTheme,
  onChangeTypography,
  onChangeFeedName,
  onChangeDateFormat,
  onChangeMetadataVisibility,
  onChangeTabsEnabled,
  onChangeHideMarkdownTitle,
  onChangeShowSubpages,
  onChangeShowLinkedReferences,
  onChangeStartupPage,
  onClose,
  updateStatus,
  onCheckForUpdates,
  onActivateUpdate,
}: SettingsModalProps) {
  const presence = usePresence(open, MODAL_EXIT_MS);
  const dialogRef = useRef<HTMLDivElement>(null);

  useFocusOnOpen(dialogRef, open, presence);

  if (presence === "unmounted") return null;

  const update = (patch: Partial<TypographySettings>) =>
    onChangeTypography({ ...typography, ...patch });

  const effectiveStartupValue =
    startupPage.kind === "page" && pageExistsInTree(pageTree, startupPage.id)
      ? startupPage.id
      : "__stream__";

  const isDefault =
    JSON.stringify(typography) === JSON.stringify(DEFAULT_TYPOGRAPHY) &&
    theme === "system" &&
    feedName === DEFAULT_FEED_NAME &&
    dateFormat === DEFAULT_DATE_FORMAT &&
    isDefaultMetadataVisibility(metadataVisibility) &&
    tabsEnabled === DEFAULT_TABS_ENABLED &&
    hideMarkdownTitle === DEFAULT_HIDE_MARKDOWN_TITLE &&
    showSubpages === DEFAULT_SHOW_SUBPAGES &&
    showLinkedReferences === DEFAULT_SHOW_LINKED_REFERENCES &&
    isDefaultStartupPage(startupPage);

  return (
    <div
      className="modal-backdrop"
      data-state={presence === "exiting" ? "closing" : "open"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="settings-header">
          <h2 className="settings-title">Settings</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
            title="Close (Esc)"
          >
            <X size={ICON} strokeWidth={ICON_STROKE} />
          </button>
        </header>

        <div className="settings-body">
          <section className="settings-section" aria-labelledby="settings-appearance">
            <h3 id="settings-appearance" className="settings-section-title">
              Appearance
            </h3>
            <div className="settings-row">
              <div className="settings-row-text">
                <span className="settings-row-label">Theme</span>
                <span className="settings-row-hint">System follows macOS appearance.</span>
              </div>
              <div className="segmented" role="radiogroup" aria-label="Theme">
                {THEME_OPTIONS.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={theme === id}
                    className={`segmented-btn ${theme === id ? "segmented-btn--active" : ""}`}
                    onClick={() => onChangeTheme(id)}
                  >
                    <Icon size={ICON_SM} strokeWidth={ICON_STROKE} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
            <FeedNameRow value={feedName} onChange={onChangeFeedName} />
            {onChangeDateFormat && (
              <DateFormatRow value={dateFormat} onChange={onChangeDateFormat} />
            )}
            {onChangeHideMarkdownTitle && (
              <div className="settings-row settings-row--last">
                <div className="settings-row-text">
                  <span className="settings-row-label" id="settings-hide-md-title-label">
                    Hide Markdown title
                  </span>
                  <span className="settings-row-hint">
                    Hide the leading # heading in the body since the page title is shown above.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="settings-hide-md-title-label"
                  aria-checked={hideMarkdownTitle}
                  className={`quiet-switch ${hideMarkdownTitle ? "quiet-switch--on" : ""}`}
                  onClick={() => onChangeHideMarkdownTitle(!hideMarkdownTitle)}
                >
                  <span className="quiet-switch-thumb" />
                </button>
              </div>
            )}
            {onChangeShowSubpages && (
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-row-label" id="settings-show-subpages-label">
                    Show subpages by default
                  </span>
                  <span className="settings-row-hint">
                    Display the Subpages section at the bottom of pages. Per-page options override this setting.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="settings-show-subpages-label"
                  aria-checked={showSubpages}
                  className={`quiet-switch ${showSubpages ? "quiet-switch--on" : ""}`}
                  onClick={() => onChangeShowSubpages(!showSubpages)}
                >
                  <span className="quiet-switch-thumb" />
                </button>
              </div>
            )}
            {onChangeShowLinkedReferences && (
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-row-label" id="settings-show-linked-refs-label">
                    Show linked references by default
                  </span>
                  <span className="settings-row-hint">
                    Display Linked References at the bottom of pages. Per-page options override this setting.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="settings-show-linked-refs-label"
                  aria-checked={showLinkedReferences}
                  className={`quiet-switch ${showLinkedReferences ? "quiet-switch--on" : ""}`}
                  onClick={() => onChangeShowLinkedReferences(!showLinkedReferences)}
                >
                  <span className="quiet-switch-thumb" />
                </button>
              </div>
            )}
          </section>

          {(onChangeStartupPage || onChangeTabsEnabled) && (
            <section className="settings-section" aria-labelledby="settings-workspace">
              <h3 id="settings-workspace" className="settings-section-title">
                Workspace
              </h3>
              {onChangeStartupPage && (
                <div className={`settings-row ${!onChangeTabsEnabled ? "settings-row--last" : ""}`}>
                  <div className="settings-row-text">
                    <span className="settings-row-label" id="settings-startup-page-label">
                      Startup page
                    </span>
                    <span className="settings-row-hint">
                      Choose which view opens by default when launching Quiet.
                    </span>
                  </div>
                  <PageTreePicker
                    id="settings-startup-page"
                    ariaLabelledBy="settings-startup-page-label"
                    rootOption={{
                      value: "__stream__",
                      label: feedName,
                      hint: "Timeline",
                      icon: "stream",
                    }}
                    pageTree={pageTree}
                    value={effectiveStartupValue}
                    onChange={(val) => {
                      if (val === "__stream__") {
                        onChangeStartupPage({ kind: "stream" });
                      } else {
                        onChangeStartupPage({ kind: "page", id: val });
                      }
                    }}
                  />
                </div>
              )}
              {onChangeTabsEnabled && (
                <div className="settings-row settings-row--last">
                  <div className="settings-row-text">
                    <span className="settings-row-label" id="settings-tabs-label">
                      Open files in tabs
                    </span>
                    <span className="settings-row-hint">
                      Keep multiple pages open in top tabs. Press Ctrl+W or ⌘W to close the active tab.
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-labelledby="settings-tabs-label"
                    aria-checked={tabsEnabled}
                    className={`quiet-switch ${tabsEnabled ? "quiet-switch--on" : ""}`}
                    onClick={() => onChangeTabsEnabled(!tabsEnabled)}
                  >
                    <span className="quiet-switch-thumb" />
                  </button>
                </div>
              )}
            </section>
          )}

          {onChangeMetadataVisibility && (
            <section className="settings-section" aria-labelledby="settings-metadata">
              <h3 id="settings-metadata" className="settings-section-title">
                Metadata
              </h3>
              <div className="settings-row settings-row--stacked settings-row--last">
                <div className="settings-row-text">
                  <span className="settings-row-label">Visible properties</span>
                  <span className="settings-row-hint">
                    Choose which metadata fields appear in pages and {feedName.toLowerCase()}.
                  </span>
                </div>
                <div className="settings-metadata-grid" role="group" aria-label="Visible metadata">
                  {METADATA_FIELD_OPTIONS.map(({ key, label }) => {
                    const checked = metadataVisibility[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        className={`settings-metadata-chip ${
                          checked ? "settings-metadata-chip--on" : ""
                        }`}
                        onClick={() =>
                          onChangeMetadataVisibility({
                            ...metadataVisibility,
                            [key]: !checked,
                          })
                        }
                      >
                        <span>{label}</span>
                        <span className="page-options-switch-thumb-dot" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          <section className="settings-section" aria-labelledby="settings-typography">
            <h3 id="settings-typography" className="settings-section-title">
              Typography
            </h3>

            <FontRow
              id="settings-ui-font"
              label="Interface font"
              presets={UI_FONT_PRESETS}
              value={typography.uiFont}
              onChange={(uiFont) => update({ uiFont })}
            />
            <FontRow
              id="settings-content-font"
              label="Content font"
              presets={CONTENT_FONT_PRESETS}
              value={typography.contentFont}
              onChange={(contentFont) => update({ contentFont })}
            />

            <RangeRow
              id="settings-content-size"
              label="Content size"
              value={typography.contentSize}
              display={`${typography.contentSize}px`}
              range={CONTENT_SIZE_RANGE}
              onChange={(contentSize) => update({ contentSize })}
            />
            <RangeRow
              id="settings-content-leading"
              label="Line height"
              value={typography.contentLeading}
              display={typography.contentLeading.toFixed(2)}
              range={CONTENT_LEADING_RANGE}
              onChange={(contentLeading) => update({ contentLeading })}
            />

            <div className="settings-preview" aria-label="Content preview">
              <div className="settings-preview-title">{TYPOGRAPHY_PREVIEW_TITLE}</div>
              {TYPOGRAPHY_PREVIEW_LINES.map(({ lang, text }) => (
                <p key={lang} className="settings-preview-body" lang={lang}>
                  {text}
                </p>
              ))}
            </div>
          </section>

          <SyncSettingsSection open={open} />

          <section className="settings-section" aria-labelledby="settings-system">
            <h3 id="settings-system" className="settings-section-title">
              System
            </h3>
            <DefaultMarkdownRow open={open} />
          </section>

          <section className="settings-section" aria-labelledby="settings-about">
            <h3 id="settings-about" className="settings-section-title">
              About
            </h3>
            <div className="settings-row settings-row--last">
              <div className="settings-row-text">
                <div className="settings-about-title">
                  <span className="settings-row-label">{APP_NAME}</span>
                  <span className="quiet-badge tabular-nums">v{APP_VERSION}</span>
                </div>
                <span className="settings-row-hint">
                  Local-first personal writing &amp; knowledge system.
                </span>
              </div>
              <div className="settings-about-actions">
                {updateStatus && onCheckForUpdates && (
                  <button
                    type="button"
                    className="pill-btn"
                    disabled={
                      updateStatus.state === "checking" ||
                      updateStatus.state === "downloading" ||
                      updateStatus.state === "verifying" ||
                      updateStatus.state === "flushing" ||
                      updateStatus.state === "installing"
                    }
                    onClick={() => {
                      if (
                        (updateStatus.available || updateStatus.state === "ready_to_restart") &&
                        onActivateUpdate
                      ) {
                        onActivateUpdate();
                      } else {
                        onCheckForUpdates();
                      }
                    }}
                  >
                    {updateStatus.state === "checking"
                      ? "Checking…"
                      : updateStatus.state === "downloading"
                        ? `Downloading ${updateStatus.progress}%`
                        : updateStatus.state === "verifying"
                          ? "Verifying…"
                          : updateStatus.state === "ready_to_restart"
                            ? `Restart to v${updateStatus.latest}`
                            : updateStatus.state === "flushing" || updateStatus.state === "installing"
                              ? "Restarting…"
                              : updateStatus.available && updateStatus.latest
                                ? `Update to v${updateStatus.latest}`
                                : "Check for updates"}
                  </button>
                )}
                <button
                  type="button"
                  className="pill-btn settings-about-link"
                  onClick={() => openLink(GITHUB_REPO_URL)}
                  title={GITHUB_REPO_URL}
                >
                  <span>GitHub · {GITHUB_REPO_LABEL}</span>
                  <ExternalLink size={ICON_SM} strokeWidth={ICON_STROKE} />
                </button>
              </div>
            </div>
          </section>
        </div>

        <footer className="settings-footer">
          <button
            type="button"
            className="btn-ghost settings-reset"
            disabled={isDefault}
            onClick={() => {
              onChangeTheme("system");
              onChangeTypography({ ...DEFAULT_TYPOGRAPHY });
              onChangeFeedName(DEFAULT_FEED_NAME);
              onChangeDateFormat?.(DEFAULT_DATE_FORMAT);
              onChangeMetadataVisibility?.({ ...DEFAULT_METADATA_VISIBILITY });
              onChangeTabsEnabled?.(DEFAULT_TABS_ENABLED);
              onChangeHideMarkdownTitle?.(DEFAULT_HIDE_MARKDOWN_TITLE);
              onChangeShowSubpages?.(DEFAULT_SHOW_SUBPAGES);
              onChangeShowLinkedReferences?.(DEFAULT_SHOW_LINKED_REFERENCES);
              onChangeStartupPage?.({ ...DEFAULT_STARTUP_PAGE });
            }}
          >
            <RotateCcw size={ICON_SM} strokeWidth={ICON_STROKE} />
            <span>Reset to defaults</span>
          </button>
          <span className="settings-footer-hint">Changes apply instantly · ⌘,</span>
        </footer>
      </div>
    </div>
  );
}

/**
 * Feed name: default preset ("Thread") plus an editable custom name. The text
 * field keeps the raw draft (so typing a space is not eaten) while the
 * sanitized name applies live.
 */
function FeedNameRow({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const [custom, setCustom] = useState(() => !isFeedNamePreset(value));
  const [draft, setDraft] = useState(() => (isFeedNamePreset(value) ? "" : value));
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow external changes (e.g. "Reset to defaults") unless the draft already maps to them.
  useEffect(() => {
    if (sanitizeFeedName(draft) === value) return;
    if (isFeedNamePreset(value)) {
      setCustom(false);
      setDraft("");
    } else {
      setCustom(true);
      setDraft(value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className="settings-row settings-row--stacked">
      <div className="settings-row-main">
        <div className="settings-row-text">
          <span className="settings-row-label" id="settings-feed-name-label">
            Feed name
          </span>
          <span className="settings-row-hint">Shown in the sidebar and as the timeline title.</span>
        </div>
        <div className="segmented" role="radiogroup" aria-labelledby="settings-feed-name-label">
          {FEED_NAME_PRESETS.map((preset) => {
            const active = !custom && value === preset;
            return (
              <button
                key={preset}
                type="button"
                role="radio"
                aria-checked={active}
                className={`segmented-btn ${active ? "segmented-btn--active" : ""}`}
                onClick={() => {
                  setCustom(false);
                  setDraft("");
                  onChange(preset);
                }}
              >
                <span>{preset}</span>
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={custom}
            className={`segmented-btn ${custom ? "segmented-btn--active" : ""}`}
            onClick={() => {
              setCustom(true);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            <span>Custom</span>
          </button>
        </div>
      </div>
      {custom ? (
        <input
          ref={inputRef}
          type="text"
          className="settings-text-input"
          aria-label="Custom feed name"
          placeholder={DEFAULT_FEED_NAME}
          maxLength={FEED_NAME_MAX_LENGTH * 2}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            onChange(sanitizeFeedName(e.target.value));
          }}
          onBlur={() => setDraft(draft.trim() ? sanitizeFeedName(draft) : "")}
        />
      ) : null}
    </div>
  );
}

const SAMPLE_DATE_MS = new Date(2026, 10, 27, 20, 45).getTime();

function DateFormatRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (pattern: string) => void;
}) {
  const [custom, setCustom] = useState(() => !isDateFormatPreset(value));
  const [draft, setDraft] = useState(() => (isDateFormatPreset(value) ? "" : value));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sanitizeDateFormat(draft) === value) return;
    if (isDateFormatPreset(value)) {
      setCustom(false);
      setDraft("");
    } else {
      setCustom(true);
      setDraft(value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className="settings-row settings-row--stacked">
      <div className="settings-row-main">
        <div className="settings-row-text">
          <span className="settings-row-label" id="settings-date-format-label">
            Date format
          </span>
          <span className="settings-row-hint tabular-nums">
            Preview: {formatWithPattern(SAMPLE_DATE_MS, value)}
          </span>
        </div>
        <div className="segmented" role="radiogroup" aria-labelledby="settings-date-format-label">
          {DATE_FORMAT_PRESETS.map((preset) => {
            const active = !custom && value === preset.pattern;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`segmented-btn ${active ? "segmented-btn--active" : ""}`}
                onClick={() => {
                  setCustom(false);
                  setDraft("");
                  onChange(preset.pattern);
                }}
              >
                <span>{preset.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={custom}
            className={`segmented-btn ${custom ? "segmented-btn--active" : ""}`}
            onClick={() => {
              setCustom(true);
              if (!draft) setDraft(value);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            <span>Custom</span>
          </button>
        </div>
      </div>
      {custom ? (
        <div className="settings-custom-date">
          <input
            ref={inputRef}
            type="text"
            className="settings-text-input"
            aria-label="Custom date format"
            placeholder="YYMMDD HH:mm"
            maxLength={DATE_FORMAT_MAX_LENGTH}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              onChange(sanitizeDateFormat(e.target.value));
            }}
            onBlur={() => setDraft(draft.trim() ? sanitizeDateFormat(draft) : "")}
          />
          <span className="settings-row-hint">
            Tokens: YYYY, YY, MMM, MM, M, DD, D, HH, H, mm, ss
          </span>
        </div>
      ) : null}
    </div>
  );
}

function FontRow({
  id,
  label,
  presets,
  value,
  onChange,
}: {
  id: string;
  label: string;
  presets: readonly FontPreset[];
  value: string;
  onChange: (id: string) => void;
}) {
  const active = presets.find((p) => p.id === value) ?? presets[0];
  const labelId = `${id}-label`;
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-label" id={labelId}>
          {label}
        </span>
        <span className="settings-row-hint">{active.hint}</span>
      </div>
      <CustomSelect
        id={id}
        ariaLabelledBy={labelId}
        className="quiet-picker-trigger--font"
        value={active.id}
        options={presets.map((p) => ({
          value: p.id,
          label: p.label,
          hint: p.hint,
          fontFamily: fontStack(presets, p.id),
        }))}
        onChange={onChange}
      />
    </div>
  );
}

function shortHandlerLabel(bundleId: string): string {
  const seg = bundleId.split(".").filter(Boolean).pop();
  return seg || bundleId;
}

/**
 * One-click registration of Quiet as the macOS default Markdown viewer/editor,
 * with live status detection and a System Settings fallback if registration fails.
 */
function DefaultMarkdownRow({ open }: { open: boolean }) {
  const [status, setStatus] = useState<DefaultMarkdownStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getDefaultMarkdownStatus()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch(() => {
        if (active) setStatus(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const handleSetDefault = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.setDefaultMarkdownHandler();
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenSettings = async () => {
    try {
      await api.openDefaultAppSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const supported = status ? status.supported : true;
  const isDefault = Boolean(status?.is_default);

  let hint: string;
  if (loading && !status) {
    hint = "Checking current system default…";
  } else if (!supported) {
    hint = "One-click default registration is available on macOS.";
  } else if (isDefault) {
    hint = "Quiet opens .md and .markdown files by default.";
  } else if (status?.current_handler) {
    hint = `Open .md files in Quiet on double-click (currently ${shortHandlerLabel(
      status.current_handler
    )}).`;
  } else {
    hint = "Open .md and .markdown files in Quiet when double-clicked in Finder.";
  }

  return (
    <div className="settings-row settings-row--stacked settings-row--last">
      <div className="settings-row-main">
        <div className="settings-row-text">
          <span className="settings-row-label">Default Markdown app</span>
          <span
            className="settings-row-hint"
            title={status?.current_handler ?? undefined}
          >
            {hint}
          </span>
        </div>

        {supported &&
          (isDefault ? (
            <span
              className="quiet-badge settings-default-badge"
              data-color="green"
              role="status"
            >
              <Check size={ICON_SM} strokeWidth={ICON_STROKE} />
              <span>Default</span>
            </span>
          ) : (
            <button
              type="button"
              className="pill-btn"
              disabled={busy || (loading && !status)}
              onClick={() => void handleSetDefault()}
            >
              {busy ? "Setting…" : "Set as default"}
            </button>
          ))}
      </div>

      {error && (
        <div className="settings-default-error" role="alert">
          <p className="settings-default-error-text">{error}</p>
          <button
            type="button"
            className="pill-btn settings-default-fallback"
            onClick={() => void handleOpenSettings()}
          >
            <ExternalLink size={ICON_SM} strokeWidth={ICON_STROKE} />
            <span>Open System Settings</span>
          </button>
        </div>
      )}
    </div>
  );
}

function RangeRow({
  id,
  label,
  value,
  display,
  range,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  display: string;
  range: { min: number; max: number; step: number };
  onChange: (value: number) => void;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <label className="settings-row-label" htmlFor={id}>
          {label}
        </label>
      </div>
      <div className="settings-range">
        <input
          id={id}
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="settings-range-value tabular-nums">{display}</span>
      </div>
    </div>
  );
}
