import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "./SettingsModal";
import { I18nProvider } from "../i18n";
import { APP_VERSION } from "../appMeta";
import { DEFAULT_METADATA_VISIBILITY } from "../settings/metadataVisibility";
import { DEFAULT_TYPOGRAPHY } from "../settings/typography";

const mockGetDefaultMarkdownStatus = vi.fn();
const mockSetDefaultMarkdownHandler = vi.fn();
const mockOpenDefaultAppSettings = vi.fn();
const mockOpenExternalUrl = vi.fn();
const mockGetSyncStatus = vi.fn();
const mockGetSyncConfig = vi.fn();
const mockExportSyncPairing = vi.fn();
const mockRunSyncNow = vi.fn();

vi.mock("../api", () => ({
  api: {
    getDefaultMarkdownStatus: (...args: unknown[]) => mockGetDefaultMarkdownStatus(...args),
    setDefaultMarkdownHandler: (...args: unknown[]) => mockSetDefaultMarkdownHandler(...args),
    openDefaultAppSettings: (...args: unknown[]) => mockOpenDefaultAppSettings(...args),
    openExternalUrl: (...args: unknown[]) => mockOpenExternalUrl(...args),
    getSyncStatus: (...args: unknown[]) => mockGetSyncStatus(...args),
    getSyncConfig: (...args: unknown[]) => mockGetSyncConfig(...args),
    exportSyncPairing: (...args: unknown[]) => mockExportSyncPairing(...args),
    runSyncNow: (...args: unknown[]) => mockRunSyncNow(...args),
  },
}));

beforeEach(() => {
  mockGetDefaultMarkdownStatus.mockResolvedValue({
    supported: true,
    is_default: false,
    current_handler: "com.apple.TextEdit",
    bundle_id: "app.quiet.desktop",
    primary_uti: "net.daringfireball.markdown",
  });
  mockSetDefaultMarkdownHandler.mockResolvedValue({
    supported: true,
    is_default: true,
    current_handler: "app.quiet.desktop",
    bundle_id: "app.quiet.desktop",
    primary_uti: "net.daringfireball.markdown",
  });
  mockOpenDefaultAppSettings.mockResolvedValue(undefined);
  mockOpenExternalUrl.mockResolvedValue(undefined);
  mockGetSyncStatus.mockResolvedValue({
    configured: false,
    enabled: false,
    provider: null,
    endpoint: null,
    bucket: null,
    encrypted: false,
    media_policy: "eager",
    device_name: null,
    device_id: null,
    last_sync_ms: null,
    last_error: null,
    tracked_files: 0,
    remote_assets: 0,
    cached_assets: 0,
    applied_ops: 0,
    pending_local_changes: 0,
    state_dir: "/tmp/state",
    recent_conflicts: [],
  });
  mockGetSyncConfig.mockResolvedValue(null);
  mockExportSyncPairing.mockResolvedValue({
    uri: "quiet-sync://v1/test",
    qr_svg: "<svg></svg>",
    encrypted: true,
  });
  mockRunSyncNow.mockResolvedValue({
    pulled_ops: 1,
    pulled_files: 2,
    pulled_deletes: 0,
    pulled_assets: 0,
    auto_merged: 0,
    conflicts: [],
    pushed_files: 1,
    pushed_deletes: 0,
    pushed_assets: 0,
    compacted: false,
    dry_run: false,
    elapsed_ms: 42,
  });
});

afterEach(() => {
  cleanup();
  mockGetDefaultMarkdownStatus.mockReset();
  mockSetDefaultMarkdownHandler.mockReset();
  mockOpenDefaultAppSettings.mockReset();
  mockOpenExternalUrl.mockReset();
  mockGetSyncStatus.mockReset();
  mockGetSyncConfig.mockReset();
  mockExportSyncPairing.mockReset();
  mockRunSyncNow.mockReset();
});

function renderSettings(feedName: string, onChangeFeedName = vi.fn()) {
  render(
    <SettingsModal
      open
      theme="system"
      typography={{ ...DEFAULT_TYPOGRAPHY }}
      feedName={feedName}
      onChangeTheme={vi.fn()}
      onChangeTypography={vi.fn()}
      onChangeFeedName={onChangeFeedName}
      onClose={vi.fn()}
    />
  );
  return onChangeFeedName;
}

