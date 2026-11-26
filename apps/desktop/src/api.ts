import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  DocumentDetail,
  DocumentRecord,
  MonthBucket,
  PageTreeNode,
  ReviewMode,
  SearchResponse,
  StreamListOptions,
  StreamListResult,
  WorkspaceChangeEvent,
  WorkspaceInfoResponse,
  WorkspaceStats,
} from "./types";

export const api = {
  getWorkspaceInfo(): Promise<WorkspaceInfoResponse> {
    return invoke<WorkspaceInfoResponse>("get_workspace_info");
  },

  reportBenchMetrics(report: Record<string, unknown>): Promise<void> {
    return invoke<void>("report_bench_metrics", { report });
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

  addStreamEntry(content: string, tags: string[] = []): Promise<DocumentRecord> {
    return invoke<DocumentRecord>("add_stream_entry", { content, tags });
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

  onWorkspaceChanged(
    handler: (event: WorkspaceChangeEvent) => void
  ): Promise<UnlistenFn> {
    return listen<WorkspaceChangeEvent>("workspace-changed", (evt) => {
      handler(evt.payload);
    });
  },
};
