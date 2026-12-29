import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { PanelLeftOpen, Star } from "@quiet/editor-canvas/icons";
import { noteLinkId } from "@quiet/editor-canvas";
import type { CreatedSubpageResult, MentionPageItem } from "@quiet/editor-canvas";
import { api } from "./api";
import { CanvasBackButton } from "./components/CanvasBackButton";
import { DocumentView } from "./components/DocumentView";
import { ContextMenu } from "./components/ContextMenu";
import { ExternalFileView } from "./components/ExternalFileView";
import { FollowExternalMenu } from "./components/FollowExternalMenu";
import { PageOptionsMenu } from "./components/PageOptionsMenu";
import { PromoteModal } from "./components/PromoteModal";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { RecentHistoryMenu } from "./components/RecentHistoryMenu";
import { SearchModal } from "./components/SearchModal";
import { SettingsModal } from "./components/SettingsModal";
import { SidePeek } from "./components/SidePeek";
import { TabBar } from "./components/TabBar";
import { UpdatePill } from "./components/UpdatePill";
import {
  VersionHistoryModal,
  type VersionHistoryTarget,
} from "./components/VersionHistoryModal";
import {
  exportDocumentAsHtml,
  exportDocumentAsMarkdown,
  printDocument,
} from "./utils/exportDocument";
import { FlushRegistry, type QuietHandoffState } from "./state/updateHandoff";
import { useAutoUpdate } from "./state/useAutoUpdate";
import {
  INITIAL_PEEK,
  computePeekLayout,
  loadPeekWidth,
  peekReducer,
  savePeekWidth,
} from "./state/peek";
import {
  canNavigateBack,
  createHistory,
  currentHistoryRoute,
  previousHistoryRoute,
  pruneDeletedPagesFromHistory,
  pushHistory,
  stepHistoryBack,
  stepHistoryForward,
} from "./state/history";
import {
  closeTabInList,
  defaultTitleForRoute,
  findPageTitleInTree,
  openRouteInTabs,
  removeDeletedDocTabs,
  syncTabTitles,
  tabKeyForRoute,
  type WorkspaceTab,
} from "./state/tabs";
import { useElementWidth } from "./state/useElementWidth";
import { prefersReducedMotion } from "./state/motion";
import { Sidebar } from "./components/Sidebar";
import { StreamTimeline } from "./components/StreamTimeline";
import { runM2LiveVerification } from "./verifyM2";
import type {
  AccountStatus,
  ActiveRoute,
  DocumentDetail,
  DocumentRecord,
  ExternalDocument,
  FollowedExternalFile,
  MonthBucket,
  PageTreeNode,
  RecentViewEntry,
  RecordRecentViewInput,
  SearchResult,
  ThemeMode,
  WorkspaceChangeEvent,
} from "./types";
import { formatTimestamp, setActiveDateFormat } from "./utils/format";
import { ICON, ICON_STROKE } from "./ui/icons";
import {
  applyTypography,
  loadTypography,
  saveTypography,
  type TypographySettings,
} from "./settings/typography";
import {
  loadExternalPageDisplay,
  pageDisplayFromMeta,
  pageDisplayToFields,
  saveExternalPageDisplay,
  type PageDisplay,
} from "./settings/pageDisplay";
import { FeedNameContext, loadFeedName, saveFeedName } from "./settings/feedName";
import {
  DateFormatContext,
  loadDateFormat,
  saveDateFormat,
} from "./settings/dateFormat";
import {
  MetadataVisibilityContext,
  loadMetadataVisibility,
  saveMetadataVisibility,
  type MetadataVisibility,
} from "./settings/metadataVisibility";
import {
  loadLastStartupPage,
  loadStartupPage,
  pageExistsInTree,
  saveStartupPage,
  startupPageToRoute,
  type StartupPageSetting,
} from "./settings/startupPage";
import { loadTabsEnabled, saveTabsEnabled } from "./settings/tabs";
import {
  HideMarkdownTitleContext,
  loadHideMarkdownTitle,
  saveHideMarkdownTitle,
} from "./settings/markdownTitle";
import {
  loadUploadOriginalImages,
  saveUploadOriginalImages,
} from "./settings/uploadOriginal";
import {
  ShowSubpagesContext,
  loadShowSubpages,
  saveShowSubpages,
} from "./settings/showSubpages";
import {
  ShowLinkedReferencesContext,
  loadShowLinkedReferences,
  saveShowLinkedReferences,
} from "./settings/showLinkedReferences";
import {
  applyDocumentLanguage,
  loadLanguagePreference,
  resolveLocale,
  saveLanguagePreference,
  type LanguagePreference,
} from "./settings/language";
import { I18nProvider, getMessages } from "./i18n";
import { loadViewMode, type ListViewMode } from "./utils/viewMode";

const FIRST_PAINT_STREAM_LIMIT = 60;
const PAGE_STREAM_LIMIT = 500;
const THEME_STORAGE_KEY = "quiet.theme";

function loadSavedTheme(): ThemeMode {
  const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === "light" || saved === "dark" || saved === "system") {
    return saved;
  }
  return "system";
}