describe("Settings feed name", () => {
  it("defaults to Thread and switches back from custom", () => {
    const onChange = renderSettings("Journal");
    expect(screen.getByRole("radio", { name: "Custom" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Thread" }));
    expect(onChange).toHaveBeenCalledWith("Thread");
  });

  it("applies a sanitized custom name live and falls back to Thread when empty", () => {
    const onChange = renderSettings("Thread");
    fireEvent.click(screen.getByRole("radio", { name: "Custom" }));
    const input = screen.getByLabelText("Custom feed name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  Daily  log " } });
    expect(onChange).toHaveBeenLastCalledWith("Daily log");
    // The draft keeps what was typed so the cursor does not jump while editing.
    expect(input.value).toBe("  Daily  log ");
    fireEvent.change(input, { target: { value: "   " } });
    expect(onChange).toHaveBeenLastCalledWith("Thread");
  });

  it("opens in custom mode for a non-preset name", () => {
    renderSettings("随笔流");
    expect(screen.getByRole("radio", { name: "Custom" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText("Custom feed name") as HTMLInputElement).value).toBe("随笔流");
  });

  it("resets the feed name with the other defaults", () => {
    const onChange = renderSettings("Journal");
    fireEvent.click(screen.getByRole("button", { name: /Reset to defaults/ }));
    expect(onChange).toHaveBeenCalledWith("Thread");
  });
});

describe("Settings default Markdown app", () => {
  it("shows Set as default button and switches to Default badge on success", async () => {
    renderSettings("Thread");

    const btn = await screen.findByRole("button", { name: "Set as default" });
    expect(screen.getByText(/currently TextEdit/)).toBeTruthy();

    fireEvent.click(btn);
    await waitFor(() => {
      expect(mockSetDefaultMarkdownHandler).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status").textContent).toContain("Default");
    });
  });

  it("shows Default badge immediately when already the default handler", async () => {
    mockGetDefaultMarkdownStatus.mockResolvedValue({
      supported: true,
      is_default: true,
      current_handler: "app.quiet.desktop",
      bundle_id: "app.quiet.desktop",
      primary_uti: "net.daringfireball.markdown",
    });

    renderSettings("Thread");
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Default");
    });
    expect(screen.queryByRole("button", { name: "Set as default" })).toBeNull();
  });

  it("shows a helpful error and System Settings fallback if registration fails", async () => {
    mockSetDefaultMarkdownHandler.mockRejectedValue(
      new Error("Quiet.app is not registered with macOS Launch Services yet (OSStatus -10814).")
    );

    renderSettings("Thread");
    const btn = await screen.findByRole("button", { name: "Set as default" });
    fireEvent.click(btn);

    const fallback = await screen.findByRole("button", { name: "Open System Settings" });
    expect(screen.getByRole("alert").textContent).toContain("-10814");
    fireEvent.click(fallback);
    expect(mockOpenDefaultAppSettings).toHaveBeenCalledTimes(1);
  });
});

