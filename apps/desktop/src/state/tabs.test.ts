import { describe, expect, it } from "vitest";
import {
  closeTabInList,
  defaultTitleForRoute,
  openRouteInTabs,
  removeDeletedDocTabs,
  syncTabTitles,
  type WorkspaceTab,
} from "./tabs";
import type { PageTreeNode } from "../types";

const HOME_TAB: WorkspaceTab = {
  key: "stream",
  route: { view: "stream" },
  title: "Thread",
};

describe("multi-tab state helpers", () => {
  it("opens new tabs and deduplicates already-open routes", () => {
    const step1 = openRouteInTabs([HOME_TAB], { view: "page", id: "P1" }, "Notes");
    expect(step1.tabs.map((t) => t.key)).toEqual(["stream", "page:P1"]);
    expect(step1.activeKey).toBe("page:P1");

    const step2 = openRouteInTabs(step1.tabs, { view: "page", id: "P2" }, "Specs");
    expect(step2.tabs.map((t) => t.key)).toEqual(["stream", "page:P1", "page:P2"]);
    expect(step2.activeKey).toBe("page:P2");

    // Re-opening P1 focuses existing tab instead of duplicating it
    const step3 = openRouteInTabs(step2.tabs, { view: "page", id: "P1" }, "Notes");
    expect(step3.tabs).toHaveLength(3);
    expect(step3.activeKey).toBe("page:P1");
  });

  it("closes active tabs cleanly and falls back to home when closing the last tab", () => {
    const tabs: WorkspaceTab[] = [
      HOME_TAB,
      { key: "page:P1", route: { view: "page", id: "P1" }, title: "One" },
      { key: "page:P2", route: { view: "page", id: "P2" }, title: "Two" },
    ];

    // Closing middle active tab activates right neighbor
    const res1 = closeTabInList(tabs, "page:P1", "page:P1", HOME_TAB);
    expect(res1.tabs.map((t) => t.key)).toEqual(["stream", "page:P2"]);
    expect(res1.activeKey).toBe("page:P2");

    // Closing rightmost active tab activates left neighbor
    const res2 = closeTabInList(res1.tabs, "page:P2", "page:P2", HOME_TAB);
    expect(res2.tabs.map((t) => t.key)).toEqual(["stream"]);
    expect(res2.activeKey).toBe("stream");

    // Closing the only non-home tab returns to home
    const onlyPage: WorkspaceTab[] = [
      { key: "page:P1", route: { view: "page", id: "P1" }, title: "One" },
    ];
    const res3 = closeTabInList(onlyPage, "page:P1", "page:P1", HOME_TAB);
    expect(res3.tabs).toEqual([HOME_TAB]);
    expect(res3.activeKey).toBe("stream");
  });

  it("removes deleted document tabs and updates renamed tab titles", () => {
    const tabs: WorkspaceTab[] = [
      HOME_TAB,
      { key: "page:P1", route: { view: "page", id: "P1" }, title: "Old Title" },
      { key: "page:P2", route: { view: "page", id: "P2" }, title: "To Delete" },
    ];
    const cleaned = removeDeletedDocTabs(tabs, "page:P2", new Set(["P2"]), HOME_TAB);
    expect(cleaned.changed).toBe(true);
    expect(cleaned.tabs.map((t) => t.key)).toEqual(["stream", "page:P1"]);
    expect(cleaned.activeKey).toBe("page:P1");

    const tree: PageTreeNode[] = [
      {
        id: "P1",
        rel_path: "pages/New.md",
        title: "New Title",
        excerpt: "",
        sort_order: 0,
        char_count: 10,
        total_char_count: 10,
        children: [],
      },
    ];
    const synced = syncTabTitles(cleaned.tabs, "Thread", tree);
    expect(synced.map((t) => t.title)).toEqual(["Thread", "New Title"]);
  });

  it("extracts external tab title cleanly from Windows and verbatim paths", () => {
    expect(
      defaultTitleForRoute(
        { view: "external", path: "\\\\?\\C:\\Users\\Alice\\Desktop\\meeting-notes.md" },
        "Thread",
        []
      )
    ).toBe("meeting-notes");
    expect(
      defaultTitleForRoute(
        { view: "external", path: "C:\\Users\\Alice\\Desktop\\spec.markdown" },
        "Thread",
        []
      )
    ).toBe("spec");
  });
});