function resolveRelativeWorkspacePath(currentRelPath: string, rawHref: string): string {
  const withoutHash = rawHref.split("#")[0].split("?")[0].trim();
  let decoded = withoutHash;
  try {
    decoded = decodeURIComponent(withoutHash);
  } catch {
    // Keep raw path if percent-encoding is malformed.
  }
  const clean = decoded.replace(/^\/+/, "");
  if (clean.startsWith("pages/") || clean.startsWith("thread/")) {
    return clean;
  }
  const baseParts = currentRelPath.split("/").slice(0, -1);
  for (const part of clean.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
}

function findPageInTreeByHref(tree: PageTreeNode[], resolvedRel: string, rawHref: string): PageTreeNode | null {
  const norm = resolvedRel.toLowerCase();
  const baseStem = rawHref
    .split("#")[0]
    .split("?")[0]
    .split("/")
    .pop()
    ?.replace(/\.(md|markdown)$/i, "")
    .toLowerCase();

  let fallback: PageTreeNode | null = null;
  const walk = (nodes: PageTreeNode[]): PageTreeNode | null => {
    for (const node of nodes) {
      if (node.rel_path.toLowerCase() === norm) return node;
      if (!fallback && baseStem) {
        const nodeStem = node.rel_path
          .split("/")
          .pop()
          ?.replace(/\.md$/i, "")
          .toLowerCase();
        if (node.title.toLowerCase() === baseStem || nodeStem === baseStem) {
          fallback = node;
        }
      }
      const found = walk(node.children);
      if (found) return found;
    }
    return null;
  };
  return walk(tree) ?? fallback;
}

function countTreeDescendants(node: PageTreeNode): number {
  return node.children.reduce((acc, c) => acc + 1 + countTreeDescendants(c), 0);
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(loadSavedTheme);
  const [language, setLanguage] = useState<LanguagePreference>(loadLanguagePreference);
  const locale = resolveLocale(language);
  const t = useMemo(() => getMessages(locale), [locale]);
  const tRef = useRef(t);
  tRef.current = t;
  const [typography, setTypography] = useState<TypographySettings>(loadTypography);
  const [feedName, setFeedName] = useState<string>(loadFeedName);
  const [dateFormat, setDateFormat] = useState<string>(() => {
    const initial = loadDateFormat();
    setActiveDateFormat(initial);
    return initial;
  });
  const [metadataVisibility, setMetadataVisibility] = useState<MetadataVisibility>(
    loadMetadataVisibility
  );
  const [tabsEnabled, setTabsEnabled] = useState<boolean>(loadTabsEnabled);
  const [hideMarkdownTitle, setHideMarkdownTitle] = useState<boolean>(loadHideMarkdownTitle);
  const [uploadOriginalImages, setUploadOriginalImages] = useState<boolean>(
    loadUploadOriginalImages
  );
  const [showSubpages, setShowSubpages] = useState<boolean>(loadShowSubpages);
  const [showLinkedReferences, setShowLinkedReferences] = useState<boolean>(
    loadShowLinkedReferences
  );
  const [startupPage, setStartupPage] = useState<StartupPageSetting>(loadLastStartupPage);
  const [streamViewMode, setStreamViewMode] = useState<ListViewMode>(() => loadViewMode("stream"));
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    title: string;
    descendantCount: number;
  } | null>(null);
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [sidebarWidth, setSidebarWidth] = useState(230);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarPeeking, setSidebarPeeking] = useState(false);
  const [restoredHandoff, setRestoredHandoff] = useState<QuietHandoffState | null>(null);
  const sidebarExpandedIdsRef = useRef<Record<string, boolean>>({});
  const flushRegistry = useMemo(() => new FlushRegistry(), []);

  // Navigation history stack (back button / Cmd+[ / Cmd+]) initialized from last saved startup page
  const initialRouteRef = useRef<ActiveRoute | null>(null);
  if (initialRouteRef.current === null) {
    initialRouteRef.current = startupPageToRoute(startupPage);
  }
  const [navHistory, setNavHistory] = useState(() => createHistory(initialRouteRef.current!));
  const activeRoute = currentHistoryRoute(navHistory);
  const canGoBack = canNavigateBack(navHistory);
  const prevRoute = previousHistoryRoute(navHistory);

  // Multi-tab strip state (active when Settings → Workspace → Open files in tabs is on)
  const [tabs, setTabs] = useState<WorkspaceTab[]>(() => {
    const r = initialRouteRef.current!;
    return [
      {
        key: tabKeyForRoute(r),
        route: r,
        title: r.view === "stream" ? feedName : "Untitled",
      },
    ];
  });
  const [activeTabKey, setActiveTabKey] = useState<string>(() =>
    tabKeyForRoute(initialRouteRef.current!)
  );
  const hasUserNavigatedRef = useRef(false);
  const startupAppliedForWorkspaceRef = useRef<string | null>(null);

  // Hoisted page display state so the titlebar "⋯" menu updates DocumentView & ExternalFileView instantly
  const [pendingPrimaryDisplay, setPendingPrimaryDisplay] = useState<{
    id: string;
    display: PageDisplay;
  } | null>(null);
  const [externalDisplay, setExternalDisplay] = useState<PageDisplay>(() =>
    loadExternalPageDisplay("")
  );

  // Workspace data
  const [workspacePath, setWorkspacePath] = useState("");
  const [streamItems, setStreamItems] = useState<DocumentRecord[]>([]);
  const [streamTotal, setStreamTotal] = useState(0);
  const [streamHasMore, setStreamHasMore] = useState(false);
  const [streamMonths, setStreamMonths] = useState<MonthBucket[]>([]);
  const [pageTree, setPageTree] = useState<PageTreeNode[]>([]);
  // Each page-tree fetch takes a ticket before it starts and may only write if no
  // newer fetch began since. Otherwise a refresh that left before a favorite,
  // move or create lands afterwards and briefly puts the old tree back.
  const pageTreeSeqRef = useRef(0);
  const pageTreeWriter = useCallback(() => {
    const ticket = ++pageTreeSeqRef.current;
    return (tree: PageTreeNode[]) => {
      if (ticket === pageTreeSeqRef.current) setPageTree(tree);
    };
  }, []);
  const refreshSeqRef = useRef(0);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [followedFiles, setFollowedFiles] = useState<FollowedExternalFile[]>([]);
  const [recentViews, setRecentViews] = useState<RecentViewEntry[]>([]);
  const [dropHover, setDropHover] = useState(false);
  const [activeDoc, setActiveDoc] = useState<DocumentDetail | null>(null);
  const [docLoading, setDocLoading] = useState(false);

  // Side peek: right-side slide-in detail panel (replaces the M2 Split Reference
  // Pane; DESIGN.md §7.2, docs/DECISIONS.md §8).
  const [peek, dispatchPeek] = useReducer(peekReducer, INITIAL_PEEK);
  const peekDocId = peek.docId;
  const [peekDoc, setPeekDoc] = useState<DocumentDetail | null>(null);
  const [peekLoading, setPeekLoading] = useState(false);
  const [customPeekWidth, setCustomPeekWidth] = useState<number | null>(loadPeekWidth);
  const panesRef = useRef<HTMLDivElement>(null);
  const panesWidth = useElementWidth(panesRef);
  const primaryDisplay: PageDisplay | null =
    activeRoute.view === "page" && activeDoc
      ? pendingPrimaryDisplay?.id === activeDoc.record.id
        ? pendingPrimaryDisplay.display
        : pageDisplayFromMeta(activeDoc.record.meta_json)
      : null;

  const primaryMeasure = (() => {
    if (activeRoute.view === "stream") {
      return streamViewMode === "grid" ? 1040 : 680;
    }
    if (activeRoute.view === "page" && primaryDisplay) {
      if (primaryDisplay.width === "full") return Number.POSITIVE_INFINITY;
      if (primaryDisplay.width === "wide") return 960;
    }
    if (activeRoute.view === "external") {
      if (externalDisplay.width === "full") return Number.POSITIVE_INFINITY;
      if (externalDisplay.width === "wide") return 960;
    }
    return 680;
  })();
  const peekLayout = computePeekLayout(panesWidth, primaryMeasure, customPeekWidth);
  const handleResizePeekWidth = useCallback((nextWidth: number) => {
    const rounded = Math.round(nextWidth);
    setCustomPeekWidth(rounded);
    savePeekWidth(rounded);
  }, []);
  const handleResetPeekWidth = useCallback(() => {
    setCustomPeekWidth(null);
    savePeekWidth(null);
  }, []);
  const openPeek = useCallback(
    (id: string) => {
      // Never mount two editable DocumentView instances for the same document at once.
      if (activeRoute.view === "page" && activeRoute.id === id) {
        dispatchPeek({ type: "close" });
        return;
      }
      dispatchPeek({ type: "open", docId: id });
    },
    [activeRoute]
  );
  const closePeek = useCallback(() => dispatchPeek({ type: "close" }), []);

  // Selected stream entry for Cmd+Shift+P promotion
  const [selectedStreamEntry, setSelectedStreamEntry] = useState<DocumentRecord | null>(
    null
  );

  // Modals & triggers
  const [searchOpen, setSearchOpen] = useState(false);
  const [captureModalOpen, setCaptureModalOpen] = useState(false);
  const [promoteModalOpen, setPromoteModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [versionHistoryTarget, setVersionHistoryTarget] = useState<VersionHistoryTarget | null>(
    null
  );
  const [inlineCaptureTrigger, setInlineCaptureTrigger] = useState(0);
  const [accountStatus, setAccountStatus] = useState<AccountStatus | null>(null);
  const [syncRefreshNonce, setSyncRefreshNonce] = useState(0);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  const loadingMoreRef = useRef(false);
  const benchRanRef = useRef(false);
  const verifyRanRef = useRef(false);
  const windowShownRef = useRef(false);
  const lastStorageRevRef = useRef<number | null>(null);
  const prefsMountSkipRef = useRef(true);
  const suppressNextPrefsPushRef = useRef(false);
  const prefsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const portablePrefsRef = useRef({
    theme,
    language,
    typography,
    feedName,
    dateFormat,
    metadataVisibility,
    showSubpages,
    showLinkedReferences,
    uploadOriginalImages,
    tabsEnabled,
    hideMarkdownTitle,
  });
  portablePrefsRef.current = {
    theme,
    language,
    typography,
    feedName,
    dateFormat,
    metadataVisibility,
    showSubpages,
    showLinkedReferences,
    uploadOriginalImages,
    tabsEnabled,
    hideMarkdownTitle,
  };
  const activeDocRef = useRef<DocumentDetail | null>(null);
  activeDocRef.current = activeDoc;
  const peekDocRef = useRef<DocumentDetail | null>(null);
  peekDocRef.current = peekDoc;
  const feedNameRef = useRef(feedName);
  feedNameRef.current = feedName;

  const handleAccountStatusUpdate = useCallback((next: AccountStatus) => {
    setAccountStatus(next);
    const nextStorageRev = next.secondaryRevisions?.["storage/default"] ?? 0;
    if (lastStorageRevRef.current === null) {
      lastStorageRevRef.current = nextStorageRev;
    } else if (nextStorageRev !== lastStorageRevRef.current && nextStorageRev > 0) {
      lastStorageRevRef.current = nextStorageRev;
      setSyncRefreshNonce((n) => n + 1);
    }
  }, []);

  const applySyncedPrefs = useCallback((raw: Record<string, unknown> | null | undefined) => {
    if (!raw || typeof raw !== "object") return;
    const cur = portablePrefsRef.current;
    let changed = false;

    if (
      (raw.theme === "system" || raw.theme === "light" || raw.theme === "dark") &&
      raw.theme !== cur.theme
    ) {
      changed = true;
      setTheme(raw.theme);
    }
    if (
      (raw.language === "system" || raw.language === "en" || raw.language === "zh") &&
      raw.language !== cur.language
    ) {
      changed = true;
      setLanguage(raw.language);
    }
    if (raw.typography && typeof raw.typography === "object") {
      const nextTypo = raw.typography as Partial<TypographySettings>;
      const merged: TypographySettings = {
        ...cur.typography,
        ...(typeof nextTypo.uiFont === "string" ? { uiFont: nextTypo.uiFont } : {}),
        ...(typeof nextTypo.contentFont === "string" ? { contentFont: nextTypo.contentFont } : {}),
        ...(typeof nextTypo.contentSize === "number" ? { contentSize: nextTypo.contentSize } : {}),
        ...(typeof nextTypo.contentLeading === "number"
          ? { contentLeading: nextTypo.contentLeading }
          : {}),
      };
      if (JSON.stringify(merged) !== JSON.stringify(cur.typography)) {
        changed = true;
        setTypography(merged);
      }
    }
    if (typeof raw.feedName === "string" && raw.feedName && raw.feedName !== cur.feedName) {
      changed = true;
      setFeedName(raw.feedName);
    }
    if (typeof raw.dateFormat === "string" && raw.dateFormat && raw.dateFormat !== cur.dateFormat) {
      changed = true;
      setDateFormat(raw.dateFormat);
    }
    if (raw.metadataVisibility && typeof raw.metadataVisibility === "object") {
      const nextMeta = { ...cur.metadataVisibility, ...(raw.metadataVisibility as Partial<MetadataVisibility>) };
      if (JSON.stringify(nextMeta) !== JSON.stringify(cur.metadataVisibility)) {
        changed = true;
        setMetadataVisibility(nextMeta);
      }
    }
    if (typeof raw.showSubpages === "boolean" && raw.showSubpages !== cur.showSubpages) {
      changed = true;
      setShowSubpages(raw.showSubpages);
    }
    if (
      typeof raw.showLinkedReferences === "boolean" &&
      raw.showLinkedReferences !== cur.showLinkedReferences
    ) {
      changed = true;
      setShowLinkedReferences(raw.showLinkedReferences);
    }
    if (
      typeof raw.uploadOriginalImages === "boolean" &&
      raw.uploadOriginalImages !== cur.uploadOriginalImages
    ) {
      changed = true;
      setUploadOriginalImages(raw.uploadOriginalImages);
    }
    if (typeof raw.tabsEnabled === "boolean" && raw.tabsEnabled !== cur.tabsEnabled) {
      changed = true;
      setTabsEnabled(raw.tabsEnabled);
    }
    if (
      typeof raw.hideMarkdownTitle === "boolean" &&
      raw.hideMarkdownTitle !== cur.hideMarkdownTitle
    ) {
      changed = true;
      setHideMarkdownTitle(raw.hideMarkdownTitle);
    }

    if (changed) {
      suppressNextPrefsPushRef.current = true;
    }
  }, []);

  // Sync theme attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // Persist interface language and sync <html lang="...">
  useEffect(() => {
    saveLanguagePreference(language);
    applyDocumentLanguage(resolveLocale(language));
  }, [language]);

  // Apply typography CSS variables live and persist them (Settings → Typography).
  useEffect(() => {
    applyTypography(typography);
    saveTypography(typography);
  }, [typography]);

  // Persist the feed display name (Settings → Appearance); components read it from context.
  useEffect(() => {
    saveFeedName(feedName);
  }, [feedName]);

  // Persist date/time format pattern and sync module fallback.
  useEffect(() => {
    setActiveDateFormat(dateFormat);
    saveDateFormat(dateFormat);
  }, [dateFormat]);

  // Persist global metadata visibility (Settings → Metadata and Threads header menu).
  useEffect(() => {
    saveMetadataVisibility(metadataVisibility);
  }, [metadataVisibility]);

  // Persist multi-tab mode toggle (Settings → Workspace).
  useEffect(() => {
    saveTabsEnabled(tabsEnabled);
  }, [tabsEnabled]);

  // Persist hide leading Markdown title toggle (Settings → Appearance).
  useEffect(() => {
    saveHideMarkdownTitle(hideMarkdownTitle);
  }, [hideMarkdownTitle]);

  useEffect(() => {
    saveUploadOriginalImages(uploadOriginalImages);
  }, [uploadOriginalImages]);

  useEffect(() => {
    saveShowSubpages(showSubpages);
  }, [showSubpages]);

  useEffect(() => {
    saveShowLinkedReferences(showLinkedReferences);
  }, [showLinkedReferences]);

  // Hydrate Songjian ID account status and synced preferences, and stay in sync on remote updates.
  useEffect(() => {
    let active = true;
    let unlistenStatus: (() => void) | undefined;
    let unlistenPrefs: (() => void) | undefined;

    if (typeof api.accountStatus === "function") {
      api
        .accountStatus()
        .then((st) => {
          if (active) handleAccountStatusUpdate(st);
        })
        .catch(() => {});
    }
    if (typeof api.accountGetSyncedPrefs === "function") {
      api
        .accountGetSyncedPrefs()
        .then((prefs) => {
          if (active) applySyncedPrefs(prefs);
        })
        .catch(() => {});
    }
    if (typeof api.onAccountStatusChanged === "function") {
      api
        .onAccountStatusChanged((st) => {
          if (active) handleAccountStatusUpdate(st);
        })
        .then((fn) => {
          if (active) unlistenStatus = fn;
          else fn();
        })
        .catch(() => {});
    }
    if (typeof api.onAccountPrefsUpdated === "function") {
      api
        .onAccountPrefsUpdated((prefs) => {
          if (active) applySyncedPrefs(prefs);
        })
        .then((fn) => {
          if (active) unlistenPrefs = fn;
          else fn();
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      unlistenStatus?.();
      unlistenPrefs?.();
    };
  }, [applySyncedPrefs, handleAccountStatusUpdate]);

  // Push local portable preference changes after mount (skipping initial render & remote applies).
  useEffect(() => {
    if (prefsMountSkipRef.current) {
      prefsMountSkipRef.current = false;
      return;
    }
    if (suppressNextPrefsPushRef.current) {
      suppressNextPrefsPushRef.current = false;
      return;
    }
    if (typeof api.accountSaveLocalPrefs !== "function") return;
    if (prefsPushTimerRef.current) clearTimeout(prefsPushTimerRef.current);
    const patch = {
      theme,
      language,
      typography,
      feedName,
      dateFormat,
      metadataVisibility,
      showSubpages,
      showLinkedReferences,
      uploadOriginalImages,
      tabsEnabled,
      hideMarkdownTitle,
    };
    prefsPushTimerRef.current = setTimeout(() => {
      void api.accountSaveLocalPrefs(patch).catch(() => {});
    }, 350);
    return () => {
      if (prefsPushTimerRef.current) clearTimeout(prefsPushTimerRef.current);
    };
  }, [
    theme,
    language,
    typography,
    feedName,
    dateFormat,
    metadataVisibility,
    showSubpages,
    showLinkedReferences,
    uploadOriginalImages,
    tabsEnabled,
    hideMarkdownTitle,
  ]);

  // Keep external file display options synced with the active external path.
  useEffect(() => {
    if (activeRoute.view === "external") {
      setExternalDisplay(loadExternalPageDisplay(activeRoute.path));
    }
  }, [activeRoute]);

  // Keep open tab labels synced with renamed pages and feed display name.
  useEffect(() => {
    setTabs((prev) => syncTabTitles(prev, feedName, pageTree, activeDoc));
  }, [activeDoc, feedName, pageTree]);

  const handleChangeTabsEnabled = useCallback(
    (enabled: boolean) => {
      setTabsEnabled(enabled);
      if (enabled) {
        const key = tabKeyForRoute(activeRoute);
        const title = defaultTitleForRoute(activeRoute, feedName, pageTree, activeDoc);
        setTabs([{ key, route: activeRoute, title }]);
        setActiveTabKey(key);
      }
    },
    [activeDoc, activeRoute, feedName, pageTree]
  );

  const handleChangeStartupPage = useCallback(
    (next: StartupPageSetting) => {
      setStartupPage(next);
      saveStartupPage(workspacePath, next);
    },
    [workspacePath]
  );

  const refreshWorkspace = useCallback(async () => {
    const refreshSeq = ++refreshSeqRef.current;
    const writeTree = pageTreeWriter();
    // Phase 1: minimal payload for instant first screen.
    const [info, streamRes, monthsRes, treeRes, recentRes, followedRes, tagsRes] = await Promise.all([
      api.getWorkspaceInfo(),
      api.listStream({ limit: FIRST_PAINT_STREAM_LIMIT, offset: 0 }),
      api.getStreamMonths(),
      api.getPageTree(),
      api.listRecentViews().catch(() => [] as RecentViewEntry[]),
      api.listFollowedFiles().catch(() => [] as FollowedExternalFile[]),
      api.listTags().catch(() => [] as string[]),
    ]);
    // A newer refresh (e.g. the next workspace-changed event) supersedes this one.
    if (refreshSeq !== refreshSeqRef.current) return;
    setWorkspacePath(info.stats.workspace_path);
    setStreamItems(streamRes.items);
    setStreamTotal(streamRes.total);
    setStreamHasMore(streamRes.has_more);
    setStreamMonths(monthsRes);
    writeTree(treeRes);
    setAvailableTags(tagsRes);
    setRecentViews(recentRes);
    setFollowedFiles(followedRes);

    // Apply this workspace's startup home view once on launch (or workspace switch),
    // unless benchmark/verify harness or an explicit user navigation is already active.
    const wsPath = info.stats.workspace_path;
    if (startupAppliedForWorkspaceRef.current !== wsPath) {
      startupAppliedForWorkspaceRef.current = wsPath;
      const savedStartup = loadStartupPage(wsPath);
      const validStartup: StartupPageSetting =
        savedStartup.kind === "page" && pageExistsInTree(treeRes, savedStartup.id)
          ? savedStartup
          : { kind: "stream" };
      setStartupPage(validStartup);
      saveStartupPage(wsPath, validStartup);

      if (!info.bench_mode && !info.verify_mode && !hasUserNavigatedRef.current) {
        const targetRoute = startupPageToRoute(validStartup);
        const targetKey = tabKeyForRoute(targetRoute);
        const targetTitle = defaultTitleForRoute(targetRoute, feedNameRef.current, treeRes);
        setNavHistory(createHistory(targetRoute));
        setTabs([{ key: targetKey, route: targetRoute, title: targetTitle }]);
        setActiveTabKey(targetKey);
      }
    }

    // Phase 2: hydrate remaining stream metadata asynchronously after first paint.
    const hydrateRest = async () => {
      if (!streamRes.has_more) return;
      const rest = await api.listStream({
        limit: 1500,
        offset: streamRes.items.length,
      });
      if (refreshSeq !== refreshSeqRef.current) return;
      setStreamItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const extra = rest.items.filter((item) => !seen.has(item.id));
        return [...prev, ...extra];
      });
      setStreamTotal(rest.total);
      setStreamHasMore(rest.has_more);
    };

    // Optional automated macOS desktop benchmark harness (active only when QUIET_BENCH_REPORT is set).
    if (info.bench_mode && !benchRanRef.current) {
      benchRanRef.current = true;
      const afterDataMs = performance.now();
      const yieldTick = () =>
        new Promise<void>((resolve) => {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => resolve();
          ch.port2.postMessage(null);
        });

      void (async () => {
        try {
          await yieldTick();
          const firstPaintDeltaMs = performance.now() - afterDataMs;
          const coldStartTotalMs = info.startup_ms + firstPaintDeltaMs;

          await hydrateRest();
          await yieldTick();

          const scroller = document.querySelector<HTMLElement>(".canvas-scroll");
          const jsWorkTimes: number[] = [];
          let domCountDuringScroll = 0;
          if (scroller) {
            const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
            for (let step = 1; step <= 100; step += 1) {
              const workStart = performance.now();
              scroller.scrollTop = (maxScroll * step) / 100;
              void scroller.scrollHeight;
              jsWorkTimes.push(performance.now() - workStart);
              await yieldTick();
              if (step === 50) {
                domCountDuringScroll = document.querySelectorAll(".stream-entry").length;
              }
            }
          }

          jsWorkTimes.sort((a, b) => a - b);
          const avgJsWork =
            jsWorkTimes.reduce((acc, v) => acc + v, 0) / Math.max(1, jsWorkTimes.length);
          const p50JsWork = jsWorkTimes[Math.floor(jsWorkTimes.length * 0.5)] ?? 0;
          const p95JsWork = jsWorkTimes[Math.floor(jsWorkTimes.length * 0.95)] ?? 0;
          const maxJsWork = jsWorkTimes[jsWorkTimes.length - 1] ?? 0;

          const queries = ["影", "食之", "guancezhan", "rish", "rszy", "tauri"];
          const searches: Record<string, { hits: number; rust_ms: number; ipc_ms: number }> = {};
          for (const q of queries) {
            const t0 = performance.now();
            const res = await api.searchDocuments(q, 30);
            const ipcMs = performance.now() - t0;
            searches[q] = {
              hits: res.results.length,
              rust_ms: Number(res.elapsed_ms.toFixed(3)),
              ipc_ms: Number(ipcMs.toFixed(3)),
            };
          }

          await api.reportBenchMetrics({
            workspace_path: info.stats.workspace_path,
            stream_count: info.stats.stream_count,
            page_count: info.stats.page_count,
            cold_start_rust_to_ipc_ms: Number(info.startup_ms.toFixed(2)),
            cold_start_total_first_paint_ms: Number(coldStartTotalMs.toFixed(2)),
            scroll_steps: jsWorkTimes.length,
            scroll_main_thread_p50_ms: Number(p50JsWork.toFixed(3)),
            scroll_main_thread_avg_ms: Number(avgJsWork.toFixed(3)),
            scroll_main_thread_p95_ms: Number(p95JsWork.toFixed(3)),
            scroll_main_thread_max_ms: Number(maxJsWork.toFixed(3)),
            rendered_dom_entries_mid_scroll: domCountDuringScroll,
            searches,
          });
        } catch (err) {
          await api.reportBenchMetrics({ error: String(err) });
        }
      })();
    } else {
      void hydrateRest();
      if (info.verify_mode && !verifyRanRef.current) {
        verifyRanRef.current = true;
        void runM2LiveVerification({
          setTheme,
          setSearchOpen,
          navigate: (route) => {
            setNavHistory((prev) => pushHistory(prev, route));
          },
          openSplit: (id) => (id ? openPeek(id) : closePeek()),
        });
      }
    }
  }, []);

  const revealMainWindow = useCallback(() => {
    if (windowShownRef.current) return;
    windowShownRef.current = true;
    // Wait two animation frames so React state + themed CSS are painted before revealing.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        void api.showMainWindow?.().catch(() => {});
      });
    });
  }, []);

  // Initial cold-start load (purely async IPC, zero main-thread blocking).
  useEffect(() => {
    const fallbackTimer = window.setTimeout(revealMainWindow, 260);
    refreshWorkspace()
      .catch((err) => {
        console.error("Failed to refresh workspace:", err);
        void api.reportBenchMetrics({ error: String(err) }).catch(() => {});
      })
      .finally(() => {
        window.clearTimeout(fallbackTimer);
        revealMainWindow();
      });
    return () => window.clearTimeout(fallbackTimer);
  }, [refreshWorkspace, revealMainWindow]);

  // Listen to Rust file-watcher external updates (live CLI-to-editor closed loop).
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;
    api
      .onWorkspaceChanged((evt: WorkspaceChangeEvent) => {
        if (!active) return;
        void refreshWorkspace();

        const isFullSync =
          evt.changed_paths.length === 0 && evt.removed_paths.length === 0;

        // Live-reload open primary page if updated externally (EditorCanvas IME/view merge protects active edits).
        const curPrimary = activeDocRef.current;
        if (
          curPrimary &&
          (isFullSync || evt.changed_paths.includes(curPrimary.record.rel_path))
        ) {
          const expectedPrimaryId = curPrimary.record.id;
          api
            .readDocument(expectedPrimaryId)
            .then((fresh) => {
              if (active && activeDocRef.current?.record.id === expectedPrimaryId) {
                setActiveDoc(fresh);
              }
            })
            .catch(() => {});
        }

        // Live-reload the side peek document if updated externally.
        const curSplit = peekDocRef.current;
        if (
          curSplit &&
          (isFullSync || evt.changed_paths.includes(curSplit.record.rel_path))
        ) {
          const expectedPeekId = curSplit.record.id;
          api
            .readDocument(expectedPeekId)
            .then((fresh) => {
              if (active && peekDocRef.current?.record.id === expectedPeekId) {
                setPeekDoc(fresh);
              }
            })
            .catch(() => {});
        }
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [closePeek, openPeek, refreshWorkspace]);

  const recordView = useCallback((input: RecordRecentViewInput) => {
    api
      .recordRecentView(input)
      .then((updated) => setRecentViews(updated))
      .catch(() => {});
  }, []);

  // Load selected structured page on demand.
  useEffect(() => {
    if (activeRoute.view !== "page") {
      return;
    }
    let cancelled = false;
    setDocLoading(true);
    api
      .readDocument(activeRoute.id)
      .then((detail) => {
        if (!cancelled) {
          setActiveDoc(detail);
          recordView({
            key: detail.record.id,
            kind: detail.record.kind,
            doc_id: detail.record.id,
            path: detail.record.rel_path,
            title:
              detail.record.title ||
              (detail.record.kind === "stream"
                ? formatTimestamp(detail.record.created_ms)
                : "Untitled"),
          });
        }
      })
      .finally(() => {
        if (!cancelled) setDocLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRoute, recordView]);

  // Load the side peek document on demand (kept while the panel slides out).
  useEffect(() => {
    if (!peekDocId) {
      setPeekDoc(null);
      return;
    }
    let cancelled = false;
    setPeekLoading(true);
    api
      .readDocument(peekDocId)
      .then((detail) => {
        if (!cancelled) {
          setPeekDoc(detail);
          recordView({
            key: detail.record.id,
            kind: detail.record.kind,
            doc_id: detail.record.id,
            path: detail.record.rel_path,
            title:
              detail.record.title ||
              (detail.record.kind === "stream"
                ? formatTimestamp(detail.record.created_ms)
                : "Untitled"),
          });
        }
      })
      .finally(() => {
        if (!cancelled) setPeekLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [peekDocId, recordView]);

  const buildHomeTab = useCallback((): WorkspaceTab => {
    const validStartup: StartupPageSetting =
      startupPage.kind === "page" && pageExistsInTree(pageTree, startupPage.id)
        ? startupPage
        : { kind: "stream" };
    const route = startupPageToRoute(validStartup);
    return {
      key: tabKeyForRoute(route),
      route,
      title: defaultTitleForRoute(route, feedName, pageTree, activeDoc),
    };
  }, [activeDoc, feedName, pageTree, startupPage]);

  const navigate = useCallback(
    (next: ActiveRoute) => {
      hasUserNavigatedRef.current = true;
      setNavHistory((prev) => pushHistory(prev, next));
      setSidebarPeeking(false);
      // Close SidePeek if the primary pane is navigating to the same document so
      // two editable editors never compete on one file.
      if (next.view === "page" && peekDocId === next.id) {
        dispatchPeek({ type: "close" });
      }
      const title = defaultTitleForRoute(next, feedName, pageTree, activeDoc);
      if (tabsEnabled) {
        setTabs((prev) => {
          const res = openRouteInTabs(prev, next, title);
          setActiveTabKey(res.activeKey);
          return res.tabs;
        });
      } else {
        const key = tabKeyForRoute(next);
        setTabs([{ key, route: next, title }]);
        setActiveTabKey(key);
      }
    },
    [activeDoc, feedName, pageTree, peekDocId, tabsEnabled]
  );

  const handleSelectTab = useCallback(
    (key: string) => {
      const target = tabs.find((t) => t.key === key);
      if (!target) return;
      hasUserNavigatedRef.current = true;
      setActiveTabKey(key);
      setNavHistory((prev) => pushHistory(prev, target.route));
      setSidebarPeeking(false);
    },
    [tabs]
  );

  const handleCloseTab = useCallback(
    (key: string) => {
      const fallback = buildHomeTab();
      const res = closeTabInList(tabs, activeTabKey, key, fallback);
      setTabs(res.tabs);
      setActiveTabKey(res.activeKey);
      if (res.activeKey !== activeTabKey || tabKeyForRoute(activeRoute) !== res.activeKey) {
        hasUserNavigatedRef.current = true;
        setNavHistory((prev) => pushHistory(prev, res.activeRoute));
      }
    },
    [activeRoute, activeTabKey, buildHomeTab, tabs]
  );

  const syncTabForHistoryRoute = useCallback(
    (nextRoute: ActiveRoute) => {
      const key = tabKeyForRoute(nextRoute);
      if (tabsEnabled) {
        const title = defaultTitleForRoute(nextRoute, feedName, pageTree, activeDoc);
        setTabs((prev) => {
          const res = openRouteInTabs(prev, nextRoute, title);
          setActiveTabKey(res.activeKey);
          return res.tabs;
        });
      } else {
        setActiveTabKey(key);
      }
    },
    [activeDoc, feedName, pageTree, tabsEnabled]
  );

  const navigateBack = useCallback(() => {
    const next = stepHistoryBack(navHistory);
    if (next === navHistory) return;
    setNavHistory(next);
    setSidebarPeeking(false);
    syncTabForHistoryRoute(currentHistoryRoute(next));
  }, [navHistory, syncTabForHistoryRoute]);

  const navigateForward = useCallback(() => {
    const next = stepHistoryForward(navHistory);
    if (next === navHistory) return;
    setNavHistory(next);
    setSidebarPeeking(false);
    syncTabForHistoryRoute(currentHistoryRoute(next));
  }, [navHistory, syncTabForHistoryRoute]);

  const openPage = useCallback(
    (id: string, openInPeek = false) => {
      if (openInPeek) {
        openPeek(id);
        setSidebarPeeking(false);
      } else {
        navigate({ view: "page", id });
      }
    },
    [navigate, openPeek]
  );

  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

  const captureRootHandoff = useCallback((): Record<string, unknown> => {
    return {
      workspacePath,
      activeRoute,
      navHistory,
      tabs,
      activeTabKey,
      peekDocId: peek.phase === "open" ? peekDocId : null,
      sidebarWidth,
      sidebarCollapsed,
      sidebarExpandedIds: sidebarExpandedIdsRef.current,
    } satisfies QuietHandoffState;
  }, [
    activeRoute,
    activeTabKey,
    navHistory,
    peek.phase,
    peekDocId,
    sidebarCollapsed,
    sidebarWidth,
    tabs,
    workspacePath,
  ]);

  const {
    status: updateStatus,
    triggerUpdate: handleActivateUpdate,
    checkNow: handleCheckForUpdates,
  } = useAutoUpdate({
    registry: flushRegistry,
    captureRootState: captureRootHandoff,
    onToast: showToast,
  });

  // Consume one-shot update-handoff.json before startupPage overrides route.
  const handoffCheckedRef = useRef(false);
  useEffect(() => {
    if (handoffCheckedRef.current || typeof api.updaterTakeHandoff !== "function") return;
    handoffCheckedRef.current = true;
    api
      .updaterTakeHandoff()
      .then((handoff) => {
        if (!handoff || !handoff.app_state) return;
        const st = handoff.app_state as QuietHandoffState;
        hasUserNavigatedRef.current = true;
        if (typeof st.sidebarWidth === "number" && st.sidebarWidth >= 180) {
          setSidebarWidth(st.sidebarWidth);
        }
        if (typeof st.sidebarCollapsed === "boolean") {
          setSidebarCollapsed(st.sidebarCollapsed);
        }
        if (st.navHistory && Array.isArray(st.navHistory.entries) && st.navHistory.entries.length > 0) {
          setNavHistory(st.navHistory);
        } else if (st.activeRoute) {
          setNavHistory(createHistory(st.activeRoute));
        }
        if (Array.isArray(st.tabs) && st.tabs.length > 0) {
          setTabs(st.tabs);
          if (st.activeTabKey) setActiveTabKey(st.activeTabKey);
        }
        if (st.peekDocId) {
          openPeek(st.peekDocId);
        }
        if (st.quickCaptureDraft?.open) {
          setCaptureModalOpen(true);
        }
        setRestoredHandoff(st);
        if (handoff.to_version) {
          showToast(tRef.current.app.toastUpdated(handoff.to_version));
        }
      })
      .catch(() => {});
  }, [openPeek, showToast]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Opens any Markdown path: workspace documents as pages / stream entries,
  // everything else as an in-place external file. Rust validates the path.
  const openPath = useCallback(
    async (path: string) => {
      try {
        const target = await api.resolveOpenPath(path);
        if (target.kind === "external") {
          navigate({ view: "external", path: target.path });
        } else if (target.record.kind === "page") {
          navigate({ view: "page", id: target.record.id });
        } else {
          navigate({ view: "stream", focusId: target.record.id });
        }
      } catch (err) {
        showToast(tRef.current.app.toastCantOpen(path, String(err)));
      }
    },
    [navigate, showToast]
  );
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;

  // Paths from argv / Finder "Open With" / `quiet <file>` are queued in Rust;
  // drain once on mount and whenever Rust signals new ones.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    const drain = () => {
      api
        .takePendingOpenPaths()
        .then(async (paths) => {
          for (const p of paths) {
            if (!active) return;
            await openPathRef.current(p);
          }
        })
        .catch(() => {});
    };
    void api
      .onOpenPathsPending(drain)
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {})
      .finally(() => {
        if (active) drain();
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Visual feedback when dragging Markdown files from Finder onto the window.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void api
      .onDragDropHover((hovering) => {
        if (active) setDropHover(hovering);
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Surface fired reminders in-app with one-click jump to the owning document.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void api
      .onReminderFired((item) => {
        if (!active) return;
        const title = item.doc_title || item.doc_rel_path;
        const body = item.snippet ? `${title}: ${item.snippet}` : title;
        setToast({
          id: Date.now(),
          message: `Reminder — ${body}`,
          actionLabel: "Open",
          onAction: () => {
            if (item.doc_kind === "page") {
              navigate({ view: "page", id: item.doc_id });
            } else {
              navigate({ view: "stream", focusId: item.doc_id });
            }
          },
        });
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, [navigate]);

  const handleOpenFileDialog = useCallback(async () => {
    try {
      const picked = await api.pickMarkdownFile();
      if (picked) {
        await openPath(picked);
      }
    } catch (err) {
      showToast(tRef.current.app.toastCantOpenPicker(String(err)));
    }
  }, [openPath, showToast]);

  const handleImportExternalToInbox = useCallback(
    async (path: string) => {
      try {
        const imported = await api.importExternalToInbox(path);
        await refreshWorkspace();
        navigate({ view: "page", id: imported.id });
        showToast(tRef.current.app.toastCopiedToInbox(imported.title));
      } catch (err) {
        showToast(tRef.current.app.toastCantCopyToInbox(String(err)));
      }
    },
    [navigate, refreshWorkspace, showToast]
  );

  const handleFollowExternal = useCallback(
    async (path: string) => {
      try {
        const updated = await api.followExternalFile(path);
        setFollowedFiles(updated);
        showToast(tRef.current.app.toastPinnedToInbox);
      } catch (err) {
        showToast(tRef.current.app.toastCantFollow(String(err)));
      }
    },
    [showToast]
  );

  const handleUnfollowExternal = useCallback(
    async (path: string) => {
      try {
        const updated = await api.unfollowExternalFile(path);
        setFollowedFiles(updated);
      } catch (err) {
        showToast(tRef.current.app.toastCantUnfollow(String(err)));
      }
    },
    [showToast]
  );

  const handleExternalLoaded = useCallback(
    (doc: ExternalDocument) => {
      recordView({
        key: doc.path,
        kind: "external",
        doc_id: null,
        path: doc.path,
        title: doc.title,
      });
    },
    [recordView]
  );

  const handleSelectRecentEntry = useCallback(
    (entry: RecentViewEntry, openInPeek: boolean) => {
      if (entry.kind === "external") {
        void openPath(entry.path);
      } else if (entry.doc_id) {
        openPage(entry.doc_id, openInPeek);
      }
    },
    [openPage, openPath]
  );

  const handleClearRecentViews = useCallback(() => {
    api
      .clearRecentViews()
      .then(() => setRecentViews([]))
      .catch(() => {});
  }, []);

  const expandPeek = useCallback(() => {
    if (!peekDocId) return;
    navigate({ view: "page", id: peekDocId });
    dispatchPeek({ type: "close" });
  }, [navigate, peekDocId]);

  // Desktop keyboard shortcut matrix (DESIGN.md §7.3)
  useEffect(() => {
    const onKeyDown = (evt: KeyboardEvent) => {
      const mod = evt.metaKey || evt.ctrlKey;
      const target = evt.target as HTMLElement | null;
      const isEditing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (mod && evt.key.toLowerCase() === "k") {
        evt.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }

      // Close active tab in multi-tab mode (`Ctrl+W` always; `⌘W` when >1 tab or away from home).
      if (tabsEnabled && !evt.altKey && !evt.shiftKey && evt.key.toLowerCase() === "w") {
        const isCtrlW = evt.ctrlKey && !evt.metaKey;
        const isCmdW = evt.metaKey && !evt.ctrlKey;
        const homeKey = buildHomeTab().key;
        const canCloseTab = tabs.length > 1 || activeTabKey !== homeKey;
        if (isCtrlW || (isCmdW && canCloseTab)) {
          evt.preventDefault();
          if (canCloseTab) {
            handleCloseTab(activeTabKey);
          }
          return;
        }
      }

      // Quick tab switch with Cmd/Ctrl + 1..9 when multi-tab mode is enabled.
      if (tabsEnabled && mod && !evt.altKey && !evt.shiftKey && /^[1-9]$/.test(evt.key)) {
        const idx = evt.key === "9" ? tabs.length - 1 : Number(evt.key) - 1;
        const targetTab = tabs[idx];
        if (targetTab) {
          evt.preventDefault();
          handleSelectTab(targetTab.key);
          return;
        }
      }

      // Cmd+Shift+\ (DESIGN.md §7.2) and Esc close the side peek.
      if (mod && evt.shiftKey && evt.key === "\\") {
        evt.preventDefault();
        closePeek();
        return;
      }

      if (
        evt.key === "Escape" &&
        !evt.defaultPrevented &&
        peek.phase === "open" &&
        !searchOpen &&
        !captureModalOpen &&
        !promoteModalOpen &&
        !settingsOpen &&
        !versionHistoryTarget
      ) {
        evt.preventDefault();
        closePeek();
        return;
      }

      if (mod && !evt.shiftKey && evt.key === "\\") {
        evt.preventDefault();
        setSidebarCollapsed((prev) => !prev);
        setSidebarPeeking(false);
        return;
      }

      if (mod && evt.key === ",") {
        evt.preventDefault();
        setSettingsOpen((prev) => !prev);
        return;
      }

      if (mod && evt.key.toLowerCase() === "o") {
        evt.preventDefault();
        void handleOpenFileDialog();
        return;
      }

      if (mod && evt.key.toLowerCase() === "j") {
        evt.preventDefault();
        setCaptureModalOpen(true);
        return;
      }

      if (mod && evt.key === "[") {
        evt.preventDefault();
        navigateBack();
        return;
      }

      if (mod && evt.key === "]") {
        evt.preventDefault();
        navigateForward();
        return;
      }

      // Cmd+Shift+P promotes active/selected stream entry into page tree (DESIGN.md §7.3)
      if (mod && evt.shiftKey && evt.key.toLowerCase() === "p") {
        if (activeRoute.view === "stream" && (selectedStreamEntry || streamItems[0])) {
          evt.preventDefault();
          if (!selectedStreamEntry && streamItems[0]) {
            setSelectedStreamEntry(streamItems[0]);
          }
          setPromoteModalOpen(true);
        }
        return;
      }

      if (
        !mod &&
        !evt.altKey &&
        !isEditing &&
        !searchOpen &&
        !captureModalOpen &&
        !promoteModalOpen &&
        !versionHistoryTarget &&
        activeRoute.view === "stream" &&
        evt.key.toLowerCase() === "n"
      ) {
        evt.preventDefault();
        setInlineCaptureTrigger((n) => n + 1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeRoute.view,
    activeTabKey,
    buildHomeTab,
    captureModalOpen,
    closePeek,
    handleCloseTab,
    handleOpenFileDialog,
    handleSelectTab,
    peek.phase,
    settingsOpen,
    navigateBack,
    navigateForward,
    promoteModalOpen,
    searchOpen,
    selectedStreamEntry,
    streamItems,
    tabs,
    tabsEnabled,
    versionHistoryTarget,
  ]);

  const handleLoadMoreStream = useCallback(async () => {
    if (loadingMoreRef.current || !streamHasMore) return;
    loadingMoreRef.current = true;
    try {
      const res = await api.listStream({
        limit: PAGE_STREAM_LIMIT,
        offset: streamItems.length,
      });
      setStreamItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const extra = res.items.filter((item) => !seen.has(item.id));
        return [...prev, ...extra];
      });
      setStreamTotal(res.total);
      setStreamHasMore(res.has_more);
    } finally {
      loadingMoreRef.current = false;
    }
  }, [streamHasMore, streamItems.length]);

  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);
  const syncDebounceRef = useRef<number | null>(null);
  const syncRetryTimerRef = useRef<number | null>(null);
  const syncRetryAttemptsRef = useRef(0);
  const lastSyncCompletedAtRef = useRef(0);

  const triggerQuietSync = useCallback(async (force = false) => {
    if (typeof api.getSyncStatus !== "function") return;
    if (!force && Date.now() - lastSyncCompletedAtRef.current < 2000) {
      return;
    }
    if (syncInFlightRef.current) {
      // Never drop a mutation push or focus pull while a sync is already in flight.
      syncPendingRef.current = true;
      return;
    }
    if (syncRetryTimerRef.current !== null) {
      window.clearTimeout(syncRetryTimerRef.current);
      syncRetryTimerRef.current = null;
    }

    syncInFlightRef.current = true;
    try {
      let runAgain = true;
      while (runAgain) {
        runAgain = false;
        const st = await api.getSyncStatus();
        if (!st.configured || !st.enabled) {
          syncPendingRef.current = false;
          break;
        }
        try {
          await api.runSyncNow();
          lastSyncCompletedAtRef.current = Date.now();
          syncRetryAttemptsRef.current = 0;
        } catch {
          // Transient network/lock error: retry with exponential backoff instead of dropping.
          const attempt = syncRetryAttemptsRef.current;
          if (attempt < 3) {
            const backoffMs = [2000, 5000, 15000][attempt] ?? 15000;
            syncRetryAttemptsRef.current = attempt + 1;
            syncRetryTimerRef.current = window.setTimeout(() => {
              syncRetryTimerRef.current = null;
              void triggerQuietSync(true);
            }, backoffMs);
          }
          syncPendingRef.current = false;
          break;
        }
        if (syncPendingRef.current) {
          syncPendingRef.current = false;
          runAgain = true;
        }
      }
    } finally {
      syncInFlightRef.current = false;
    }
  }, []);

  const scheduleQuietSync = useCallback(
    (delayMs = 1500) => {
      if (syncDebounceRef.current !== null) {
        window.clearTimeout(syncDebounceRef.current);
      }
      syncDebounceRef.current = window.setTimeout(() => {
        syncDebounceRef.current = null;
        void triggerQuietSync(true);
      }, delayMs);
    },
    [triggerQuietSync]
  );

  // Event-driven sync (focus, visibility, online recovery) + active 15s foreground poll
  // so captures from iOS appear promptly even when Desktop is already open on screen.
  useEffect(() => {
    const onFocus = () => {
      void triggerQuietSync(false);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void triggerQuietSync(false);
      }
    };
    const onOnline = () => {
      syncRetryAttemptsRef.current = 0;
      void triggerQuietSync(true);
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    const activePollId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void triggerQuietSync(false);
      }
    }, 15_000);

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.clearInterval(activePollId);
      if (syncDebounceRef.current !== null) {
        window.clearTimeout(syncDebounceRef.current);
      }
      if (syncRetryTimerRef.current !== null) {
        window.clearTimeout(syncRetryTimerRef.current);
      }
    };
  }, [triggerQuietSync]);

  const handleAddStreamEntry = useCallback(
    async (content: string, tags: string[], title?: string) => {
      const created = await api.addStreamEntry(content, tags, title);
      setStreamItems((prev) => [created, ...prev]);
      setStreamTotal((t) => t + 1);
      const monthsRes = await api.getStreamMonths();
      setStreamMonths(monthsRes);
      scheduleQuietSync(300);
    },
    [scheduleQuietSync]
  );

  const handleSaveDocument = useCallback(
    async (id: string, bodyMarkdown: string, title?: string) => {
      const updated = await api.saveDocument(id, bodyMarkdown, title);

      // Update local state optimistically without triggering watcher round-trip.
      setActiveDoc((prev) =>
        prev && prev.record.id === id
          ? { ...prev, record: updated, body_markdown: bodyMarkdown }
          : prev
      );
      setPeekDoc((prev) =>
        prev && prev.record.id === id
          ? { ...prev, record: updated, body_markdown: bodyMarkdown }
          : prev
      );
      if (updated.kind === "stream") {
        setStreamItems((prev) =>
          prev.map((item) => (item.id === id ? updated : item))
        );
      } else {
        const writeTree = pageTreeWriter();
        writeTree(await api.getPageTree());
      }
      scheduleQuietSync(2500);
    },
    [scheduleQuietSync]
  );

  const handleDocumentRestored = useCallback(
    (fresh: DocumentDetail) => {
      setActiveDoc((prev) => (prev && prev.record.id === fresh.record.id ? fresh : prev));
      setPeekDoc((prev) => (prev && prev.record.id === fresh.record.id ? fresh : prev));
      if (fresh.record.kind === "stream") {
        setStreamItems((prev) =>
          prev.map((item) => (item.id === fresh.record.id ? fresh.record : item))
        );
      } else {
        const writeTree = pageTreeWriter();
        api
          .getPageTree()
          .then(writeTree)
          .catch(() => {});
      }
      scheduleQuietSync(1500);
      showToast(tRef.current.app.toastRestoredVersion);
    },
    [scheduleQuietSync, showToast]
  );

  // Width/cover changes are saved on a blocking thread, so two quick picks can
  // finish out of order; only the latest pick per page may write its record.
  const pageDisplaySeqRef = useRef(new Map<string, number>());
  const handleSetPageDisplay = useCallback(
    async (id: string, display: PageDisplay) => {
      const seq = (pageDisplaySeqRef.current.get(id) ?? 0) + 1;
      pageDisplaySeqRef.current.set(id, seq);
      try {
        const updated = await api.setDocumentProperties(id, pageDisplayToFields(display));
        if (pageDisplaySeqRef.current.get(id) !== seq) return;
        const apply = (prev: DocumentDetail | null) =>
          prev && prev.record.id === id ? { ...prev, record: updated } : prev;
        setActiveDoc(apply);
        setPeekDoc(apply);
      } catch (err) {
        showToast(tRef.current.app.toastCantSavePageOptions(String(err)));
        throw err;
      }
    },
    [showToast]
  );

  const handleUpdateTimestamp = useCallback(
    async (id: string, field: "created" | "updated", nextMs: number) => {
      try {
        const updated = await api.updateDocumentTimestamps(
          id,
          field === "created" ? nextMs : null,
          field === "updated" ? nextMs : null
        );
        const apply = (prev: DocumentDetail | null) =>
          prev && prev.record.id === id ? { ...prev, record: updated } : prev;
        setActiveDoc(apply);
        setPeekDoc(apply);
        if (updated.kind === "stream") {
          setStreamItems((prev) =>
            prev
              .map((item) => (item.id === id ? updated : item))
              .sort((a, b) => b.created_ms - a.created_ms || b.id.localeCompare(a.id))
          );
          const monthsRes = await api.getStreamMonths();
          setStreamMonths(monthsRes);
        }
      } catch (err) {
        showToast(tRef.current.app.toastCantUpdateTime(String(err)));
      }
    },
    [showToast]
  );

  const handleDeleteDocument = useCallback(
    async (id: string, title: string) => {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      const reducedMotion =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const exitDelay = reducedMotion
        ? Promise.resolve()
        : new Promise<void>((resolve) => window.setTimeout(resolve, 190));

      try {
        const [res] = await Promise.all([api.deleteDocument(id), exitDelay]);
        const deletedSet = new Set(res.deleted_ids);
        if (peekDocId && deletedSet.has(peekDocId)) {
          dispatchPeek({ type: "close" });
          setPeekDoc(null);
        }
        const homeTab = buildHomeTab();
        const fallbackTab =
          homeTab.route.view === "page" && deletedSet.has(homeTab.route.id)
            ? { key: "stream", route: { view: "stream" as const }, title: feedName }
            : homeTab;
        const tabRes = removeDeletedDocTabs(tabs, activeTabKey, deletedSet, fallbackTab);
        if (tabRes.changed) {
          setTabs(tabRes.tabs);
          setActiveTabKey(tabRes.activeKey);
        }
        if (activeRoute.view === "page" && deletedSet.has(activeRoute.id)) {
          setActiveDoc(null);
        }
        setNavHistory((prev) => pruneDeletedPagesFromHistory(prev, deletedSet, tabRes.activeRoute));
        await refreshWorkspace();
        showToast(
          res.deleted_count > 1
            ? `Deleted "${title}" and ${res.deleted_count - 1} subpages`
            : `Deleted "${title}"`
        );
      } catch (err) {
        showToast(tRef.current.app.toastCantDelete(title, String(err)));
      } finally {
        setDeletingIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [activeRoute, activeTabKey, buildHomeTab, feedName, peekDocId, refreshWorkspace, showToast, tabs]
  );

  const handleOpenInternalLink = useCallback(
    async (href: string, currentRelPath: string, openInPeek = false) => {
      const id = noteLinkId(href);
      if (id !== null) {
        const doc = id ? await api.readDocument(id).catch(() => null) : null;
        if (!doc || doc.record.id !== id) {
          showToast(tRef.current.app.toastCantFindLinkedPage(href));
        } else if (doc.record.kind === "page" || openInPeek) {
          openPage(id, openInPeek);
        } else {
          navigate({ view: "stream", focusId: id });
        }
        return;
      }
      const resolved = resolveRelativeWorkspacePath(currentRelPath, href);
      try {
        const target = await api.resolveOpenPath(resolved);
        if (target.kind === "workspace") {
          if (target.record.kind === "page" || openInPeek) {
            openPage(target.record.id, openInPeek);
          } else {
            navigate({ view: "stream", focusId: target.record.id });
          }
          return;
        }
      } catch {
        // Fall through to in-memory page tree lookup (handles shorthand or decoded names).
      }

      const matched = findPageInTreeByHref(pageTree, resolved, href);
      if (matched) {
        openPage(matched.id, openInPeek);
        return;
      }
      showToast(tRef.current.app.toastCantFindLinkedPage(href));
    },
    [navigate, openPage, pageTree, showToast]
  );

  const handleCreatePage = useCallback(
    async (parentId: string | null) => {
      const created = await api.createPage("Untitled", parentId);
      const writeTree = pageTreeWriter();
      writeTree(await api.getPageTree());
      navigate({ view: "page", id: created.id });
    },
    [navigate]
  );

  const handleCreateInlineSubpage = useCallback(
    async (parentId: string, title?: string): Promise<CreatedSubpageResult | null> => {
      try {
        const created = await api.createPage(title?.trim() || "Untitled", parentId);
        const writeTree = pageTreeWriter();
        writeTree(await api.getPageTree());
        return {
          id: created.id,
          title: created.title || "Untitled",
          relPath: created.rel_path,
        };
      } catch (err) {
        console.error("Failed to create inline subpage:", err);
        return null;
      }
    },
    []
  );

  const mentionPages = useMemo<MentionPageItem[]>(() => {
    const out: MentionPageItem[] = [];
    const walk = (nodes: PageTreeNode[], parentTitle?: string) => {
      for (const n of nodes) {
        out.push({
          id: n.id,
          title: n.title || "Untitled",
          relPath: n.rel_path,
          parentTitle,
        });
        if (n.children.length > 0) {
          walk(n.children, n.title || "Untitled");
        }
      }
    };
    walk(pageTree);
    return out;
  }, [pageTree]);

  const handleMovePage = useCallback(
    async (pageId: string, newParentId: string | null, newIndex: number) => {
      try {
        const writeTree = pageTreeWriter();
        writeTree(await api.movePage(pageId, newParentId, newIndex));
        if (activeDocRef.current?.record.id === pageId) {
          const fresh = await api.readDocument(pageId);
          setActiveDoc(fresh);
        }
      } catch (err) {
        console.error("Failed to move page:", err);
      }
    },
    []
  );

  const handleToggleFavorite = useCallback(
    async (pageId: string, currentlyFavorite: boolean) => {
      try {
        let nextOrder: number | null = null;
        if (!currentlyFavorite) {
          let maxOrder = -1;
          const walk = (nodes: PageTreeNode[]) => {
            for (const n of nodes) {
              if (n.is_favorite && typeof n.favorite_order === "number") {
                maxOrder = Math.max(maxOrder, n.favorite_order);
              }
              walk(n.children);
            }
          };
          walk(pageTree);
          nextOrder = maxOrder + 1;
        }
        const updatedRecord = await api.setPageFavorite(
          pageId,
          !currentlyFavorite,
          nextOrder
        );
        const writeTree = pageTreeWriter();
        writeTree(await api.getPageTree());
        if (activeDocRef.current?.record.id === pageId) {
          setActiveDoc((prev) =>
            prev && prev.record.id === pageId
              ? { ...prev, record: updatedRecord }
              : prev
          );
        }
      } catch (err) {
        console.error("Failed to toggle favorite:", err);
      }
    },
    [pageTree]
  );

  const handleReorderFavorites = useCallback(async (orderedIds: string[]) => {
    try {
      const writeTree = pageTreeWriter();
      writeTree(await api.reorderFavorites(orderedIds));
    } catch (err) {
      console.error("Failed to reorder favorites:", err);
      // Resync with disk state so a partial failure never leaves stale order in UI.
      api.getPageTree().then(setPageTree).catch(() => {});
    }
  }, []);

  const handlePromoteStream = useCallback(
    async (streamId: string, title: string, parentId: string | null) => {
      const promoted = await api.promoteStreamToPage(streamId, title, parentId);
      await refreshWorkspace();
      navigate({ view: "page", id: promoted.id });
    },
    [navigate, refreshWorkspace]
  );

  const handleSelectSearchResult = useCallback(
    (result: SearchResult, openInPeek = false) => {
      if (openInPeek) {
        openPeek(result.id);
        return;
      }
      // Open both pages and stream entries directly in full document view so
      // pressing Enter in Cmd+K always jumps straight to the matched note
      // (even when the stream is in card-grid mode or the item is unpaginated).
      navigate({ view: "page", id: result.id });
    },
    [navigate, openPeek]
  );

  const handleStartResize = useCallback(
    (evt: React.MouseEvent) => {
      evt.preventDefault();
      const startX = evt.clientX;
      const startWidth = sidebarWidth;

      const onMove = (moveEvt: MouseEvent) => {
        const next = Math.min(360, Math.max(185, startWidth + moveEvt.clientX - startX));
        setSidebarWidth(next);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [sidebarWidth]
  );

  // Theme switch: "dip" through an opaque overlay in the target canvas colour.
  // The overlay only animates opacity (composited); the theme flips while it
  // fully covers the window, so the one repaint is never seen half-way. The View
  // Transitions API was rejected because it blocks rendering for a frame while
  // capturing snapshots (measured as a 33ms frame).
  const themeFadeRef = useRef<HTMLDivElement>(null);
  const changeTheme = useCallback((next: ThemeMode) => {
    const overlay = themeFadeRef.current;
    if (!overlay || typeof overlay.animate !== "function" || prefersReducedMotion()) {
      setTheme(next);
      return;
    }
    const dark =
      next === "dark" ||
      (next === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    overlay.style.backgroundColor = dark ? "#191919" : "#ffffff";
    const fadeIn = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 110,
      easing: "ease-in",
      fill: "forwards",
    });
    fadeIn.onfinish = () => {
      flushSync(() => setTheme(next));
      document.documentElement.setAttribute("data-theme", next);
      const fadeOut = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 170,
        easing: "ease-out",
        fill: "forwards",
      });
      fadeOut.onfinish = () => {
        fadeIn.cancel();
        fadeOut.cancel();
      };
    };
  }, []);

  const handleCycleTheme = useCallback(() => {
    changeTheme(theme === "system" ? "light" : theme === "light" ? "dark" : "system");
  }, [changeTheme, theme]);

  const handleReindex = useCallback(async () => {
    try {
      const count = await api.reindexWorkspace();
      await refreshWorkspace();
      showToast(tRef.current.app.toastReindexed(count));
    } catch (err) {
      showToast(tRef.current.app.toastCantRebuildIndex(String(err)));
    }
  }, [refreshWorkspace, showToast]);

  const handleSwitchWorkspace = useCallback(
    async (path: string) => {
      await api.switchWorkspace(path);
      setActiveDoc(null);
      dispatchPeek({ type: "close" });
      setPeekDoc(null);
      hasUserNavigatedRef.current = false;
      startupAppliedForWorkspaceRef.current = null;
      setNavHistory(createHistory({ view: "stream" }));
      setTabs([{ key: "stream", route: { view: "stream" }, title: feedName }]);
      setActiveTabKey("stream");
      await refreshWorkspace();
    },
    [feedName, refreshWorkspace]
  );

  const handleChangePrimaryPageDisplay = useCallback(
    (next: PageDisplay) => {
      if (!activeDoc) return;
      const id = activeDoc.record.id;
      setPendingPrimaryDisplay({ id, display: next });
      void handleSetPageDisplay(id, next)
        .catch(() => {})
        .finally(() => {
          setPendingPrimaryDisplay((prev) =>
            prev?.id === id && prev.display === next ? null : prev
          );
        });
    },
    [activeDoc, handleSetPageDisplay]
  );

  const handleChangeExternalDisplay = useCallback(
    (next: PageDisplay) => {
      if (activeRoute.view !== "external") return;
      setExternalDisplay(next);
      saveExternalPageDisplay(activeRoute.path, next);
    },
    [activeRoute]
  );

  const previousRouteTitle = (() => {
    if (!prevRoute) return null;
    if (prevRoute.view === "stream") return feedName;
    if (prevRoute.view === "external") {
      return defaultTitleForRoute(prevRoute, feedName, pageTree);
    }
    const pageTitle = findPageTitleInTree(pageTree, prevRoute.id);
    if (pageTitle) return pageTitle;
    const streamItem = streamItems.find((item) => item.id === prevRoute.id);
    if (streamItem) {
      return streamItem.title || formatTimestamp(streamItem.created_ms, dateFormat);
    }
    return null;
  })();

  return (
    <I18nProvider language={language} onChangeLanguage={setLanguage}>
    <FeedNameContext.Provider value={feedName}>
      <DateFormatContext.Provider value={dateFormat}>
      <MetadataVisibilityContext.Provider value={metadataVisibility}>
      <HideMarkdownTitleContext.Provider value={hideMarkdownTitle}>
      <ShowSubpagesContext.Provider value={showSubpages}>
      <ShowLinkedReferencesContext.Provider value={showLinkedReferences}>
      <div className="app-shell">
        <div ref={themeFadeRef} className="theme-fade" aria-hidden="true" />
        {/* Left edge hover trigger for Notion Peek Sidebar when collapsed */}
        {sidebarCollapsed && !sidebarPeeking && (
          <div
            className="peek-hotzone"
            onMouseEnter={() => setSidebarPeeking(true)}
            aria-hidden="true"
          />
        )}

        <Sidebar
          width={sidebarWidth}
          collapsed={sidebarCollapsed}
          peeking={sidebarPeeking}
          streamCount={streamTotal}
          pageTree={pageTree}
          followedFiles={followedFiles}
          activeRoute={activeRoute}
          peekDocId={peek.phase === "open" ? peekDocId : null}
          deletingIds={deletingIds}
          theme={theme}
          workspacePath={workspacePath}
          onSelectStream={() => navigate({ view: "stream" })}
          onSelectPage={openPage}
          onOpenExternalPath={(p) => void openPath(p)}
          onUnfollowExternal={(p) => void handleUnfollowExternal(p)}
          onOpenFileDialog={() => void handleOpenFileDialog()}
          onCreatePage={(parentId) => void handleCreatePage(parentId)}
          onDeletePage={(node) =>
            setPendingDelete({
              id: node.id,
              title: node.title || "Untitled",
              descendantCount: countTreeDescendants(node),
            })
          }
          onToggleFavorite={(node) =>
            void handleToggleFavorite(node.id, Boolean(node.is_favorite))
          }
          onReorderFavorites={(orderedIds) => void handleReorderFavorites(orderedIds)}
          onMovePage={(pageId, newParentId, newIndex) =>
            void handleMovePage(pageId, newParentId, newIndex)
          }
          onOpenSearch={() => setSearchOpen(true)}
          onToggleCollapse={() => {
            setSidebarCollapsed((c) => !c);
            setSidebarPeeking(false);
          }}
          onCycleTheme={handleCycleTheme}
          onOpenSettings={() => setSettingsOpen(true)}
          onReindex={handleReindex}
          onSwitchWorkspace={(path) => void handleSwitchWorkspace(path)}
          onStartResize={handleStartResize}
          onPeekLeave={() => setSidebarPeeking(false)}
          updateSlot={
            !sidebarCollapsed ? (
              <UpdatePill status={updateStatus} onActivate={() => void handleActivateUpdate()} compact />
            ) : null
          }
          initialExpandedIds={restoredHandoff?.sidebarExpandedIds ?? null}
          onExpandedIdsChange={(ids) => {
            sidebarExpandedIdsRef.current = ids;
          }}
        />

        <main className="main-canvas">
          {/* Fixed draggable overlay titlebar strip (optional Obsidian-style tabs + top-right actions) */}
          <div className="canvas-titlebar" data-tauri-drag-region>
            {sidebarCollapsed && (
              <button
                type="button"
                className="icon-btn canvas-expand-sidebar-btn"
                onClick={() => {
                  setSidebarCollapsed(false);
                  setSidebarPeeking(false);
                }}
                title={t.sidebar.showSidebarTitle}
                aria-label={t.sidebar.showSidebar}
              >
                <PanelLeftOpen size={ICON} strokeWidth={ICON_STROKE} />
              </button>
            )}
            <CanvasBackButton
              visible={canGoBack}
              previousTitle={previousRouteTitle}
              onBack={navigateBack}
            />
            {tabsEnabled && (
              <TabBar
                tabs={tabs}
                activeKey={activeTabKey}
                onSelect={handleSelectTab}
                onClose={handleCloseTab}
              />
            )}
            <div className="canvas-titlebar-spacer" data-tauri-drag-region />
            <div className="canvas-titlebar-actions">
              {sidebarCollapsed && (
                <UpdatePill status={updateStatus} onActivate={() => void handleActivateUpdate()} />
              )}
              {activeRoute.view === "external" && (
                <>
                  <FollowExternalMenu
                    isFollowed={followedFiles.some((f) => f.path === activeRoute.path)}
                    onCopyToInbox={() => handleImportExternalToInbox(activeRoute.path)}
                    onFollowInPlace={() => handleFollowExternal(activeRoute.path)}
                    onUnfollow={() => handleUnfollowExternal(activeRoute.path)}
                  />
                  <PageOptionsMenu
                    display={externalDisplay}
                    onChange={handleChangeExternalDisplay}
                    onExportHtml={() => {
                      const title =
                        activeRoute.path.split(/[\\/]/).pop()?.replace(/\.mdx?$/i, "") ||
                        "document";
                      const contentRoot = document.querySelector(
                        ".canvas-main .quiet-prosemirror"
                      ) as HTMLElement | null;
                      void exportDocumentAsHtml({ title, contentRoot });
                    }}
                    onPrintPdf={() => printDocument()}
                    buttonClassName="titlebar-subtle-btn"
                  />
                </>
              )}
              {activeRoute.view === "page" && activeDoc && primaryDisplay && (() => {
                let isActiveFavorite = false;
                if (activeDoc.record.kind === "page" && activeDoc.record.meta_json) {
                  try {
                    const parsed = JSON.parse(activeDoc.record.meta_json) as {
                      favorite?: unknown;
                    };
                    isActiveFavorite = parsed.favorite === true;
                  } catch {
                    isActiveFavorite = false;
                  }
                }
                return (
                  <>
                    {activeDoc.record.kind === "page" && (
                      <button
                        type="button"
                        className={`icon-btn titlebar-subtle-btn favorite-toggle-btn ${
                          isActiveFavorite ? "favorite-toggle-btn--active" : ""
                        }`}
                        onClick={() =>
                          void handleToggleFavorite(activeDoc.record.id, isActiveFavorite)
                        }
                        title={
                          isActiveFavorite
                            ? t.sidebar.removeFromFavorites
                            : t.sidebar.addToFavorites
                        }
                        aria-label={
                          isActiveFavorite
                            ? t.sidebar.removeFromFavorites
                            : t.sidebar.addToFavorites
                        }
                        aria-pressed={isActiveFavorite}
                      >
                        <Star
                          size={ICON}
                          strokeWidth={ICON_STROKE}
                          fill={isActiveFavorite ? "currentColor" : "none"}
                        />
                      </button>
                    )}
                    <PageOptionsMenu
                      display={primaryDisplay}
                      onChange={handleChangePrimaryPageDisplay}
                      showWidth
                      showSubpagesToggle={
                        activeDoc.record.kind === "page" && activeDoc.children.length > 0
                      }
                      showLinkedReferencesToggle={activeDoc.backlinks.length > 0}
                      showOutlineToggle
                      onExportHtml={() => {
                        const contentRoot = document.querySelector(
                          ".canvas-main .quiet-prosemirror"
                        ) as HTMLElement | null;
                        void exportDocumentAsHtml({
                          title: activeDoc.record.title || activeDoc.record.rel_path,
                          contentRoot,
                        });
                      }}
                      onPrintPdf={() => printDocument()}
                      onExportMarkdown={() => {
                        void exportDocumentAsMarkdown({
                          title: activeDoc.record.title || activeDoc.record.rel_path,
                          markdown: activeDoc.body_markdown,
                        });
                      }}
                      onOpenVersionHistory={() =>
                        setVersionHistoryTarget({
                          id: activeDoc.record.id,
                          title: activeDoc.record.title || activeDoc.record.rel_path,
                        })
                      }
                      onDelete={() =>
                        void handleDeleteDocument(
                          activeDoc.record.id,
                          activeDoc.record.title || activeDoc.record.rel_path
                        )
                      }
                      deleteLabel={
                        activeDoc.record.kind === "stream"
                          ? t.common.delete
                          : t.document.deletePage
                      }
                      childCount={activeDoc.children.length}
                      buttonClassName="titlebar-subtle-btn"
                    />
                  </>
                );
              })()}
              <RecentHistoryMenu
                entries={recentViews}
                activeRoute={activeRoute}
                workspacePath={workspacePath}
                onSelectEntry={handleSelectRecentEntry}
                onClear={handleClearRecentViews}
              />
            </div>
          </div>

          <div ref={panesRef} className="canvas-panes">
            <section
              className={`canvas-pane canvas-pane--primary ${
                peek.phase === "open" && peekLayout.shift > 0 ? "canvas-pane--shifted" : ""
              }`}
              style={{ ["--peek-shift" as string]: `${-peekLayout.shift}px` }}
            >
              {activeRoute.view === "stream" ? (
                <StreamTimeline
                  items={streamItems}
                  total={streamTotal}
                  hasMore={streamHasMore}
                  months={streamMonths}
                  focusId={activeRoute.focusId}
                  selectedStreamId={selectedStreamEntry?.id ?? null}
                  captureTrigger={inlineCaptureTrigger}
                  onLoadMore={() => void handleLoadMoreStream()}
                  onAddEntry={handleAddStreamEntry}
                  onSaveEntry={(id, md) => handleSaveDocument(id, md)}
                  onUpdateTimestamp={(id, ms) => handleUpdateTimestamp(id, "created", ms)}
                  onChangeMetadataVisibility={setMetadataVisibility}
                  onViewModeChange={setStreamViewMode}
                  onOpenInternalLink={(href, rel, inPeek) =>
                    void handleOpenInternalLink(href, rel, inPeek)
                  }
                  mentionPages={mentionPages}
                  availableTags={availableTags}
                  onSelectEntry={(rec) => setSelectedStreamEntry(rec)}
                  onPromoteEntry={(rec) => {
                    setSelectedStreamEntry(rec);
                    setPromoteModalOpen(true);
                  }}
                  onDeleteEntry={(rec) =>
                    setPendingDelete({
                      id: rec.id,
                      title: rec.title || rec.excerpt.slice(0, 32) || t.common.thisEntry,
                      descendantCount: 0,
                    })
                  }
                  deletingIds={deletingIds}
                  onOpenEntry={(rec, inPeek) => openPage(rec.id, inPeek)}
                  flushRegistry={flushRegistry}
                  initialScrollTop={restoredHandoff?.streamScrollTop ?? null}
                  initialInlineDraft={restoredHandoff?.inlineCaptureDraft ?? null}
                  onRestoredStreamState={() =>
                    setRestoredHandoff((prev) =>
                      prev
                        ? { ...prev, streamScrollTop: undefined, inlineCaptureDraft: undefined }
                        : null
                    )
                  }
                />
              ) : activeRoute.view === "external" ? (
                <ExternalFileView
                  path={activeRoute.path}
                  onError={showToast}
                  onLoaded={handleExternalLoaded}
                  display={externalDisplay}
                  onChangeDisplay={handleChangeExternalDisplay}
                />
              ) : (
                <DocumentView
                  detail={activeDoc}
                  loading={docLoading}
                  onSelectPage={openPage}
                  onSaveDocument={handleSaveDocument}
                  onSetPageDisplay={handleSetPageDisplay}
                  displayOverride={primaryDisplay ?? undefined}
                  onUpdateTimestamp={handleUpdateTimestamp}
                  onOpenVersionHistory={(id, title) => setVersionHistoryTarget({ id, title })}
                  onDeleteDocument={(id, title) => handleDeleteDocument(id, title)}
                  onOpenInternalLink={(href, rel, inPeek) =>
                    void handleOpenInternalLink(href, rel, inPeek)
                  }
                  onCreateSubpage={(pid) => handleCreatePage(pid)}
                  onCreateInlineSubpage={handleCreateInlineSubpage}
                  mentionPages={mentionPages}
                  availableTags={availableTags}
                  pageTree={pageTree}
                  onOpenStream={() => navigate({ view: "stream" })}
                  flushRegistry={flushRegistry}
                  initialScrollTop={restoredHandoff?.primaryScrollTop ?? null}
                  initialSelection={restoredHandoff?.primarySelection ?? null}
                  onRestoredViewState={() =>
                    setRestoredHandoff((prev) =>
                      prev
                        ? { ...prev, primaryScrollTop: undefined, primarySelection: undefined }
                        : null
                    )
                  }
                />
              )}
            </section>

            {peekDocId && (
              <SidePeek
                phase={peek.phase}
                width={peekLayout.width}
                onClose={closePeek}
                onClosed={() => dispatchPeek({ type: "closed" })}
                onResizeWidth={handleResizePeekWidth}
                onResetWidth={handleResetPeekWidth}
              >
                <DocumentView
                  detail={peekDoc}
                  loading={peekLoading}
                  isPeek
                  onSelectPage={openPage}
                  onSaveDocument={handleSaveDocument}
                  onSetPageDisplay={handleSetPageDisplay}
                  onUpdateTimestamp={handleUpdateTimestamp}
                  onOpenVersionHistory={(id, title) => setVersionHistoryTarget({ id, title })}
                  onDeleteDocument={(id, title) => handleDeleteDocument(id, title)}
                  onOpenInternalLink={(href, rel, inPeek) =>
                    void handleOpenInternalLink(href, rel, inPeek)
                  }
                  onCreateSubpage={(pid) => handleCreatePage(pid)}
                  onCreateInlineSubpage={handleCreateInlineSubpage}
                  mentionPages={mentionPages}
                  availableTags={availableTags}
                  onClosePeek={closePeek}
                  onExpandPeek={expandPeek}
                  pageTree={pageTree}
                  onOpenStream={() => {
                    closePeek();
                    navigate({ view: "stream" });
                  }}
                  flushRegistry={flushRegistry}
                  initialScrollTop={restoredHandoff?.peekScrollTop ?? null}
                  initialSelection={restoredHandoff?.peekSelection ?? null}
                  onRestoredViewState={() =>
                    setRestoredHandoff((prev) =>
                      prev
                        ? { ...prev, peekScrollTop: undefined, peekSelection: undefined }
                        : null
                    )
                  }
                />
              </SidePeek>
            )}
          </div>
        </main>

        <SearchModal
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSelectResult={handleSelectSearchResult}
          pageTree={pageTree}
          onSelectPage={openPage}
          onOpenPath={(path) => void openPath(path)}
        />

        <QuickCaptureModal
          open={captureModalOpen}
          onClose={() => setCaptureModalOpen(false)}
          onSubmit={handleAddStreamEntry}
          flushRegistry={flushRegistry}
          mentionPages={mentionPages}
          availableTags={availableTags}
          restoredDraft={restoredHandoff?.quickCaptureDraft ?? null}
          onConsumeRestoredDraft={() =>
            setRestoredHandoff((prev) =>
              prev ? { ...prev, quickCaptureDraft: undefined } : null
            )
          }
        />

        <SettingsModal
          open={settingsOpen}
          theme={theme}
          language={language}
          typography={typography}
          feedName={feedName}
          dateFormat={dateFormat}
          metadataVisibility={metadataVisibility}
          tabsEnabled={tabsEnabled}
          hideMarkdownTitle={hideMarkdownTitle}
          uploadOriginalImages={uploadOriginalImages}
          showSubpages={showSubpages}
          showLinkedReferences={showLinkedReferences}
          startupPage={startupPage}
          pageTree={pageTree}
          onChangeTheme={changeTheme}
          onChangeLanguage={setLanguage}
          onChangeTypography={setTypography}
          onChangeFeedName={setFeedName}
          onChangeDateFormat={setDateFormat}
          onChangeMetadataVisibility={setMetadataVisibility}
          onChangeTabsEnabled={handleChangeTabsEnabled}
          onChangeHideMarkdownTitle={setHideMarkdownTitle}
          onChangeUploadOriginalImages={setUploadOriginalImages}
          onChangeShowSubpages={setShowSubpages}
          onChangeShowLinkedReferences={setShowLinkedReferences}
          onChangeStartupPage={handleChangeStartupPage}
          onClose={() => setSettingsOpen(false)}
          updateStatus={updateStatus}
          onCheckForUpdates={() => void handleCheckForUpdates()}
          onActivateUpdate={() => void handleActivateUpdate()}
          accountStatus={accountStatus}
          onAccountStatusChange={handleAccountStatusUpdate}
          onStorageSynced={() => setSyncRefreshNonce((n) => n + 1)}
          syncRefreshNonce={syncRefreshNonce}
        />

        <PromoteModal
          open={promoteModalOpen}
          entry={selectedStreamEntry}
          pageTree={pageTree}
          onClose={() => setPromoteModalOpen(false)}
          onPromote={handlePromoteStream}
        />

        <VersionHistoryModal
          target={versionHistoryTarget}
          onClose={() => setVersionHistoryTarget(null)}
          onRestored={handleDocumentRestored}
          onError={showToast}
        />

        <ContextMenu
          onOpenInternalLink={(href) => {
            const currentRel =
              peekDoc?.record.rel_path ?? activeDoc?.record.rel_path ?? "pages/";
            void handleOpenInternalLink(href, currentRel, false);
          }}
        />

        {pendingDelete && (
          <div
            className="modal-backdrop"
            data-state="open"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setPendingDelete(null);
            }}
          >
            <div
              className="confirm-modal"
              role="dialog"
              aria-modal="true"
              aria-label={t.app.deleteDialogAria}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setPendingDelete(null);
                }
              }}
            >
              <h3 className="confirm-modal-title">{t.app.deleteTitle(pendingDelete.title)}</h3>
              <p className="confirm-modal-body">
                {pendingDelete.descendantCount > 0
                  ? t.app.deleteBodyWithChildren(pendingDelete.descendantCount)
                  : t.app.deleteBodySingle}
              </p>
              <div className="confirm-modal-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setPendingDelete(null)}
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  autoFocus
                  onClick={() => {
                    const target = pendingDelete;
                    setPendingDelete(null);
                    void handleDeleteDocument(target.id, target.title);
                  }}
                >
                  {t.common.delete}
                </button>
              </div>
            </div>
          </div>
        )}

        {dropHover && (
          <div className="drop-overlay" aria-live="polite">
            <div className="drop-overlay-card">{t.app.dropOverlay}</div>
          </div>
        )}

        {toast && (
          <div key={toast.id} className="toast" role="alert" onClick={() => setToast(null)}>
            <span>{toast.message}</span>
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                className="toast-action"
                onClick={(e) => {
                  e.stopPropagation();
                  const fn = toast.onAction;
                  setToast(null);
                  fn?.();
                }}
              >
                {toast.actionLabel}
              </button>
            )}
          </div>
        )}
      </div>
      </ShowLinkedReferencesContext.Provider>
      </ShowSubpagesContext.Provider>
      </HideMarkdownTitleContext.Provider>
      </MetadataVisibilityContext.Provider>
      </DateFormatContext.Provider>
    </FeedNameContext.Provider>
    </I18nProvider>
  );
}
