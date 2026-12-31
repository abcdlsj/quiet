export type DocumentKind = "stream" | "page";

export interface DocumentRecord {
  id: string;
  rel_path: string;
  kind: DocumentKind;
  parent_id: string | null;
  sort_order: number;
  title: string;
  excerpt: string;
  preview_markdown?: string;
  is_truncated: boolean;
  char_count: number;
  tags: string[];
  agent_processed: boolean;
  meta_json: string;
  content_hash: string;
  created_ms: number;
  updated_ms: number;
  images?: string[];
}

export interface BacklinkItem {
  source_id: string;
  source_title: string;
  source_rel_path: string;
  context_line: string;
}

export interface PageTreeNode {
  id: string;
  rel_path: string;
  title: string;
  excerpt: string;
  preview_markdown?: string;
  sort_order: number;
  char_count: number;
  total_char_count: number;
  images?: string[];
  is_favorite?: boolean;
  favorite_order?: number | null;
  children: PageTreeNode[];
}

export interface DocumentDetail {
  record: DocumentRecord;
  body_markdown: string;
  raw_markdown: string;
  children: PageTreeNode[];
  backlinks: BacklinkItem[];
}

export interface StreamListOptions {
  limit?: number;
  offset?: number;
  month?: string;
  tag?: string;
}

export interface StreamListResult {
  items: DocumentRecord[];
  total: number;
  has_more: boolean;
}

export interface MonthBucket {
  month: string;
  count: number;
  first_offset: number;
}

export type ReviewMode = "random_walk" | "on_this_day";

export interface SearchResult {
  id: string;
  rel_path: string;
  kind: DocumentKind;
  title: string;
  snippet: string;
  tags: string[];
  created_ms: number;
  updated_ms: number;
  score: number;
}

export interface SearchResponse {
  results: SearchResult[];
  elapsed_ms: number;
}

export interface WorkspaceStats {
  workspace_path: string;
  stream_count: number;
  page_count: number;
  total_chars: number;
  index_bytes: number;
}

export interface WorkspaceInfoResponse {
  stats: WorkspaceStats;
  startup_ms: number;
  bench_mode: boolean;
  verify_mode: boolean;
}

export interface WorkspaceChangeEvent {
  changed_paths: string[];
  removed_paths: string[];
}

export interface DeleteDocumentResult {
  deleted_ids: string[];
  deleted_count: number;
}

export interface AssetUploadResult {
  hash: string;
  rel_path: string;
  byte_size: number;
  deduplicated: boolean;
}

export interface ClipboardFileAsset {
  rel_path: string;
  name: string;
  byte_size: number;
  ext: string;
  is_image: boolean;
}

export interface ViewQuerySpec {
  kind?: "stream" | "page";
  tag?: string;
  parent_id?: string;
  agent_processed?: boolean;
  order_by?: "updated_desc" | "created_desc" | "title_asc" | "chars_desc";
  limit?: number;
}

/** Collection a heatmap aggregates (mirrors `quiet_core::ActivityScope`). */
export type ActivityScope =
  | { kind: "stream" }
  | { kind: "page_subtree"; root_id: string };

export interface ActivityDay {
  /** Local date, `YYYY-MM-DD`. */
  date: string;
  created: number;
  edited: number;
}

/** Sparse per-day buckets (only active days) for an inclusive date window. */
export interface ActivityHeatmap {
  start_date: string;
  end_date: string;
  days: ActivityDay[];
  max_count: number;
  total_created: number;
  total_edited: number;
  document_count: number;
}

export type ThemeMode = "system" | "light" | "dark";

export type ActiveRoute =
  | { view: "stream"; focusId?: string }
  | { view: "page"; id: string }
  /** A Markdown file outside the workspace, edited in place (absolute path). */
  | { view: "external"; path: string };

/** Where a validated path opens (mirrors `quiet_core::OpenTarget`). */
export type OpenTarget =
  | { kind: "workspace"; path: string; record: DocumentRecord }
  | { kind: "external"; path: string };

/** Out-of-workspace Markdown file (mirrors `quiet_core::ExternalDocument`). */
export interface ExternalDocument {
  path: string;
  file_name: string;
  title: string;
  body_markdown: string;
  content_hash: string;
  modified_ms: number;
  char_count: number;
}

export interface PathCompletion {
  /** Replacement for the typed query (keeps `~/`, `./`). */
  display: string;
  path: string;
  is_dir: boolean;
}

export interface PathCompletionResponse {
  resolved: string;
  is_markdown_file: boolean;
  entries: PathCompletion[];
}

export type RecentViewKind = "page" | "stream" | "external";

/** Persisted recently viewed item (mirrors `quiet_core::RecentViewEntry`). */
export interface RecentViewEntry {
  key: string;
  kind: RecentViewKind;
  doc_id: string | null;
  path: string;
  title: string;
  viewed_ms: number;
  workspace_path: string;
}

