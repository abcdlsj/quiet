import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Monitor, Moon, RotateCcw, Sun, X } from "@quiet/editor-canvas/icons";
import { api } from "../api";
import { APP_NAME, APP_VERSION, GITHUB_REPO_LABEL, GITHUB_REPO_URL } from "../appMeta";
import { openLink } from "../utils/links";
import type {
  AccountStatus,
  DefaultMarkdownStatus,
  PageTreeNode,
  ThemeMode,
  UpdateStatus,
} from "../types";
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
  DATE_FORMAT_PRESETS,
  DEFAULT_DATE_FORMAT,
  formatWithPattern,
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
import { DEFAULT_UPLOAD_ORIGINAL_IMAGES } from "../settings/uploadOriginal";
import { DEFAULT_SHOW_SUBPAGES } from "../settings/showSubpages";
import { DEFAULT_SHOW_LINKED_REFERENCES } from "../settings/showLinkedReferences";
import { DEFAULT_LANGUAGE, type LanguagePreference } from "../settings/language";
import { useT } from "../i18n";
import { CustomSelect } from "./CustomSelect";
import { PageTreePicker } from "./PageTreePicker";
import { AccountSettingsSection } from "./AccountSettingsSection";
import { SyncSettingsSection } from "./SyncSettingsSection";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";

interface SettingsModalProps {
  open: boolean;
  theme: ThemeMode;
  language?: LanguagePreference;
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
  /** Whether to preserve original image resolution/quality on upload. */
  uploadOriginalImages?: boolean;
  /** Whether pages show the bottom Subpages section by default (per-page overrides win). */
  showSubpages?: boolean;
  /** Whether pages show the bottom Linked References section by default (per-page overrides win). */
  showLinkedReferences?: boolean;
  /** Default home view opened on app launch (feed or any workspace page). */
  startupPage?: StartupPageSetting;
  /** Workspace page tree used to populate the Startup page selector. */
  pageTree?: PageTreeNode[];
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeLanguage?: (language: LanguagePreference) => void;
  onChangeFeedName: (name: string) => void;
  onChangeDateFormat?: (pattern: string) => void;
  onChangeMetadataVisibility?: (next: MetadataVisibility) => void;
  onChangeTabsEnabled?: (enabled: boolean) => void;
  onChangeHideMarkdownTitle?: (hide: boolean) => void;
  onChangeUploadOriginalImages?: (enabled: boolean) => void;
  onChangeShowSubpages?: (show: boolean) => void;
  onChangeShowLinkedReferences?: (show: boolean) => void;
  onChangeStartupPage?: (next: StartupPageSetting) => void;
  onChangeTypography: (next: TypographySettings) => void;
  onClose: () => void;
  updateStatus?: UpdateStatus;
  onCheckForUpdates?: () => void;
  onActivateUpdate?: () => void;
  accountStatus?: AccountStatus | null;
  onAccountStatusChange?: (status: AccountStatus) => void;
  onStorageSynced?: () => void;
  syncRefreshNonce?: number;
}

const THEME_OPTIONS: { id: ThemeMode; Icon: typeof Sun }[] = [
  { id: "system", Icon: Monitor },
  { id: "light", Icon: Sun },
  { id: "dark", Icon: Moon },
];

const LANGUAGE_OPTIONS: readonly LanguagePreference[] = ["system", "en", "zh"];

