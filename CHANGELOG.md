# Changelog

All notable changes to Quiet are documented in this file.

Format: a `## [<version>] - <date>` heading per release. The release workflow reads the section
matching the tag and uses it both as the GitHub Release body and as the in-app update prompt
(`latest.json` → `notes`). Keep the first ~500 characters user-facing and self-contained — that is
what the update prompt shows.

## [0.8.14] - 2026-12-29

Quiet 0.8.14 adds optional Songjian ID account support with zero-hardcode pure-local defaults. You can connect any self-hosted server via `quiet://` deep links or Settings, sign in with browser OAuth, device flow, or a recovery key, and keep encrypted editor preferences and S3/R2 storage configs synced across Desktop and iOS.

### Added
- **Songjian ID integration:** Optional encrypted sync for portable UI/editor preferences (`quiet/default`) and S3/R2 storage configs (`storage/default`, preserving sibling app profiles) on Desktop and iOS.
- **Scheme 2 pure-local setup:** Local-only by default with no built-in server URLs; connect or disconnect via `quiet://account/connect` or the monochrome Account settings section.
- **Markdown note links (iOS):** copy and paste links to Pages and Thread entries, insert a link from search or recent notes, and continue a Thread entry in a new draft. Following a link preserves the source note and restores its scroll position on return; note IDs resolve across moves and sync, contextual backlinks are deduplicated, and desktop navigation stays compatible.

### Fixed
- **iOS search:** returning from a note keeps the active results list, filter and scroll position, refreshes on library changes, and lets you dismiss the keyboard with Search, a toolbar button, or a scroll.

## [0.8.13] - 2026-12-26

Quiet 0.8.13 fixes stale background reloads that could undo your latest changes: sync settings, favorites, moves, new pages and page width no longer revert right after you edit them. iOS sync keeps its spinner steady between queued passes, the update progress bar no longer jumps back to 0%, and desktop pages can now wrap text around images.

### Added
- **Text wrap around images:** insert an image and choose how body text flows around it from the layout toolbar on desktop.

### Fixed
- **Sync settings form:** the saved sync configuration is filled in once when Settings opens, so background sync no longer overwrites the provider you picked or what you are typing every 1.5 seconds; the previous sync's "n/m" progress no longer carries into the next pass.
- **Favorites, moves and new pages:** a sidebar refresh triggered by sync that was sent before your action can no longer write the older page tree back when it returns late.
- **Page width:** rapid width switches now settle on the last choice instead of racing.
- **iOS sync:** the Dock sync button's spinner stays on between back-to-back syncs and a second tap queues instead of running two syncs in parallel.
- **Update progress:** after you start an update, the progress bar no longer drops back to 0%, or back to "downloading" after a fast download has finished.
- **Copy pairing URI:** copying twice in a row keeps "Copied" up for the full time instead of clearing it early.

### Improved
- **iOS interface:** icon buttons share fixed hit targets with press feedback, the Settings sheet is regrouped, text inputs and overflow menu buttons are unified, and Chinese and Latin text get automatic spacing with strict line breaks.

## [0.8.12] - 2026-12-21

Quiet 0.8.12 makes numbered lists behave the way you expect: removing a middle item and its leftover blank line rejoins the list and renumbers it, and nested levels now step through 1. → a. → i. The sidebar entry is renamed to a simpler "Search", and desktop popovers get a tighter type hierarchy.

### Improved
- **Ordered list renumbering:** adjacent lists of the same kind merge as soon as an edit makes them touch, so deleting the blank line between two halves of a list yields one continuous 1, 2, 3 sequence. Lists of different kinds stay separate, and untouched parts of the file keep their Markdown byte for byte.
- **Nested list markers:** second-level ordered lists use `a. b.` and third-level use `i. ii.`; saved Markdown is unchanged.
- **Search naming:** "Quick Search" is now "Search" (中文「搜索」) in the desktop sidebar, search dialog, and iOS search sheet and dock.
- **Popover typography:** refined hierarchy and density across desktop popovers.

### Fixed
- **Caret after `Shift+Enter`:** the empty line after a soft break no longer shows an oversized caret stretched to the full line height in WebKit; it now matches the caret height on lines with text.

## [0.8.11] - 2026-12-17

