import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { SyncSettingsSection } from "./SyncSettingsSection";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SyncSettingsSection", () => {
  it("shows loading state while pending and never flashes unconfigured setup buttons", () => {
    vi.spyOn(api, "getSyncStatus").mockImplementation(() => new Promise(() => {}));
    vi.spyOn(api, "getSyncConfig").mockImplementation(() => new Promise(() => {}));
    vi.spyOn(api, "onSyncProgress").mockResolvedValue(() => {});

    render(<SyncSettingsSection open />);

    expect(screen.getByText("Reading sync state…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up R2 / S3" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import URI" })).toBeNull();
  });

  it("renders configured bucket and disabled Syncing… button when status.syncing is true", async () => {
    vi.spyOn(api, "getSyncStatus").mockResolvedValue({
      configured: true,
      enabled: true,
      syncing: true,
      provider: "r2",
      endpoint: "https://example.r2.cloudflarestorage.com",
      bucket: "my-notes",
      encrypted: true,
      media_policy: "eager",
      device_name: "Mac",
      device_id: "dev-1",
      last_sync_ms: null,
      last_error: null,
      tracked_files: 42,
      remote_assets: 0,
      cached_assets: 0,
      applied_ops: 10,
      pending_local_changes: 2,
      state_dir: "/tmp/state",
      recent_conflicts: [],
    });
    vi.spyOn(api, "getSyncConfig").mockResolvedValue(null);
    vi.spyOn(api, "onSyncProgress").mockResolvedValue(() => {});

    render(<SyncSettingsSection open />);

    await waitFor(() => {
      expect(screen.getByText("R2 · my-notes")).toBeTruthy();
    });
    const syncBtn = screen.getByRole("button", { name: "Syncing…" }) as HTMLButtonElement;
    expect(syncBtn.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Set up R2 / S3" })).toBeNull();
  });
});
