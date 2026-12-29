import { invoke } from "@tauri-apps/api/core";
import { loadUploadOriginalImages } from "./settings/uploadOriginal";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toOpenableUrl } from "@quiet/editor-canvas";
import type {
  AccountPrefsMap,
  AccountStatus,
  ActivityHeatmap,
  ActivityScope,
  AssetUploadResult,
  ClipboardFileAsset,
  DefaultMarkdownStatus,
  DeleteDocumentResult,
  DocumentDetail,
  DocumentRecord,
  DocumentVersion,
  DocumentVersionDetail,
  ExternalDocument,
  FollowedExternalFile,
  MonthBucket,
  OpenTarget,
  PathCompletionResponse,
  PageTreeNode,
  RecentViewEntry,
  RecordRecentViewInput,
  ReminderItem,
  ReviewMode,
  S3SyncConfig,
  SearchResponse,
  StreamListOptions,
  StreamListResult,
  SyncOptions,
  SyncPairingPayload,
  SyncProgress,
  SyncReport,
  SyncStatus,
  UpdateHandoffPayload,
  UpdateStatus,
  ViewQuerySpec,
  WorkspaceChangeEvent,
  WorkspaceInfoResponse,
  WorkspaceStats,
} from "./types";

export const api = {
  getWorkspaceInfo(): Promise<WorkspaceInfoResponse> {
    return invoke<WorkspaceInfoResponse>("get_workspace_info");
  },

  /** Reveals and focuses the main desktop window once the first themed frame is ready. */
  showMainWindow(): Promise<void> {
    return invoke<void>("show_main_window");
  },

  reportBenchMetrics(report: Record<string, unknown>): Promise<void> {
    return invoke<void>("report_bench_metrics", { report });
  },

  verifyM2Action(
    action: string,
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    return invoke<Record<string, unknown>>("verify_m2_action", {
      action,
      payload,
    });
  },

  listStream(options: StreamListOptions = {}): Promise<StreamListResult> {
    return invoke<StreamListResult>("list_stream", { options });
  },

  getStreamMonths(): Promise<MonthBucket[]> {
    return invoke<MonthBucket[]>("get_stream_months");
  },

  getStreamReview(mode: ReviewMode, limit = 12): Promise<DocumentRecord[]> {
    return invoke<DocumentRecord[]>("get_stream_review", { mode, limit });
  },

  getPageTree(): Promise<PageTreeNode[]> {
    return invoke<PageTreeNode[]>("get_page_tree");
  },

  readDocument(idOrPath: string): Promise<DocumentDetail> {
    return invoke<DocumentDetail>("read_document", { idOrPath });
  },

  saveDocument(
    idOrPath: string,
    bodyMarkdown: string,
    title?: string
  ): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("save_document", {
      idOrPath,
      bodyMarkdown,
      title,
    });
  },

  listDocumentVersions(docId: string): Promise<DocumentVersion[]> {
    return invoke<DocumentVersion[]>("list_document_versions", { docId });
  },

  readDocumentVersion(docId: string, versionId: string): Promise<DocumentVersionDetail> {
    return invoke<DocumentVersionDetail>("read_document_version", { docId, versionId });
  },

  /** Restores a snapshot's body (force-snapshotting the replaced body first) and returns the fresh detail. */
  restoreDocumentVersion(docId: string, versionId: string): Promise<DocumentDetail> {
    return invoke<DocumentDetail>("restore_document_version", { docId, versionId });
  },

  /** Sets (or clears with `null`) extra frontmatter properties; body and `updated_at` stay. */
  setDocumentProperties(
    idOrPath: string,
    fields: Record<string, unknown>
  ): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("set_document_properties", { idOrPath, fields });
  },

  uploadImageAsset(
    bytes: Uint8Array,
    extension: string,
    preserveOriginal = loadUploadOriginalImages()
  ): Promise<AssetUploadResult> {
    return invoke<AssetUploadResult>("upload_image_asset", bytes, {
      headers: {
        "x-quiet-ext": extension,
        "x-quiet-original": preserveOriginal ? "1" : "0",
      },
    });
  },

  /** Reads an image directly from the native OS clipboard and saves it into `assets/`. */
  pasteClipboardImage(): Promise<AssetUploadResult | null> {
    return invoke<AssetUploadResult | null>("paste_clipboard_image");
  },

  /** Reads files copied in Finder/OS clipboard and saves them into `assets/`. */
  pasteClipboardFiles(
    preserveOriginal = loadUploadOriginalImages()
  ): Promise<ClipboardFileAsset[]> {
    return invoke<ClipboardFileAsset[]>("paste_clipboard_files", {
      preserveOriginal,
    });
  },

  /** Opens a stored workspace attachment (`assets/...`) in the OS default app or reveals it in Finder. */
  openAssetFile(relPath: string, reveal = false): Promise<void> {
    return invoke<void>("open_asset_file", { relPath, reveal });
  },

  createPage(title: string, parentId?: string | null): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("create_page", {
      title,
      parentId: parentId ?? null,
    });
  },

  movePage(
    pageId: string,
    newParentId: string | null,
    newIndex: number
  ): Promise<PageTreeNode[]> {
    return invoke<PageTreeNode[]>("move_page", {
      pageId,
      newParentId,
      newIndex,
    });
  },

  promoteStreamToPage(
    streamId: string,
    title?: string,
    parentId?: string | null
  ): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("promote_stream_to_page", {
      streamId,
      title,
      parentId: parentId ?? null,
    });
  },

  deleteDocument(idOrPath: string): Promise<DeleteDocumentResult> {
    return invoke<DeleteDocumentResult>("delete_document", { idOrPath });
  },

  updateDocumentTimestamps(
    idOrPath: string,
    createdMs?: number | null,
    updatedMs?: number | null
  ): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("update_document_timestamps", {
      idOrPath,
      createdMs: createdMs ?? null,
      updatedMs: updatedMs ?? null,
    });
  },

  setPageFavorite(
    idOrPath: string,
    favorite: boolean,
    favoriteOrder?: number | null
  ): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("set_page_favorite", {
      idOrPath,
      favorite,
      favoriteOrder: favoriteOrder ?? null,
    });
  },

  reorderFavorites(orderedIds: string[]): Promise<PageTreeNode[]> {
    return invoke<PageTreeNode[]>("reorder_favorites", { orderedIds });
  },

  listTags(): Promise<string[]> {
    return invoke<string[]>("list_tags");
  },

  listReminders(includeDone = false, dueOnly = false): Promise<ReminderItem[]> {
    return invoke<ReminderItem[]>("list_reminders", {
      includeDone,
      dueOnly,
    });
  },

  queryView(spec: ViewQuerySpec): Promise<Record<string, unknown>[]> {
    return invoke<Record<string, unknown>[]>("query_view", { spec });
  },

  /** Core aggregates; the WebView only passes its UTC offset (minutes east). */
  getActivityHeatmap(scope: ActivityScope, days?: number): Promise<ActivityHeatmap> {
    return invoke<ActivityHeatmap>("get_activity_heatmap", {
      scope,
      tzOffsetMinutes: -new Date().getTimezoneOffset(),
      days,
    });
  },

  addStreamEntry(
    content: string,
    tags: string[] = [],
    title?: string
  ): Promise<DocumentRecord> {
    const cleanTitle = title?.trim() || null;
    return invoke<DocumentRecord>("add_stream_entry", { content, tags, title: cleanTitle });
  },

  searchDocuments(query: string, limit = 30): Promise<SearchResponse> {
    return invoke<SearchResponse>("search_documents", { query, limit });
  },

  reindexWorkspace(): Promise<number> {
    return invoke<number>("reindex_workspace");
  },

  switchWorkspace(path: string): Promise<WorkspaceStats> {
    return invoke<WorkspaceStats>("switch_workspace", { path });
  },

  /** Validates a Markdown path (relative = workspace root) and says where it opens. */
  resolveOpenPath(path: string): Promise<OpenTarget> {
    return invoke<OpenTarget>("resolve_open_path", { path });
  },

  readExternalFile(path: string): Promise<ExternalDocument> {
    return invoke<ExternalDocument>("read_external_file", { path });
  },

  saveExternalFile(path: string, bodyMarkdown: string): Promise<ExternalDocument> {
    return invoke<ExternalDocument>("save_external_file", { path, bodyMarkdown });
  },

  closeExternalFile(): Promise<void> {
    return invoke<void>("close_external_file");
  },

  completePath(query: string, limit = 40): Promise<PathCompletionResponse> {
    return invoke<PathCompletionResponse>("complete_path", { query, limit });
  },

  listRecentViews(): Promise<RecentViewEntry[]> {
    return invoke<RecentViewEntry[]>("list_recent_views");
  },

  recordRecentView(entry: RecordRecentViewInput): Promise<RecentViewEntry[]> {
    return invoke<RecentViewEntry[]>("record_recent_view", { entry });
  },

  clearRecentViews(): Promise<void> {
    return invoke<void>("clear_recent_views");
  },

  listFollowedFiles(): Promise<FollowedExternalFile[]> {
    return invoke<FollowedExternalFile[]>("list_followed_files");
  },

  followExternalFile(path: string): Promise<FollowedExternalFile[]> {
    return invoke<FollowedExternalFile[]>("follow_external_file", { path });
  },

  unfollowExternalFile(path: string): Promise<FollowedExternalFile[]> {
    return invoke<FollowedExternalFile[]>("unfollow_external_file", { path });
  },

  importExternalToInbox(path: string): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("import_external_to_inbox", { path });
  },

  pickMarkdownFile(): Promise<string | null> {
    return invoke<string | null>("pick_markdown_file");
  },

  saveExportFile(
    defaultName: string,
    extension: "html" | "md",
    content: string
  ): Promise<string | null> {
    return invoke<string | null>("save_export_file", {
      defaultName,
      extension,
      content,
    });
  },

  getDefaultMarkdownStatus(): Promise<DefaultMarkdownStatus> {
    return invoke<DefaultMarkdownStatus>("get_default_markdown_status");
  },

  setDefaultMarkdownHandler(): Promise<DefaultMarkdownStatus> {
    return invoke<DefaultMarkdownStatus>("set_default_markdown_handler");
  },

  openDefaultAppSettings(): Promise<void> {
    return invoke<void>("open_default_app_settings");
  },

  getSyncStatus(): Promise<SyncStatus> {
    return invoke<SyncStatus>("get_sync_status");
  },

  getSyncConfig(): Promise<S3SyncConfig | null> {
    return invoke<S3SyncConfig | null>("get_sync_config");
  },

  saveSyncConfig(config: S3SyncConfig): Promise<S3SyncConfig> {
    return invoke<S3SyncConfig>("save_sync_config", { config });
  },

  clearSyncConfig(): Promise<void> {
    return invoke<void>("clear_sync_config");
  },

  testSyncConnection(config: S3SyncConfig): Promise<void> {
    return invoke<void>("test_sync_connection", { config });
  },

  generateSyncEncryptionKey(): Promise<string> {
    return invoke<string>("generate_sync_encryption_key");
  },

  exportSyncPairing(): Promise<SyncPairingPayload> {
    return invoke<SyncPairingPayload>("export_sync_pairing");
  },

  importSyncPairing(uri: string, deviceName?: string): Promise<S3SyncConfig> {
    return invoke<S3SyncConfig>("import_sync_pairing", {
      uri,
      deviceName: deviceName ?? null,
    });
  },

  runSyncNow(options?: SyncOptions): Promise<SyncReport> {
    return invoke<SyncReport>("run_sync_now", { options: options ?? null });
  },

  onSyncProgress(handler: (progress: SyncProgress) => void): Promise<UnlistenFn> {
    return listen<SyncProgress>("sync-progress", (evt) => handler(evt.payload));
  },

  onDragDropHover(handler: (hovering: boolean) => void): Promise<UnlistenFn> {
    return listen<boolean>("drag-drop-hover", (evt) => handler(Boolean(evt.payload)));
  },

  /**
   * Opens an http(s) or mailto URL in the system default handler. Anything
   * else is refused here as well as by the opener capability scope.
   */
  openExternalUrl(href: string): Promise<void> {
    const url = toOpenableUrl(href);
    if (!url) return Promise.reject(new Error(`refusing to open ${href}`));
    return openUrl(url);
  },

  /** Plain-text clipboard (context menu Paste); the webview cannot read it unprompted. */
  readClipboardText(): Promise<string> {
    return readText();
  },

  writeClipboardText(text: string): Promise<void> {
    return writeText(text);
  },

  /** Paths from argv / Finder "Open With" not yet handled by the UI (drained). */
  takePendingOpenPaths(): Promise<string[]> {
    return invoke<string[]>("take_pending_open_paths");
  },

  onOpenPathsPending(handler: () => void): Promise<UnlistenFn> {
    return listen("open-paths-pending", () => handler());
  },

  onExternalFileChanged(handler: (path: string) => void): Promise<UnlistenFn> {
    return listen<{ path: string }>("external-file-changed", (evt) => {
      handler(evt.payload.path);
    });
  },

  onWorkspaceChanged(
    handler: (event: WorkspaceChangeEvent) => void
  ): Promise<UnlistenFn> {
    return listen<WorkspaceChangeEvent>("workspace-changed", (evt) => {
      handler(evt.payload);
    });
  },

  updaterGetStatus(): Promise<UpdateStatus> {
    return invoke<UpdateStatus>("updater_get_status");
  },

  updaterCheckNow(): Promise<UpdateStatus> {
    return invoke<UpdateStatus>("updater_check_now");
  },

  updaterDownloadUpdate(): Promise<UpdateStatus> {
    return invoke<UpdateStatus>("updater_download_update");
  },

  updaterCommitRestart(appState: Record<string, unknown>): Promise<void> {
    return invoke<void>("updater_commit_restart", { appState });
  },

  updaterTakeHandoff(): Promise<UpdateHandoffPayload | null> {
    return invoke<UpdateHandoffPayload | null>("updater_take_handoff");
  },

  onUpdaterStatus(handler: (status: UpdateStatus) => void): Promise<UnlistenFn> {
    return listen<UpdateStatus>("updater-status", (evt) => {
      handler(evt.payload);
    });
  },

  onReminderFired(handler: (item: ReminderItem) => void): Promise<UnlistenFn> {
    return listen<ReminderItem>("reminder-fired", (evt) => {
      handler(evt.payload);
    });
  },
  accountStatus(): Promise<AccountStatus> {
    return invoke("account_status");
  },
  accountConnectServer(serverUrl: string): Promise<AccountStatus> {
    return invoke("account_connect_server", { serverUrl });
  },
  accountDisconnectServer(): Promise<AccountStatus> {
    return invoke("account_disconnect_server");
  },
  accountSignOut(): Promise<AccountStatus> {
    return invoke("account_sign_out");
  },
  accountStartBrowserSignIn(): Promise<string> {
    return invoke("account_start_browser_sign_in");
  },
  accountStartDeviceSignIn(): Promise<import("./types").PendingDeviceFlow> {
    return invoke("account_start_device_sign_in");
  },
  accountCancelDeviceSignIn(): Promise<void> {
    return invoke("account_cancel_device_sign_in");
  },
  accountLoginWithRecoveryKey(handle: string, recoveryKey: string): Promise<AccountStatus> {
    return invoke("account_login_with_recovery_key", { handle, recoveryKey });
  },
  accountUnlockWithRecoveryKey(recoveryKey: string): Promise<AccountStatus> {
    return invoke("account_unlock_with_recovery_key", { recoveryKey });
  },
  accountRevokeSession(sessionId: string): Promise<AccountStatus> {
    return invoke("account_revoke_session", { sessionId });
  },
  accountRefreshStatus(): Promise<AccountStatus> {
    return invoke("account_refresh_status");
  },
  accountSetSyncPaused(paused: boolean): Promise<AccountStatus> {
    return invoke("account_set_sync_paused", { paused });
  },
  accountSetIncludeSecrets(includeSecrets: boolean): Promise<AccountStatus> {
    return invoke("account_set_include_secrets", { includeSecrets });
  },
  accountSyncNow(): Promise<AccountStatus> {
    return invoke("account_sync_now");
  },
  accountGetSyncedPrefs(): Promise<AccountPrefsMap> {
    return invoke("account_get_synced_prefs");
  },
  accountSaveLocalPrefs(patch: AccountPrefsMap): Promise<AccountPrefsMap> {
    return invoke("account_save_local_prefs", { patch });
  },
  onAccountStatusChanged(handler: (status: AccountStatus) => void): Promise<UnlistenFn> {
    return listen<AccountStatus>("account-status-changed", (evt) => {
      handler(evt.payload);
    });
  },
  onAccountPrefsUpdated(handler: (prefs: AccountPrefsMap) => void): Promise<UnlistenFn> {
    return listen<AccountPrefsMap>("account-prefs-updated", (evt) => {
      handler(evt.payload);
    });
  },
};
