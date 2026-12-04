# Changelog

All notable changes to Quiet are documented in this file.

Format: a `## [<version>] - <date>` heading per release. The release workflow reads the section
matching the tag and uses it both as the GitHub Release body and as the in-app update prompt
(`latest.json` → `notes`). Keep the first ~500 characters user-facing and self-contained — that is
what the update prompt shows.

## [0.6.0] - 2026-12-04

Quiet 0.6 makes writing faster: type `/` for a block menu, `@` to link a page, and `@(2026-12-05 09:00 !)` to drop an inline date pill that pings you in macOS notifications when it is due. Favorites pin your pages to the sidebar, the Subpages toggle is now global, and Settings no longer reports "not configured" mid-sync. Highlights get more colors, tags autocomplete as you type, and toggle blocks fold long sections away.

### Added
- Slash command menu, page mentions, toggle blocks, multi-color highlights and tag autocomplete.
- Sidebar Favorites: pin a page by setting it in frontmatter.
- Inline date and reminder pills written as `@(YYYY-MM-DD [HH:mm] [!])`, insertable from the `@` and `/` menus; reminders list in the CLI via `quiet reminders [--all|--due|--json]` and fire as macOS notifications.
- Global Subpages toggle, with the per-page tri-state still taking priority.

### Fixed
- Opening Settings while a sync is running no longer falsely reports "not configured".
- Date pill boxes align with inline code, and pill icons are back to 12px with strokeWidth 1.9.
- Page options font tiles use single-line labels and share one x-height baseline across all four `Ag` samples.

## [0.5.12] - 2026-12-03

Undo/redo no longer crosses pages: `Cmd/Ctrl+Z` after switching pages can only undo edits made in the current page.

### Fixed
- Switching pages no longer leaks the previous page into the new one: the block editor now rebuilds its undo/redo history per document, so `Cmd/Ctrl+Z` after a page switch can only undo edits made in the current page (previously it restored the whole previous page and could auto-save that over the new one). Covers the main document, Side Peek, Stream inline editing, Quick Capture and the iOS editor.
- Toggling the leading-heading display and external live-reload no longer push their content swaps onto the undo stack.
- Image/file paste uploads and IME `compositionend` callbacks that finish mid-switch are now dropped instead of being inserted into the newly opened page.
- Title inputs are isolated per document (native WebKit undo no longer crosses pages), and the document view resets scroll position and calm-typing state when switching.

## [0.5.11] - 2026-12-02

### Added
- Per-document version history with low-frequency snapshots and one-click restore.

### Fixed
- Prevented the primary view and Side Peek from editing the same document at the same time.

## [0.5.10] - 2026-12-02

### Fixed
- Editing a page no longer overwrites another page's content: save callbacks stay bound to the document they were created for when switching pages (affected the main editor vs. subpages).