/** Settings screen: appearance (theme, language) and independent UI / content typography. */
export function SettingsModal({
  open,
  theme,
  language = DEFAULT_LANGUAGE,
  typography,
  feedName,
  dateFormat = DEFAULT_DATE_FORMAT,
  metadataVisibility = DEFAULT_METADATA_VISIBILITY,
  tabsEnabled = DEFAULT_TABS_ENABLED,
  hideMarkdownTitle = DEFAULT_HIDE_MARKDOWN_TITLE,
  uploadOriginalImages = DEFAULT_UPLOAD_ORIGINAL_IMAGES,
  showSubpages = DEFAULT_SHOW_SUBPAGES,
  showLinkedReferences = DEFAULT_SHOW_LINKED_REFERENCES,
  startupPage = DEFAULT_STARTUP_PAGE,
  pageTree = [],
  onChangeTheme,
  onChangeLanguage,
  onChangeTypography,
  onChangeFeedName,
  onChangeDateFormat,
  onChangeMetadataVisibility,
  onChangeTabsEnabled,
  onChangeHideMarkdownTitle,
  onChangeUploadOriginalImages,
  onChangeShowSubpages,
  onChangeShowLinkedReferences,
  onChangeStartupPage,
  onClose,
  updateStatus,
  onCheckForUpdates,
  onActivateUpdate,
  accountStatus = null,
  onAccountStatusChange,
  onStorageSynced,
  syncRefreshNonce = 0,
}: SettingsModalProps) {
  const t = useT();
  const presence = usePresence(open, MODAL_EXIT_MS);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [connectExpanded, setConnectExpanded] = useState(false);

  useEffect(() => {
    if (!open) setConnectExpanded(false);
  }, [open]);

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
    language === DEFAULT_LANGUAGE &&
    feedName === DEFAULT_FEED_NAME &&
    dateFormat === DEFAULT_DATE_FORMAT &&
    isDefaultMetadataVisibility(metadataVisibility) &&
    tabsEnabled === DEFAULT_TABS_ENABLED &&
    hideMarkdownTitle === DEFAULT_HIDE_MARKDOWN_TITLE &&
    uploadOriginalImages === DEFAULT_UPLOAD_ORIGINAL_IMAGES &&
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
        aria-label={t.settings.title}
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
          <h2 className="settings-title">{t.settings.title}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t.settings.closeAria}
            title={t.common.closeEsc}
          >
            <X size={ICON} strokeWidth={ICON_STROKE} />
          </button>
        </header>

        <div className="settings-body">
          <section className="settings-section" aria-labelledby="settings-appearance">
            <h3 id="settings-appearance" className="settings-section-title">
              {t.settings.appearance}
            </h3>
            <div className="settings-row">
              <div className="settings-row-text">
                <span className="settings-row-label">{t.settings.theme}</span>
                <span className="settings-row-hint">{t.settings.themeHint}</span>
              </div>
              <div className="segmented" role="radiogroup" aria-label={t.settings.theme}>
                {THEME_OPTIONS.map(({ id, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={theme === id}
                    className={`segmented-btn ${theme === id ? "segmented-btn--active" : ""}`}
                    onClick={() => onChangeTheme(id)}
                  >
                    <Icon size={ICON_SM} strokeWidth={ICON_STROKE} />
                    <span>{t.theme[id]}</span>
                  </button>
                ))}
              </div>
            </div>
            {onChangeLanguage && (
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-row-label" id="settings-language-label">
                    {t.settings.language}
                  </span>
                  <span className="settings-row-hint">{t.settings.languageHint}</span>
                </div>
                <div
                  className="segmented"
                  role="radiogroup"
                  aria-labelledby="settings-language-label"
                >
                  {LANGUAGE_OPTIONS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={language === id}
                      className={`segmented-btn ${language === id ? "segmented-btn--active" : ""}`}
                      onClick={() => onChangeLanguage(id)}
                    >
                      <span>{t.language[id]}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <FeedNameRow value={feedName} onChange={onChangeFeedName} />
            {onChangeDateFormat && (
              <DateFormatRow value={dateFormat} onChange={onChangeDateFormat} />
            )}
            {onChangeHideMarkdownTitle && (
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-row-label" id="settings-hide-md-title-label">
                    {t.settings.hideMarkdownTitle}
                  </span>
                  <span className="settings-row-hint">
                    {t.settings.hideMarkdownTitleHint}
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
            {onChangeUploadOriginalImages && (
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-row-label" id="settings-upload-original-label">
                    {t.settings.uploadOriginalImages}
                  </span>
                  <span className="settings-row-hint">
                    {t.settings.uploadOriginalImagesHint}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="settings-upload-original-label"
                  aria-checked={uploadOriginalImages}
                  className={`quiet-switch ${uploadOriginalImages ? "quiet-switch--on" : ""}`}
                  onClick={() => onChangeUploadOriginalImages(!uploadOriginalImages)}
                >
                  <span className="quiet-switch-thumb" />
                </button>
              </div>
            )}
            {onChangeShowSubpages && (
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-row-label" id="settings-show-subpages-label">
                    {t.settings.showSubpages}
                  </span>
                  <span className="settings-row-hint">
                    {t.settings.showSubpagesHint}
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
                    {t.settings.showLinkedReferences}
                  </span>
                  <span className="settings-row-hint">
                    {t.settings.showLinkedReferencesHint}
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
                {t.settings.workspace}
              </h3>
              {onChangeStartupPage && (
                <div className={`settings-row ${!onChangeTabsEnabled ? "settings-row--last" : ""}`}>
                  <div className="settings-row-text">
                    <span className="settings-row-label" id="settings-startup-page-label">
                      {t.settings.startupPage}
                    </span>
                    <span className="settings-row-hint">
                      {t.settings.startupPageHint}
                    </span>
                  </div>
                  <PageTreePicker
                    id="settings-startup-page"
                    ariaLabelledBy="settings-startup-page-label"
                    rootOption={{
                      value: "__stream__",
                      label: feedName,
                      hint: t.settings.timelineHint,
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
                      {t.settings.openFilesInTabs}
                    </span>
                    <span className="settings-row-hint">
                      {t.settings.openFilesInTabsHint}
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
                {t.settings.metadata}
              </h3>
              <div className="settings-row settings-row--stacked settings-row--last">
                <div className="settings-row-text">
                  <span className="settings-row-label">{t.settings.visibleProperties}</span>
                  <span className="settings-row-hint">
                    {t.settings.visiblePropertiesHint(feedName)}
                  </span>
                </div>
                <div
                  className="settings-metadata-grid"
                  role="group"
                  aria-label={t.settings.visibleMetadataAria}
                >
                  {METADATA_FIELD_OPTIONS.map(({ key }) => {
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
                        <span>{t.metadata[key]}</span>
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
              {t.settings.typography}
            </h3>

            <FontRow
              id="settings-ui-font"
              label={t.settings.interfaceFont}
              presets={UI_FONT_PRESETS}
              value={typography.uiFont}
              onChange={(uiFont) => update({ uiFont })}
            />
            <FontRow
              id="settings-content-font"
              label={t.settings.contentFont}
              presets={CONTENT_FONT_PRESETS}
              value={typography.contentFont}
              onChange={(contentFont) => update({ contentFont })}
            />

            <RangeRow
              id="settings-content-size"
              label={t.settings.contentSize}
              value={typography.contentSize}
              display={`${typography.contentSize}px`}
              range={CONTENT_SIZE_RANGE}
              onChange={(contentSize) => update({ contentSize })}
            />
            <RangeRow
              id="settings-content-leading"
              label={t.settings.lineHeight}
              value={typography.contentLeading}
              display={typography.contentLeading.toFixed(2)}
              range={CONTENT_LEADING_RANGE}
              onChange={(contentLeading) => update({ contentLeading })}
            />

            <div className="settings-preview" aria-label={t.settings.contentPreviewAria}>
              <div className="settings-preview-title">{TYPOGRAPHY_PREVIEW_TITLE}</div>
              {TYPOGRAPHY_PREVIEW_LINES.map(({ lang, text }) => (
                <p key={lang} className="settings-preview-body" lang={lang}>
                  {text}
                </p>
              ))}
            </div>
          </section>

          <AccountSettingsSection
            status={accountStatus}
            connectExpanded={connectExpanded}
            onConnectExpandedChange={setConnectExpanded}
            onStatusChange={(next) => onAccountStatusChange?.(next)}
            onStorageSynced={onStorageSynced}
          />

          <SyncSettingsSection open={open} refreshNonce={syncRefreshNonce} />

          <section className="settings-section" aria-labelledby="settings-system">
            <h3 id="settings-system" className="settings-section-title">
              {t.settings.system}
            </h3>
            <DefaultMarkdownRow open={open} />
          </section>

          <section className="settings-section" aria-labelledby="settings-about">
            <h3 id="settings-about" className="settings-section-title">
              {t.settings.about}
            </h3>
            <div className="settings-row settings-row--last">
              <div className="settings-row-text">
                <div className="settings-about-title">
                  <span className="settings-row-label">{APP_NAME}</span>
                  <span className="quiet-badge tabular-nums">v{APP_VERSION}</span>
                </div>
                <span className="settings-row-hint">
                  {t.settings.aboutDesc}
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
                      ? t.settings.updateChecking
                      : updateStatus.state === "downloading"
                        ? t.settings.updateDownloading(updateStatus.progress)
                        : updateStatus.state === "verifying"
                          ? t.settings.updateVerifying
                          : updateStatus.state === "ready_to_restart"
                            ? t.settings.updateRestartTo(updateStatus.latest ?? "")
                            : updateStatus.state === "flushing" || updateStatus.state === "installing"
                              ? t.settings.updateRestarting
                              : updateStatus.available && updateStatus.latest
                                ? t.settings.updateTo(updateStatus.latest)
                                : t.settings.checkForUpdates}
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
          <div className="settings-footer-left">
            <button
              type="button"
              className="btn-ghost settings-reset"
              disabled={isDefault}
              onClick={() => {
                onChangeTheme("system");
                onChangeLanguage?.(DEFAULT_LANGUAGE);
                onChangeTypography({ ...DEFAULT_TYPOGRAPHY });
                onChangeFeedName(DEFAULT_FEED_NAME);
                onChangeDateFormat?.(DEFAULT_DATE_FORMAT);
                onChangeMetadataVisibility?.({ ...DEFAULT_METADATA_VISIBILITY });
                onChangeTabsEnabled?.(DEFAULT_TABS_ENABLED);
                onChangeHideMarkdownTitle?.(DEFAULT_HIDE_MARKDOWN_TITLE);
                onChangeUploadOriginalImages?.(DEFAULT_UPLOAD_ORIGINAL_IMAGES);
                onChangeShowSubpages?.(DEFAULT_SHOW_SUBPAGES);
                onChangeShowLinkedReferences?.(DEFAULT_SHOW_LINKED_REFERENCES);
                onChangeStartupPage?.({ ...DEFAULT_STARTUP_PAGE });
              }}
            >
              <RotateCcw size={ICON_SM} strokeWidth={ICON_STROKE} />
              <span>{t.settings.resetToDefaults}</span>
            </button>
            {!accountStatus?.configured && !connectExpanded && (
              <button
                type="button"
                className="btn-ghost settings-footer-connect"
                onClick={() => setConnectExpanded(true)}
              >
                {t.settings.connectServer}
              </button>
            )}
          </div>
          <span className="settings-footer-hint">{t.settings.footerHint}</span>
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
  const t = useT();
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
            {t.settings.feedName}
          </span>
          <span className="settings-row-hint">{t.settings.feedNameHint}</span>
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
            <span>{t.common.custom}</span>
          </button>
        </div>
      </div>
      {custom ? (
        <input
          ref={inputRef}
          type="text"
          className="settings-text-input"
          aria-label={t.settings.customFeedNameAria}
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

const SAMPLE_DATE_MS = new Date(2026, 11, 5, 9, 30).getTime();

function DateFormatRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (pattern: string) => void;
}) {
  const t = useT();
  return (
    <div className="settings-row settings-row--stacked">
      <div className="settings-row-main">
        <div className="settings-row-text">
          <span className="settings-row-label" id="settings-date-format-label">
            {t.settings.dateFormat}
          </span>
          <span className="settings-row-hint tabular-nums">
            {t.settings.dateFormatPreview(formatWithPattern(SAMPLE_DATE_MS, value))}
          </span>
        </div>
        <div className="segmented" role="radiogroup" aria-labelledby="settings-date-format-label">
          {DATE_FORMAT_PRESETS.map((preset) => {
            const active = value === preset.pattern;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`segmented-btn ${active ? "segmented-btn--active" : ""}`}
                onClick={() => onChange(preset.pattern)}
              >
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>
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
  const t = useT();
  const active = presets.find((p) => p.id === value) ?? presets[0];
  const labelId = `${id}-label`;
  const fontCopy = (p: FontPreset) =>
    t.fonts.ui[p.id as keyof typeof t.fonts.ui] ?? { label: p.label, hint: p.hint };
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-label" id={labelId}>
          {label}
        </span>
        <span className="settings-row-hint">{fontCopy(active).hint}</span>
      </div>
      <CustomSelect
        id={id}
        ariaLabelledBy={labelId}
        className="quiet-picker-trigger--font"
        value={active.id}
        options={presets.map((p) => {
          const copy = fontCopy(p);
          return {
            value: p.id,
            label: copy.label,
            hint: copy.hint,
            fontFamily: fontStack(presets, p.id),
          };
        })}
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
  const t = useT();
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
    hint = t.settings.defaultMdChecking;
  } else if (!supported) {
    hint = t.settings.defaultMdUnsupported;
  } else if (isDefault) {
    hint = t.settings.defaultMdIsDefault;
  } else if (status?.current_handler) {
    hint = t.settings.defaultMdCurrent(shortHandlerLabel(status.current_handler));
  } else {
    hint = t.settings.defaultMdFallback;
  }

  return (
    <div className="settings-row settings-row--stacked settings-row--last">
      <div className="settings-row-main">
        <div className="settings-row-text">
          <span className="settings-row-label">{t.settings.defaultMarkdownApp}</span>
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
              <span>{t.settings.defaultBadge}</span>
            </span>
          ) : (
            <button
              type="button"
              className="pill-btn"
              disabled={busy || (loading && !status)}
              onClick={() => void handleSetDefault()}
            >
              {busy ? t.settings.settingDefault : t.settings.setAsDefault}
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
            <span>{t.settings.openSystemSettings}</span>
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