describe("Settings metadata visibility", () => {
  it("toggles individual metadata fields and resets with defaults", () => {
    const onChangeMeta = vi.fn();
    render(
      <SettingsModal
        open
        theme="system"
        typography={{ ...DEFAULT_TYPOGRAPHY }}
        feedName="Thread"
        metadataVisibility={{ ...DEFAULT_METADATA_VISIBILITY }}
        onChangeTheme={vi.fn()}
        onChangeTypography={vi.fn()}
        onChangeFeedName={vi.fn()}
        onChangeMetadataVisibility={onChangeMeta}
        onClose={vi.fn()}
      />
    );

    const locationToggle = screen.getByRole("switch", { name: "Location" });
    const charsToggle = screen.getByRole("switch", { name: "Characters" });
    expect(locationToggle.getAttribute("aria-checked")).toBe("false");
    expect(charsToggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(charsToggle);
    expect(onChangeMeta).toHaveBeenCalledWith({
      ...DEFAULT_METADATA_VISIBILITY,
      chars: false,
    });
  });
});

describe("Settings workspace startup page & tabs", () => {
  it("changes startup page via the hierarchical page tree picker and toggles multi-tab mode", () => {
    const onChangeStartupPage = vi.fn();
    const onChangeTabsEnabled = vi.fn();

    render(
      <SettingsModal
        open
        theme="system"
        typography={{ ...DEFAULT_TYPOGRAPHY }}
        feedName="Thread"
        tabsEnabled={false}
        startupPage={{ kind: "stream" }}
        pageTree={[
          {
            id: "PAGE_HOME",
            rel_path: "pages/Dashboard.md",
            title: "Dashboard",
            excerpt: "",
            sort_order: 0,
            char_count: 100,
            total_char_count: 100,
            children: [
              {
                id: "PAGE_SUB",
                rel_path: "pages/Dashboard/Weekly.md",
                title: "Weekly",
                excerpt: "",
                sort_order: 0,
                char_count: 50,
                total_char_count: 50,
                children: [],
              },
            ],
          },
        ]}
        onChangeTheme={vi.fn()}
        onChangeTypography={vi.fn()}
        onChangeFeedName={vi.fn()}
        onChangeTabsEnabled={onChangeTabsEnabled}
        onChangeStartupPage={onChangeStartupPage}
        onClose={vi.fn()}
      />
    );

    const trigger = screen.getByRole("combobox", { name: "Startup page" });
    expect(trigger.textContent).toContain("Thread");
    fireEvent.click(trigger);

    // Nested child page is rendered in the custom hierarchical tree popover
    const subOption = screen.getByRole("option", { name: /Weekly/ });
    fireEvent.click(subOption);
    expect(onChangeStartupPage).toHaveBeenCalledWith({ kind: "page", id: "PAGE_SUB" });

    const tabsSwitch = screen.getByRole("switch", { name: "Open files in tabs" });
    expect(tabsSwitch.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(tabsSwitch);
    expect(onChangeTabsEnabled).toHaveBeenCalledWith(true);
  });
});

describe("Settings about section", () => {
  it("displays app version and opens the GitHub repository externally", () => {
    renderSettings("Thread");
    expect(screen.getByText(`v${APP_VERSION}`)).toBeTruthy();
    const ghBtn = screen.getByRole("button", { name: /GitHub · abcdlsj\/quiet/ });
    fireEvent.click(ghBtn);
    expect(mockOpenExternalUrl).toHaveBeenCalledWith("https://github.com/abcdlsj/quiet");
  });
});

describe("Settings sync section", () => {
  it("shows Sync now and QR pairing controls when Cloudflare R2 sync is configured", async () => {
    mockGetSyncStatus.mockResolvedValue({
      configured: true,
      enabled: true,
      provider: "r2",
      endpoint: "https://acct.r2.cloudflarestorage.com",
      bucket: "quiet-vault",
      encrypted: true,
      media_policy: "eager",
      device_name: "Mac",
      device_id: "mac01",
      last_sync_ms: 1732761600000,
      last_error: null,
      tracked_files: 12,
      remote_assets: 3,
      cached_assets: 3,
      applied_ops: 4,
      pending_local_changes: 0,
      state_dir: "/tmp/state",
      recent_conflicts: [],
    });

    renderSettings("Thread");
    const syncBtn = await screen.findByRole("button", { name: /Sync now/ });
    fireEvent.click(syncBtn);
    await waitFor(() => {
      expect(mockRunSyncNow).toHaveBeenCalledTimes(1);
    });

    const pairBtn = screen.getByRole("button", { name: /Pair iPhone/ });
    fireEvent.click(pairBtn);
    await waitFor(() => {
      expect(mockExportSyncPairing).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Sync pairing QR code")).toBeTruthy();
    });
  });
});

describe("Settings typography preview", () => {
  it("renders Chinese, English, and Japanese samples together", () => {
    renderSettings("Thread");
    const preview = screen.getByLabelText("Content preview");
    expect(preview.textContent).toContain("我在年青时候也曾经做过许多梦");
    expect(preview.textContent).toContain("truth universally acknowledged");
    expect(preview.textContent).toContain("吾輩は猫である");
  });
});

describe("Settings hide Markdown title", () => {
  it("toggles hideMarkdownTitle and resets to default (true)", () => {
    const onChangeHide = vi.fn();
    render(
      <SettingsModal
        open
        theme="system"
        typography={{ ...DEFAULT_TYPOGRAPHY }}
        feedName="Thread"
        hideMarkdownTitle={false}
        onChangeTheme={vi.fn()}
        onChangeTypography={vi.fn()}
        onChangeFeedName={vi.fn()}
        onChangeHideMarkdownTitle={onChangeHide}
        onClose={vi.fn()}
      />
    );

    const toggle = screen.getByRole("switch", { name: "Hide Markdown title" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(onChangeHide).toHaveBeenCalledWith(true);

    const resetBtn = screen.getByRole("button", { name: /Reset to defaults/ });
    expect((resetBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(resetBtn);
    expect(onChangeHide).toHaveBeenLastCalledWith(true);
  });
});

describe("Settings interface language", () => {
  it("switches between System, English, and Chinese and resets with defaults", () => {
    const onChangeLanguage = vi.fn();

    const { rerender } = render(
      <I18nProvider language="en" onChangeLanguage={onChangeLanguage}>
        <SettingsModal
          open
          theme="system"
          language="en"
          typography={{ ...DEFAULT_TYPOGRAPHY }}
          feedName="Thread"
          onChangeTheme={vi.fn()}
          onChangeLanguage={onChangeLanguage}
          onChangeTypography={vi.fn()}
          onChangeFeedName={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>
    );

    const langGroup = screen.getByRole("radiogroup", { name: "Language" });
    expect(langGroup.textContent).toContain("System");
    expect(langGroup.textContent).toContain("English");
    expect(langGroup.textContent).toContain("中文");

    fireEvent.click(screen.getByRole("radio", { name: "中文" }));
    expect(onChangeLanguage).toHaveBeenCalledWith("zh");

    rerender(
      <I18nProvider language="zh" onChangeLanguage={onChangeLanguage}>
        <SettingsModal
          open
          theme="system"
          language="zh"
          typography={{ ...DEFAULT_TYPOGRAPHY }}
          feedName="Thread"
          onChangeTheme={vi.fn()}
          onChangeLanguage={onChangeLanguage}
          onChangeTypography={vi.fn()}
          onChangeFeedName={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.getByRole("heading", { name: "设置" })).toBeTruthy();
    const zhLangGroup = screen.getByRole("radiogroup", { name: "界面语言" });
    expect(zhLangGroup.textContent).toContain("跟随系统");
    expect(zhLangGroup.textContent).toContain("English");
    expect(zhLangGroup.textContent).toContain("中文");

    const resetBtn = screen.getByRole("button", { name: /恢复默认设置/ });
    expect((resetBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(resetBtn);
    expect(onChangeLanguage).toHaveBeenLastCalledWith("system");
  });
});