Quiet 0.8.11 refines the header of untitled stream threads in desktop Side Peek and full-page views by removing the oversized redundant timestamp placeholder above Created/Updated metadata and replacing it with a quiet, aligned "+ Add title" action that expands the title input in place on demand.

### Improved
- **Untitled thread header:** stream threads without a title now open directly into their metadata properties with tighter header spacing instead of showing a large bold timestamp placeholder duplicating the Created/Updated rows, while keeping a subtle `+ Add title` control aligned with property icons that reveals the title input inline (`Enter` to save, `Esc` to cancel) and softens `.doc-title-input::placeholder` styling across documents.

## [0.8.10] - 2026-12-16

Quiet 0.8.10 adds native Mermaid diagram and offline KaTeX math rendering (both block and inline equations) styled in Quiet's restrained light and dark palettes, introduces standalone HTML, Print/PDF, and Markdown document export from the page menu so diagrams, formulas, and local images export cleanly, and refines primary/confirm button states and shortcut key alignment across desktop dialogs.

### Added
- **Mermaid diagram rendering (` ```mermaid `):** lazy-loaded native SVG rendering with custom Quiet light/dark palettes, hover-only floating controls (`Code` edit, `Copy`, fullscreen lightbox), `/mermaid` slash command, and lossless Markdown round-trip.
- **Offline LaTeX math (`$$...$$` & `$...$`):** KaTeX display and inline equation rendering with `/math` slash command, inline click-to-edit, and Pandoc-strict parsing that leaves currency amounts like `$10` untouched.
- **Document export:** export any page or external Markdown file from the `···` page menu as a self-contained offline HTML file (with rendered Mermaid SVGs, KaTeX equations, and inlined local images), Print / Save as PDF (`@media print` layout), or clean Markdown.

### Improved
- **Confirm button hierarchy & states:** replaced muddy low-opacity disabled primary buttons with a soft paper surface and muted ink, separated inline `⌘↵` shortcut hints into aligned `--font-kbd` badges, and unified ghost, danger, and pill button spacing and disabled states across modals and settings.

## [0.8.9] - 2026-12-15

Quiet 0.8.9 expands the standalone `quiet` CLI so you can inspect workspaces, list and read pages, atomically append notes, and filter full-text search results directly from the terminal or scripts with a global `--json` output mode.

### Added
- **Standalone `quiet` CLI upgrades:** added `quiet workspaces`, `quiet page list`, atomic `quiet page append`, structured `quiet search` filters, and a global `--json` flag for scripting and agent workflows without opening the desktop UI.

## [0.8.8] - 2026-12-14

Quiet 0.8.8 adds compressed short-video uploads with inline playback, multi-photo and optional original-quality uploads on iOS, more resilient event-driven cross-device sync, and cleaner typography for keyboard shortcut badges and CJK text inside inline code.

### Added
- **Short-video support:** upload compressed short videos with HTTP Range streaming and play them inline across desktop and iOS.
- **iOS photo capture upgrades:** select multiple photos at once, opt into original-quality photo uploads via a quiet inline checkbox in Quick Capture, and benefit from tighter default media compression with a 2 MiB on-demand sync threshold.
- **Resilient multi-device sync:** upgraded desktop and iOS sync to be more event-driven and responsive across devices.

### Fixed
- **Editor focus stability:** interacting with media previews and inline controls no longer unexpectedly triggers the software keyboard or steals cursor focus.
- **Shortcut badge & inline code typography:** keyboard shortcut badges now use the system sans-serif stack for aligned modifier symbols, and inline code uses a `size-adjust` monospace alias at `1em` so CJK characters stay full-sized alongside surrounding body text.

## [0.8.7] - 2026-12-12

Quiet 0.8.7 fixes first-click capture reliability during CJK IME input and hardens desktop startup: launching a second Quiet window focuses the running app and forwards opened Markdown files, Windows reminder toasts use Quiet's registered `app.quiet.desktop` AppUserModelID, invalid startup workspaces recover cleanly, and Windows state migration preserves version history and fired reminders.

### Fixed
- Thread quick-capture & inline edit clicks: fixed first-click save being swallowed during IME composition in inline Thread capture and Quick Capture modal (`compositionend` now syncs `onChange`, submit reads live editor markdown), and deferred blur-triggered collapse across pointer clicks in inline editing and date inputs so adjacent buttons always trigger on the first click.
- Desktop single-instance protection: launching Quiet again or opening a Markdown file from Finder/Explorer/CLI now focuses the running window and forwards file paths to it instead of starting a second process competing on SQLite and file watchers.
- Desktop reminder notifications: Windows toast delivery now registers and uses Quiet's `app.quiet.desktop` AppUserModelID (matching the NSIS Start Menu shortcut) instead of an unregistered `'Quiet'` identifier; macOS notification authorization and delivery errors are now logged instead of silently dropped.
- Startup workspace recovery: opening an inaccessible or corrupt startup workspace now falls back cleanly to the default or recovery workspace instead of panicking on launch.
- Windows state migration & startup page restore: `copy_state_dir_files` now migrates `versions/**` and `fired_reminders.json`, and `startupPageByWorkspace` falls back to legacy `\\?\` verbatim keys on Windows.
- Release & docs: pinned Tauri CLI builds in the release workflow, tightened `manifest_notes()` boundary snapping, logged version snapshot write failures, and aligned README macOS requirement to 11+.

## [0.8.6] - 2026-12-11

Quiet 0.8.6 polishes desktop popovers and floating menus with tighter spacing, crisper alignment, and unified kubai-icons in the update pill, fixes iOS SwiftUI text squishing and edge clipping across the timeline, month scrubber, search, and sheets, and hardens the desktop self-updater and release checks.

### Changed
- Desktop popovers & floating menus (`PageOptionsMenu`, `FollowExternalMenu`, `RecentHistoryMenu`, `StreamMetadataPopover`, `ContextMenu`, and the selection toolbar): refined padding, alignment, typography, and visual hierarchy for a cleaner, more compact feel.
- Replaced Unicode symbols in `UpdatePill` with matching `kubai-icons` SVGs.

### Fixed
- iOS SwiftUI layout: prevented text squishing and edge clipping across `MonthScrubberView`, timeline rows/cards, activity heatmap, search sheet, quick capture, settings, and floating dock.
- Desktop self-updater & release pipeline: preserved `apply.sh` update logs on failure, gated debug updater environment overrides behind debug builds, and verified `Cargo.toml` version alignment during releases.

## [0.8.5] - 2026-12-09

Quiet 0.8.5 fixes Windows path handling across the app: the sidebar, recent history, and external file tabs now show clean folder and file names instead of raw `\\?\C:\...` verbatim paths, Cmd+K path completion recognizes Windows drive letters and backslashes, and saving external Markdown files on Windows no longer hits file-locking errors.

### Fixed
- Windows verbatim path prefixes (`\\?\C:\...`, `\\?\UNC\...`) produced by `fs::canonicalize` are now stripped at the core layer, preventing raw `\\?\` paths from leaking into the sidebar workspace label, tooltips, recent history, followed files, and `explorer.exe` / `cmd` attachment launchers, while automatically migrating existing Windows workspace state (`sync/`, `recent.json`, `followed.json`) from legacy verbatim-hashed state directories.
- Cross-platform path splitting across the sidebar workspace switcher, recent history popover, external file tabs, and Cmd+K path palette: backslash separators (`\`), drive-letter paths (`C:\...`), and UNC paths (`\\server\share`) are now handled consistently alongside POSIX paths.
- Saving external Markdown files on Windows (`save_external_document`) now closes the temporary file handle before `fs::rename`, avoiding `ERROR_SHARING_VIOLATION` failures.

## [0.8.4] - 2026-12-08

Quiet 0.8.4 is a maintenance release: the in-app update prompt now shows the actual highlights instead of being filled up by the fixed trailing sections, the Homebrew cask no longer refuses macOS 11 / 12 (it now matches the app's own 11.0 minimum), and the UI picks up softer translucent hairlines, a 1px top rim highlight on popovers and modals, and smoother button motion.

### Fixed
- In-app update notes (`latest.json` -> `notes`) are no longer cut off by the fixed trailing `Assets` / `Install` / `First run` sections: the release workflow strips those sections before applying the 500-character limit, so the updater prompt shows the changelog itself. Sections are only stripped when such a heading is present — otherwise the behaviour is unchanged.
- The published update manifest no longer overstates the minimum macOS version: `min_os` is now read from `bundle.macOS.minimumSystemVersion` in `tauri.conf.json` (11.0) instead of a hard-coded `13.0`. The lookup is deferred until after the `UPDATE_SIGNING_KEY` early exit, so when `tauri.conf.json` is not at the expected path (sparse checkout, vendored copy, a fork that drops `apps/desktop`) a key-less run and `--help` no longer fail hard.

### Changed
- Homebrew: the cask declares the same minimum macOS version as the app (`depends_on :macos`), so macOS 11 and 12 users are no longer rejected when installing via Homebrew.
- UI polish: translucent hairline borders, a 1px top rim highlight on popovers and modals, tighter heading letter-spacing, and a quintic ease-out curve with a subtle press scale on buttons.

## [0.8.3] - 2026-12-08

Quiet 0.8.3 switches the desktop app and editor icon set to kubai-icons, fixes overdue reminder states so completed tasks and manually dismissed reminders (`!x`) no longer stay active or trigger alerts, and delivers due reminders on macOS via native UNUserNotificationCenter banners with Quiet branding and `Quiet <Page> [TODO]` titles.

### Added
- Manual reminder dismissal (`@(YYYY-MM-DD [HH:mm] !x)`): click a reminder pill to mark it done/dismissed (or restore it) independently of Markdown task checkboxes, persisted cleanly in Markdown and synced with the core SQLite index.
- Native macOS `UNUserNotificationCenter` delivery for due reminders in bundled `.app` builds, displaying the Quiet app icon, foreground banners, and `Quiet <Page>` / `Quiet <Page> [TODO]` titles with the cleaned line snippet.

### Changed
- Migrated UI icons across `@quiet/desktop` and `@quiet/editor-canvas` from `lucide-react` to `kubai-icons` for a consistent icon style.

### Fixed
- Overdue reminder pills inside checked Markdown task items (`- [x] ...`) now reflect the completed state in the editor instead of staying styled as overdue, and completed or `!x`-dismissed reminders are excluded from firing alerts.

## [0.8.2] - 2026-12-07

Quiet 0.8.2 makes Obsidian-style wiki links work: typing `[[Page name]]` in the editor now renders as a clickable internal link that jumps to that page, and `[[Page|Alias]]` lets you show a different label. Your Markdown files keep the plain `[[...]]` syntax, so the same vault stays readable in Obsidian and other editors.

### Added
- Wiki-link syntax `[[Page]]` and `[[Page|Alias]]` in the editor: rendered as internal links with the existing click-through handler, so missing pages show the usual "can't find linked page" toast instead of being created silently.
- Links are indexed for backlinks automatically; `[[Target]]` inside inline code, fenced code blocks or behind a backslash escape is left as literal text.
- Auto-conversion while editing: finishing `]]` or pasting plain-text `[[...]]` turns the text into a link in place.

### Changed
- Round-trip serialization keeps wiki links as `[[Target]]` / `[[Target|Alias]]` (not `[label](pages/Target.md)`), and bold/italic applied around a wiki link stays outside the brackets.

## [0.8.1] - 2026-12-07

Quiet 0.8.1 polishes the Windows NSIS installer with an English / Simplified Chinese language selector, per-user or per-machine installation mode, a dedicated `Quiet` Start Menu folder with shortcuts, and custom branded Quiet header and sidebar artwork. Uninstalling leaves your Markdown vault untouched by default.

### Changed
- Windows NSIS installer (`apps/desktop/src-tauri/tauri.conf.json`):
  - Enabled English and Simplified Chinese (`["English", "SimpChinese"]`) with an interactive language selector (`displayLanguageSelector: true`).
  - Switched `installMode` to `both` so users can choose between Current User and All Users at install time.
  - Grouped Start Menu shortcuts under `Start Menu\Programs\Quiet` (`startMenuFolder: "Quiet"`).
  - Added branded Quiet 24-bit BMP artwork for the installer header (`150×57`) and welcome/finish sidebar (`164×314`), plus matching installer/uninstaller icons (`icon.ico`).
  - Verified uninstaller behavior preserves user Markdown vaults (`%USERPROFILE%\Documents\Quiet` or custom paths) and keeps application-data deletion unchecked by default.
- Formatted existing Rust workspace files with `cargo fmt --all`.
- App icon refreshed to the unified family design.

## [0.8.0] - 2026-12-07

Quiet now supports Windows 10/11 (x64) alongside macOS and iOS: download the NSIS desktop installer (`Quiet_v0.8.0_windows_x64-setup.exe`) or the Windows `quiet` CLI (`quiet-cli_v0.8.0_windows_x64.zip`) from GitHub Releases. Desktop UI chrome, WebView2 local asset loading, file picker, attachment reveal, clipboard file paste, due reminder notifications, and `quiet open` now work natively on Windows. Existing macOS vaults and settings are untouched.

### Added
- Windows 10/11 (x64) desktop build & release pipeline: NSIS per-user installer (`Quiet_v*_windows_x64-setup.exe`) and Windows CLI archive (`quiet-cli_v*_windows_x64.zip`), published alongside macOS artifacts and included in `latest.json` (`windows-x86_64`) and `SHA256SUMS.txt`.
- Windows CI matrix (`windows-latest`) running `cargo test --workspace` and `cargo check --workspace --all-targets`.
- Native Windows integrations in desktop & CLI: WebView2 `http://quiet-asset.localhost/` asset URL resolution/normalization, native Markdown file picker, File Explorer attachment open/reveal, clipboard file paste, Windows Toast reminder notifications, `~\` path expansion, and `quiet open <file>`.

### Changed
- Desktop titlebar chrome automatically removes the macOS traffic-light left inset on Windows and other non-macOS platforms.
- Updated `README.md` and `README.zh-CN.md` with Windows installation instructions, shortcut notes, and cross-platform development prerequisites.

## [0.7.0] - 2026-12-05

Quiet 0.7 speaks your language: Settings → Appearance now has an interface language switch with three choices — System (follows macOS), English, and 中文. Sidebar, timeline, dialogs, toasts and the editor's slash/formatting menus all follow instantly, and the choice survives restarts. It defaults to System, so nothing changes until you switch. Your Markdown files and existing settings are untouched.

### Added
- Interface language switch (`Settings → Appearance → Language / 界面语言`) with `System` (default, follows the macOS locale), `English`, and `中文`; the preference persists in `localStorage["quiet.language"]`, syncs `<html lang>`, and is cleared by `Reset to defaults`.
- English and Simplified Chinese message catalogues for the desktop app (`apps/desktop/src/i18n/`) and for `@quiet/editor-canvas` (slash command menu, formatting bubble menu, image lightbox).

### Changed
- Every desktop view and dialog now reads its strings from the shared catalogue: sidebar, timeline, document view, page options, properties panel, activity heatmap, search, quick capture, version history, sync settings, context menus, and toasts.
- English is now the fallback locale for non-Chinese systems (previously the interface was Chinese-only).

## [0.6.1] - 2026-12-04

Quiet 0.6.1 adds global and per-page Linked References visibility toggles, replaces native date/time pickers with a plain-text input matching your global date format (default `YYYY/MM/DD HH:mm`), restores a bolder Bell reminder icon, and separates `@` (inline mentions) from `/link` (page links). Note: upgrading from 0.5.x rebuilds the local search index once on first launch (schema v2 → v3); your Markdown files are untouched.

### Added
- Global Linked References visibility toggle in Settings (`showLinkedReferences`, enabled by default) and per-page tri-state override (`page_linked_references` in Page Options).
- Dedicated `/link` slash command with a standalone page picker for inserting page links.

### Changed
- Replaced native `<input type="date">` / `<input type="time">` controls in the reminder popover with a single plain-text input that parses and formats dates using your global `dateFormat` setting.
- Set default date format to `YYYY/MM/DD HH:mm` (e.g. `2026/12/05 09:30`) and limited Date format settings to separated presets (`YYYY/MM/DD`, `YYYY-MM-DD`, `MMM DD`), falling back legacy compact/custom values to default.
- Restored the `Bell` icon with a bolder stroke for reminders across pills, popover, `@` menu, and `/remind`.
- Inline date/reminder pills now match the surrounding prose size and baseline (previously rendered
  smaller and sat above the text line).
- Scoped `@` menu strictly to inline mentions/dates while moving page linking to `/link`.
- Declared macOS `minimumSystemVersion` (`11.0`) in the Tauri bundle configuration.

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