export interface RecordRecentViewInput {
  key: string;
  kind: RecentViewKind;
  doc_id: string | null;
  path: string;
  title: string;
}

/** An external Markdown file pinned in sidebar Inbox (mirrors `quiet_core::FollowedExternalFile`). */
export interface FollowedExternalFile {
  path: string;
  title: string;
  added_ms: number;
}

export interface ReminderItem {
  doc_id: string;
  doc_title: string;
  doc_rel_path: string;
  doc_kind: DocumentKind;
  line_no: number;
  fire_at_ms: number;
  snippet: string;
  is_done: boolean;
  is_todo?: boolean;
}

/** System default Markdown app status (mirrors `default_handler::DefaultMarkdownStatus`). */
export interface DefaultMarkdownStatus {
  supported: boolean;
  is_default: boolean;
  current_handler: string | null;
  bundle_id: string;
  primary_uti: string;
}

export type MediaSyncPolicy = "eager" | "on_demand";

export interface S3SyncConfig {
  provider: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  force_path_style: boolean;
  access_key_id: string;
  secret_access_key: string;
  encryption_key: string | null;
  media_policy: MediaSyncPolicy;
  media_cache_max_bytes: number;
  device_name: string;
  device_id: string;
  enabled: boolean;
  poll_interval_secs: number;
}

export interface SyncConflict {
  rel_path: string;
  conflict_copy_path: string;
  remote_device: string;
  detected_ms: number;
}

export interface SyncOptions {
  dry_run?: boolean;
  compact?: boolean;
  pull_only?: boolean;
  push_only?: boolean;
}

export interface SyncReport {
  pulled_ops: number;
  pulled_files: number;
  pulled_deletes: number;
  pulled_assets: number;
  auto_merged: number;
  conflicts: SyncConflict[];
  pushed_files: number;
  pushed_deletes: number;
  pushed_assets: number;
  compacted: boolean;
  dry_run: boolean;
  elapsed_ms: number;
}

export interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  syncing?: boolean;
  provider: string | null;
  endpoint: string | null;
  bucket: string | null;
  encrypted: boolean;
  media_policy: MediaSyncPolicy;
  device_name: string | null;
  device_id: string | null;
  last_sync_ms: number | null;
  last_error: string | null;
  tracked_files: number;
  remote_assets: number;
  cached_assets: number;
  applied_ops: number;
  pending_local_changes: number;
  state_dir: string;
  recent_conflicts: SyncConflict[];
}

export interface SyncPairingPayload {
  uri: string;
  qr_svg: string;
  encrypted: boolean;
}

export interface SyncProgress {
  phase: string;
  done: number;
  total: number;
  bytes_done: number;
  bytes_total: number;
}

export type UpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "verifying"
  | "ready_to_restart"
  | "flushing"
  | "installing"
  | "error";

export interface UpdateStatus {
  current: string;
  latest?: string;
  available: boolean;
  state: UpdatePhase;
  progress: number;
  can_apply: boolean;
  release_url?: string;
  notes?: string;
  error?: string;
}

export interface UpdateHandoffPayload {
  schema_version: number;
  from_version: string;
  to_version: string;
  created_at_ms: number;
  ttl_ms: number;
  app_state: Record<string, unknown>;
}

/** One retained snapshot of a document body (low-frequency version history). */
export interface DocumentVersion {
  id: string;
  docId: string;
  savedMs: number;
  bytes: number;
  hash: string;
  bodyChars: number;
  preview: string;
}

/** Full parsed content of a retained snapshot for read-only preview. */
export interface DocumentVersionDetail {
  id: string;
  docId: string;
  savedMs: number;
  title: string;
  bodyMarkdown: string;
  bodyChars: number;
}

export interface AccountUser {
  id: string;
  email: string;
  handle: string;
  displayName: string;
  plan: string;
  isOwner: boolean;
  status: string;
}

export interface SessionInfo {
  id: string;
  appId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  appVersion: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface PendingDeviceFlow {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  qrSvg: string;
  expiresIn: number;
  interval: number;
  expiresAt: number;
}

export interface AccountStatus {
  configured: boolean;
  serverUrl: string;
  appId: string;
  namespace: string;
  signedIn: boolean;
  vaultUnlocked: boolean;
  vaultInitialized: boolean;
  syncPaused: boolean;
  includeSecrets: boolean;
  syncing: boolean;
  pendingSync: boolean;
  revision: number;
  secondaryRevisions: Record<string, number>;
  lastSyncAt: string;
  lastError: string;
  deviceId: string;
  deviceName: string;
  user: AccountUser | null;
  pendingDevice: PendingDeviceFlow | null;
  sessions: SessionInfo[];
}

export type AccountPrefsMap = Record<string, unknown>;
