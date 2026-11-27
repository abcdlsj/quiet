import { useEffect, useRef } from "react";
import { Monitor, Moon, RotateCcw, Sun, X } from "lucide-react";
import type { ThemeMode } from "../types";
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
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";

interface SettingsModalProps {
  open: boolean;
  theme: ThemeMode;
  typography: TypographySettings;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeTypography: (next: TypographySettings) => void;
  onClose: () => void;
}

const THEME_OPTIONS: { id: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { id: "system", label: "System", Icon: Monitor },
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
];

// Opening lines of Lu Xun's 《呐喊·自序》 (1923) and Pride and Prejudice (1813), both public domain.
const PREVIEW_TEXT =
  "我在年青时候也曾经做过许多梦，后来大半忘却了，但自己也并不以为可惜。It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.";

/** Settings screen: appearance (theme) and independent UI / content typography. */
export function SettingsModal({
  open,
  theme,
  typography,
  onChangeTheme,
  onChangeTypography,
  onClose,
}: SettingsModalProps) {
  const presence = usePresence(open, MODAL_EXIT_MS);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) dialogRef.current?.focus();
  }, [open]);

  if (presence === "unmounted") return null;

  const update = (patch: Partial<TypographySettings>) =>
    onChangeTypography({ ...typography, ...patch });

  const isDefault =
    JSON.stringify(typography) === JSON.stringify(DEFAULT_TYPOGRAPHY) && theme === "system";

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
          </section>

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
              <div className="settings-preview-title">呐喊 · Preview</div>
              <p className="settings-preview-body">{PREVIEW_TEXT}</p>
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
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <label className="settings-row-label" htmlFor={id}>
          {label}
        </label>
        <span className="settings-row-hint">{active.hint}</span>
      </div>
      <select
        id={id}
        className="settings-select"
        value={active.id}
        style={{ fontFamily: fontStack(presets, active.id) }}
        onChange={(e) => onChange(e.target.value)}
      >
        {presets.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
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
