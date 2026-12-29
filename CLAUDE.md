# CLAUDE.md - AI Development Guide for hihat

## Project Overview

**hihat** is a minimalist offline music library player for macOS built with Electron 42, React 19, and TypeScript. It targets audiophiles who want a modern, dark-mode, ad-free iTunes replacement with gapless playback and large library support.

- **Repository**: `johnnyshankman/hihat`
- **License**: MIT
- **Default branch / PR target**: `main` (active development happens directly on `main` via feature branches)

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop runtime | Electron 42 (frameless window, custom title bar) |
| Frontend | React 19, MUI 9 (`@mui/material`, `@mui/icons-material`) |
| Routing | React Router 7 |
| Server state | TanStack Query 5 (`@tanstack/react-query`) — owns all DB-backed IPC data |
| Client state | Zustand 5 (3 stores: library, settingsAndPlayback, ui) — UI/playback runtime only |
| Table / virtualization | `@tanstack/react-table` + `@tanstack/react-virtual` (renderer-side, custom `VirtualTable`) |
| Audio engine | Gapless-5 (maintained fork `johnnyshankman/Gapless-5`, installed as `@regosen/gapless-5`, runs in renderer) |
| Tag writing | `node-taglib-sharp` (main process) |
| Database | sql.js (in-memory SQLite compiled to WASM, persists to disk on every write) |
| Build tooling | Webpack 5, TypeScript 5.8, Electron React Boilerplate |
| Testing | Jest + Testing Library (unit), Playwright (E2E with Electron) |
| Package manager | npm 11+ / Node 24+ |

## Project Structure

```
src/
  main/                     # Electron main process
    db/index.ts             # sql.js database wrapper (adapts to better-sqlite3-like API)
    db/atomicWrite.ts       # Crash-safe file replace (temp + fsync + rename)
    ipc/handlers.ts         # Domain handler implementations (tracks, playlists, settings, etc.)
    ipc/register.ts         # Typed IPC dispatch — single source of truth for channel registration
    ipc/validateSender.ts   # Sender-frame validation for every ipcMain.handle call
    ipc/backupHandlers.ts   # Library backup: keeps a folder an exact copy of the library
    library/scanner.ts      # Music file scanner and metadata extractor
    library/folderChange.ts # Pure song matching for a music folder change
    library/libraryTask.ts  # One-at-a-time lock for scan/import/backup, interrupted-task marker
    library/backupPlan.ts   # Pure backup diff (new/changed/moved/removed), NFC-normalized paths
    library/backupSync.ts   # Lists folders, applies a backup plan (atomic copies, trash, marker)
    migration/v1ToV2.ts     # v1 -> v2 data migration
    main.ts                 # App entry, window creation, protocol registration
    menu.ts                 # macOS menu bar
    miniPlayer.ts           # Mini player window management
    preload.ts              # contextBridge exposing window.electron.*
    util.ts                 # Path resolution utilities
  renderer/                 # React renderer process
    components/             # React components (Library, Player, Settings, VirtualTable, etc.)
    hooks/                  # App-level hooks (library task events, list keys, shortcuts)
    queries/                # TanStack Query hooks — server state owner
      client.ts             # QueryClient setup
      keys.ts               # Centralized query key factory
      tracks.ts, playlists.ts, settings.ts, library.ts, albumArt.ts,
      fileSystem.ts, dialogs.ts, app.ts                # Per-domain query/mutation hooks
      scanCompleteInvalidator.ts                       # Cross-cutting cache invalidation
      useLibraryReady.ts                               # Library bootstrap gating
    stores/                 # Zustand stores (UI/playback runtime state only — NOT server data)
      libraryStore.ts                # Library/playlist view state, artist filter, indexed lookups
      settingsAndPlaybackStore.ts    # Playback runtime (currentTrack, position, shuffle/repeat),
                                     # Gapless-5 player instance, in-memory settings cache
      uiStore.ts                     # Notifications, currentView, artistBrowserOpen
      libraryTaskStore.ts            # Mirror of the running scan/import/backup for LibraryTaskPanel
      types.ts                       # Store type definitions
    utils/                  # Utility modules
      audioPlayer.ts        # Audio player utilities
      playbackTracker.ts    # Play count threshold tracking
      sortingFunctions.ts   # Table sorting logic
      tableConfig.tsx       # @tanstack/react-table column definitions
      trackSelectionUtils.ts # Next/prev track finding, shuffle, MediaSession
      formatters.ts         # Duration/date formatting
    styles/                 # Theme and CSS
  types/                    # Shared TypeScript types
    dbTypes.ts              # Track, Playlist, Settings interfaces
    ipc.ts                  # IPC channel names, request/response types (typed end-to-end contract)
    smartPlaylists.ts       # Smart playlist definitions with stable IDs
e2e/                        # Playwright E2E tests
  fixtures/                 # SQL fixture files and test audio files
.erb/                       # Electron React Boilerplate configs (webpack, scripts)
```

## Key Architecture Patterns

### IPC Communication
- Renderer accesses main process exclusively through `window.electron.*` (exposed via `contextBridge` in `preload.ts`)
- All IPC channels are typed end-to-end in `src/types/ipc.ts` (`IPCRequests` / `IPCResponses`). Adding a channel without updating these types will fail typecheck.
- Handlers implemented in `src/main/ipc/handlers.ts`, registered through the typed dispatcher in `src/main/ipc/register.ts`
- Every `ipcMain.handle` is wrapped by `validateSender.ts` to reject calls from non-trusted frames

### Server State (TanStack Query)
- **All DB-backed data lives in TanStack Query, never Zustand.** Tracks, playlists, settings rows, smart playlist contents, album art, etc. — fetched and cached via hooks in `src/renderer/queries/`.
- Query keys are centralized in `queries/keys.ts` so invalidation patterns stay consistent.
- Mutations call `window.electron.*` IPC, then invalidate the relevant keys. The `scanCompleteInvalidator` listens for `library:scanComplete` and invalidates the right keys when scans finish.
- Zustand stores must not duplicate or shadow query data. If you find yourself copying server data into a store, you're in the wrong place — read it from the query.

### Database
- sql.js loads SQLite into WASM (no native bindings needed)
- Custom wrapper in `db/index.ts` adapts sql.js to a better-sqlite3-like API (`prepare().get()`, `.all()`, `.run()`)
- **Every write auto-persists to disk** (`fs.writeFileSync` after each mutation)
- Separate dev/prod database directories (`{app.getName()}-dev` vs `userData`)
- Tables: `tracks`, `playlists`, `settings`
- Migrations run on startup via `addColumnIfNotExists()`
- Smart playlists use stable `smartPlaylistId` for identification (prevents duplicates on rename)

### Songs and Albums views
- The library has two views, picked in the sidebar and stored in `settings.libraryViewMode` (`table` / `albums`). Playlists are always tables: they have an order of their own.
- Write the setting with `setLibraryViewMode()`, which updates the cache synchronously so a newly mounted Library never flashes the other view.
- Songs and Albums each keep their own scroll position (`libraryStore.lastViewedTrackIds`) and selection. Nothing done in one may move or select anything in the other.
- Playback order follows the view on screen. `getFilteredAndSortedTrackIds` and `AlbumView` both use `filterTracks` + `groupTracksByAlbum`; keep it that way or Next will disagree with the screen.
- `AlbumView` is virtualized by album segment. All heights are computed in `utils/albumLayout.ts`, never measured, so if you change the header or row CSS, change the numbers there too.
- Album edits apply to the whole album, even when a filter hides some of its songs.

### Keyboard and Screen Readers
- **Song lists** are one Tab stop: the whole table in `VirtualTable`, each album's songs in `AlbumView` (after that album's buttons). The list keeps the focus and names the active row through `aria-activedescendant` (`hooks/useTrackListKeyboard.ts`): rows are virtualized, so a focused row would lose focus when it scrolls away. `Browser` columns work the same way.
- **The focus ring** comes from `focusRing` in `materialTheme.ts` and covers every MUI control. Don't remove an outline without drawing another one.
- **Icon buttons need an `aria-label`** (a string `Tooltip` title also counts). Icons themselves are hidden from screen readers.
- **When a control disappears with focus on it** (closing search, the sidebar, a notification), move focus with `focusByTestId`.
- **F6 / Shift+F6** move between the sidebar, the music and the player (`useAreaKeys`), each a labeled landmark. A long list must never be the only way to reach something.
- **Dividers** between panels are focusable `role="separator"`s that resize with the arrow keys (`valueAfterKey`).
- **Small buttons** keep their size but spread `hitAreaSx`, which makes them at least 24x24 to click. Leave that much room between them.
- **Contrast:** don't dim text with `opacity`; `text.secondary` is already as faint as it can be. Text needs 4.5:1, outlines and icons 3:1, in both themes.
- **Space** plays and pauses through `usePlayPauseKey`, not a menu accelerator, which would also catch spaces typed into text fields.
- **Motion:** `settings.reduceMotion` or the macOS setting turns off CSS animations (`App.css`). Animation driven by JavaScript must check both itself. Nothing may move while the music is paused.
- **Enforced on PRs:** `e2e/accessibility.spec.ts` runs axe (WCAG 2.2 A and AA) on every main screen in both themes, and backs the claim in the README. Add new screens, menus and dialogs to it, and fix what it finds instead of turning rules off. axe can't judge everything, so the rules above still apply.

### Client State (Zustand 5)
Zustand stores hold **UI and playback runtime state only**. Server-owned data (tracks, playlists, settings rows) lives in TanStack Query — see the section above.

- **libraryStore**: library/playlist view state, artist filter, indexed lookups (Map-based O(1)) over the currently-rendered track list
- **settingsAndPlaybackStore**: playback runtime (currentTrack, position, shuffle/repeat, history), Gapless-5 player instance, in-memory caches of settings rows that need synchronous reads from non-React contexts
- **uiStore**: notifications, currentView, artistBrowserOpen

#### When to subscribe (`useXStore(selector)`) vs read at call time (`useXStore.getState()`)

When a component pulls anything out of a Zustand store — whether that's reading a state slice, displaying it, or **invoking an action** — the access pattern depends on **where the access happens**, not on whether you're reading data or calling a mutator. (Invoking an action is itself a read: you pull the function reference out of the store, then call it. The rule below treats both the same.) Get this wrong and you either pay for subscriptions you don't need, or you reintroduce stale-closure bugs inside effects.

**Use a top-level selector** — `const x = useXStore((s) => s.x);` near the top of the component — when the value is read **or the action is invoked** in any of:
- JSX render output
- Callbacks bound directly to JSX elements (`onClick`, `onChange`, `onClose`, `onConfirm`, drag handlers, etc.)
- `useMemo` / `useCallback` bodies whose result feeds JSX
- Anywhere else that should trigger a re-render when the slice changes

**Use `useXStore.getState().x` at call time** — inside the body of the function that needs it — when the value is read **or the action is invoked** **only** in any of:
- `useEffect` bodies and their cleanup functions
- Listeners attached to non-React sources (IPC handlers, `document.addEventListener`, MediaSession callbacks, etc.)
- Async handlers that fire long after mount and don't drive renders themselves

**Why it matters:**
1. Every top-level selector creates a Zustand subscription for the lifetime of the component — one closure, one listener slot, one shallow compare per store update. For state values you want this (re-render on change). For actions it's technically a no-op (Zustand action references are stable, so the selector returns the same value and never schedules a render), but you still pay the per-update cost and you add noise: an extra binding, an extra dep-array entry, one more thing for the next reader to track.
2. Inside a `useEffect` or async event handler, a top-level selector also captures its value into the effect's closure at render time. For state *values* that means stale reads — `getState()` reads the latest value at the moment the event fires, with no stale-closure trap.
3. For actions specifically, both patterns are functionally equivalent (the reference is stable), so the choice comes down to subscription cost and component clarity.

**If a value is read in both render-driving code and inside an effect, declare it once as a top-level selector and use the variable inside the effect.** Add it to the effect's dep array — Zustand action references are stable, so the effect still only runs once on mount for action-only deps, and ESLint stays happy. Splitting the same action between a top-level selector and a `getState()` call in the same component is a smell — pick one.

**Cross-store reads:** stores access other stores exclusively via `useXStore.getState()` (lazy `require()` if a circular import is involved — see `uiStore.setBrowserOpen`). React hooks aren't available inside store modules, so `getState()` is the only option there.

### Background Library Tasks (rescan, import, backup)
- Run in the main process without blocking the UI; progress shows in `LibraryTaskPanel` (bottom-right, above the player). No modal dialogs.
- **One at a time**, enforced in `library/libraryTask.ts` (`runExclusive`). While one runs, the main process also rejects music folder changes and `resetTracks`/`resetDatabase`; the UI disables the same controls.
- **The visible library changes once, at the end.** During a scan/import, `tracks:getAll` serves a snapshot taken when the task started, and renderer track mutations patch the cache instead of refetching. `library:scanComplete` triggers the single refresh, then `reconcileWithLibrary()` stops playback if the current song is gone and re-preloads next-up if it changed.
- Renderer state mirrors main-process events (`library:taskStarted` / `library:taskEnded` / progress); `useLibraryTaskEvents` rehydrates from `library:getTaskState` after a reload.
- **Crash safety:** every DB write goes through `writeFileAtomic`; a last-known-good `.bak` is refreshed each launch and used if the DB can't be opened (the bad file is moved aside, never deleted). A marker file records a running task; if it survives to the next launch the panel offers to finish it. Imports copy via `*.hihat-partial` + rename. Quitting mid-task prompts first, then stops the task at a checkpoint and flushes writes.
- **Task kinds** (`scan`, `folderChange`, `import`, `backup`) are discriminated unions in `src/types/ipc.ts`. A task's inputs live in `LibraryTaskRequest` (also what the marker stores) and its outcome in `LibraryTaskResult`; branch on `kind`, never on whether an optional field is set. All three music-reading tasks share `processInBatches` in `scanner.ts`; scan and import also share `addFilesToLibrary`.
- **Changing the music folder** (`changeLibraryFolder`, its own `library:changeFolder` channel) reads the new folder into memory, matches songs to the current library (`library/folderChange.ts`: same file, then same tags, then same relative path and length for songs still unmatched), then swaps tracks, playlists and `libraryPath` in one write (`db.replaceLibrary`). Matched songs keep their track id, so playlists and playback state follow. Interrupted or failed changes leave the old library untouched, including when any file or folder can't be read (it would look like a missing song) or the final write fails. Never save `libraryPath` separately when a library exists.
- **Backup is a sync, not an rsync.** It makes the backup folder an exact copy of the library: new and changed files are copied, moves become renames, and files no longer in the library go to `.hihat-trash/<run>/` in the backup (emptied after the next successful run), never deleted outright. A `.hihat-backup` marker file marks folders hihat keeps in sync; an unmarked non-empty folder, or one where the user chose to keep extra files, is only cleaned after the user agrees. On drives that ignore case (macOS default, exFAT), names are matched case-insensitively and case-only renames are applied as renames. The run refuses if the music folder looks disconnected, and asks before unusually large removals.
- E2E: `TEST_SCAN_BATCH_DELAY_MS` (TEST_MODE only, read per scan batch and per backup copy) slows scans and backups so specs can act mid-task; `TestHelpers.setScanBatchDelay` changes it at runtime.

### Audio Playback
- Gapless-5 player runs in the **renderer process** (owned by `settingsAndPlaybackStore`); there is no main-process playback service.
- Player initialized lazily in `initPlayer()`
- Two-track queue pattern: current track + pre-loaded next track for gapless transitions
- Custom `hihat-audio://` protocol registered in main process for file access (`hihat-audio://getfile/{encodedPath}`)
- Play count tracked via `playbackTracker.ts` with duration-based threshold (not simple play/complete)
- MediaSession API integration for OS media controls (silent audio element trick)
- Repeat modes: `off`, `track`, `all`. `track` is implemented via Gapless-5's native `singleMode` — we cannot replicate it on top of Gapless-5 without breaking gapless continuity (the library loops the decoded buffer directly via `AudioBufferSourceNode.loop`).
- Shuffle with navigable history (up to 100 tracks)

### Gapless-5 Fork
- hihat depends on a **permanently maintained fork** at `johnnyshankman/Gapless-5`, not on upstream `regosen/Gapless-5`. The fork adds output device routing (`sinkId` option, `setSinkId()`), which won't be sent upstream: `AudioContext.setSinkId` is Chromium-only, and upstream is meant to work the same in every browser (see PR #146 discussion). Electron is Chromium, so it works fully for hihat.
- `package.json` pins the fork by **tag** (`github:johnnyshankman/Gapless-5#v<upstream-version>-hihat.<n>`), never by branch.
- Fork workflow: land changes on the fork's `main`, tag a new `-hihat.<n>` release, then bump the tag in hihat. Pull upstream changes into the fork with `git merge upstream/main` (no rebasing, so pinned commits stay valid).
- After changing the tag, a plain `npm install` won't re-resolve the git dep. Run `rm -rf node_modules/@regosen/gapless-5 && npm install "@regosen/gapless-5@github:johnnyshankman/Gapless-5#<tag>" --prefer-online`.
- Generic bug fixes that upstream could use should be PR'd to `regosen/Gapless-5` from a branch off `upstream/main`, so the fork-only changes don't come along.

### Smart Playlists
- Defined in `src/types/smartPlaylists.ts` with stable IDs
- 3 built-in: Recently Added, Recently Played, Most Played (limit 50 each)
- Track lists computed dynamically via SQL queries, not stored

## Code Style & Lint Rules

- **No `console.log`** - only `console.error` and `console.warn` allowed (ESLint: `no-console`)
- **JSX props sorted alphabetically** (ESLint: `react/jsx-sort-props`)
- **Single quotes** (Prettier)
- **TypeScript strict mode** enabled
- Unused vars must be prefixed with `_` (e.g., `_event`)
- ESLint extends `erb` config with `@typescript-eslint` plugin

## Commands

```bash
npm run start          # Dev mode with hot reload
npm run build          # Production build (main + renderer)
npm run lint           # ESLint check
npm run lint:fix       # ESLint auto-fix
npm run typecheck      # TypeScript type checking (tsc --noEmit)
npm run test           # Jest unit tests
npm run test:e2e       # Playwright E2E tests
npm run package        # Build + package Electron app
```

## Version Bumps

A global version bump touches **exactly four files**, no more and no less:

- `package.json` (root)
- `package-lock.json` (root)
- `release/app/package.json`
- `release/app/package-lock.json`

The root pair is what tooling, dev scripts, and CI read. The `release/app/` pair is what `electron-builder` reads when producing the packaged app — if you forget to bump it, `npm run package` will happily produce artifacts named with the **old** version.

Easiest path:

```bash
npm version <patch|minor|major> --no-git-tag-version           # bumps root pair
(cd release/app && npm version <same> --no-git-tag-version)    # bumps inner pair
npm install                                                    # sanity-check both lockfiles
```

The final `npm install` is just a sanity check that both `package.json` / `package-lock.json` pairs are well-formed; it should be a no-op aside from re-validating the lockfile.

## CI/CD

- **PR Check** (`.github/workflows/prcheck.yml`): runs on every `pull_request`
  - `Typecheck, Lint & Build` job (Linux, so it doesn't use up scarce macOS runners): `npm ci` -> `typecheck` -> `lint` -> `build` -> unit tests
  - `E2E Tests` job: the whole Playwright suite on a single macOS runner (macOS runners are scarce, so it isn't sharded). Keep the suite small: every test adds to PR check time. A failed run uploads its HTML report + traces as an artifact
- **Build** (`.github/workflows/build.yml`): runs on push to `main`, ubuntu runner
  - `npm ci` -> `lint` -> `build`
- **Release** workflows for GitHub releases with DMG artifacts

## E2E Testing

- Playwright tests in `e2e/` directory
- `ElectronHelper` class manages dev server + Electron app lifecycle
- SQL fixture databases (`e2e/fixtures/*.sql`) with template path substitution
- Test audio files in `e2e/fixtures/test-songs-large/`
- Uses `TEST_MODE=true` and `TEST_DB_PATH` env vars to isolate test database

### ALWAYS rebuild before running e2e tests

**You must run `npm run build` before `npm run test:e2e` whenever source has changed.** The e2e harness launches Electron against the compiled output in `dist/` and does **not** hot-reload. Running `test:e2e` against a stale build will silently test the previous version of the code — green results do not mean anything until a fresh build has been produced. This is a hard prerequisite, not a recommendation: a passing run against a stale build is indistinguishable from a passing run against the current source, and you will ship bugs.

### Visual verification of frontend work

**To visually verify frontend changes, use the Playwright e2e system** — write or extend a spec that navigates to the relevant view, takes a screenshot via `TestHelpers.takeScreenshot`, and then read the screenshot back to inspect it. Do **not** claim a UI change is verified from `npm run start` output, from reading the source, or from manually "checking in dev" — those don't produce reviewable artifacts and don't exercise the production build path.

This pairs directly with the rebuild rule above: because e2e runs against the compiled bundle, screenshot verification must be preceded by `npm run build`. The full loop is: edit → `npm run build` → run (or write) a spec that drives the UI and calls `TestHelpers.takeScreenshot` → Read the screenshot file → iterate.

### README screenshots

The README images live in `screenshots/`. When the UI changes, retake them to match the existing image as closely as possible: same file name, size, songs, playing track and position. Look at the old image first and copy its scene.

**Use real songs, but never the real library file.** The old images show the maintainer's main library, not the small dev one (`hihat-dev`).

1. `npm run build`, so the shot shows current code.
2. Copy `~/Library/Application Support/hihat/library.db` to a temporary folder outside the repo. Playing songs writes play counts, so never launch against the original.
3. In the copy's `settings` row, set the columns, widths, sort, `sidebarWidth` (200) and `libraryViewMode` to match the old image. Remove playlists that aren't in the old image: they're personal, and the README is public.
4. Launch `release/app` with a throwaway Playwright script (`_electron.launch`), not a committed spec:
   - env: `NODE_ENV=test`, `TEST_MODE=true`, `TEST_VISIBLE=true`, `TEST_DB_PATH=<the copy>`
   - arg: `--user-data-dir=<temporary folder>`, so it doesn't share the installed app's profile
5. Set the window to 1053x665. Start the song from the full list (starting it from search results greys out Next), seek, pause, scroll to match, and move the mouse away so nothing is highlighted.
6. Capture with `page.screenshot()`. It has no window frame, so put it inside the old image's frame:
   - The main window images are 1165x777, with the window at (56, 38).
   - Replace only the pixels inside the window's 1px edge. Keep the old edge, rounded corners, shadow and transparency.
   - Convert the capture from sRGB to the old image's embedded color profile, and save with that profile.
   - `screencapture -l<window id>` would capture the frame directly, but only works if the terminal has Screen Recording permission.
7. Read the final image and compare it with the old one. Then delete the library copy and temporary profile.

Some images differ in size or have no profile (e.g. the Settings ones are 2272x1680), so measure the old file first. Include before/after images in the PR.

## Important Conventions

1. **Never use `console.log`** — use `console.error` for errors, `console.warn` for informational logging
2. **Sort JSX props alphabetically** — enforced by ESLint
3. **IPC namespace pattern**: `window.electron.{domain}.{method}()` (e.g., `window.electron.tracks.getAll()`)
4. **Server state lives in TanStack Query, not Zustand.** DB-backed IPC data (tracks, playlists, settings rows) is read via hooks in `src/renderer/queries/`. Stores are for UI/playback runtime only. If a feature needs both, the source of truth is the query.
5. **Settings changes go through `saveSettings()`** in `queries/settings.ts`. It updates the TanStack Query cache right away and saves to disk once things settle: every save rewrites the whole database and blocks the main process, which also delivers mouse input, so a save must never land mid-drag or mid-animation. Don't write through stores. Use the `useUpdateSettings` mutation only when the caller must wait for the save. Settings coupled to the audio engine (`volume`, `selectedAudioOutputDeviceId`) are changed by `settingsAndPlaybackStore` actions (`setVolume`, `setSinkId`), so the engine and the cache update together.
   - **Sliders** use `useSliderDraft`: the drag stays local, and the app hears about it on release.
6. **Frameless window**: custom title bar component, `frame: false` in BrowserWindow config
7. **Audio protocol**: files served via `hihat-audio://getfile/{encodedPath}`
8. **Database writes are synchronous and blocking** — every `exec()` and `run()` call writes to disk immediately
9. **No responsive sizing on the player bar.** Transport icons and spacing must be constant across all window widths — no `isXsScreen` logic, no MUI breakpoint objects on transport controls.
10. **Refactor branches branch from `main`, not from in-flight feature branches.** Multi-step refactors land as a single bundled PR, not stacked diffs.

### Visual / behavioral verification
- Frontend changes are verified through Playwright + `TestHelpers.takeScreenshot` against the built `dist/` bundle. Reading source, eyeballing `npm run start`, or "checking in dev" do not count.
- For refactors, run a targeted subset (`npx playwright test e2e/<spec>.spec.ts`) rather than the full suite, unless the change is broad enough to warrant it.
- Don't add e2e regression specs for one-shot bug fixes by default — judge recurrence risk first.

## Context Summary

This is a production desktop music player app. Changes should prioritize:
- Stability and correctness over cleverness
- Offline-first behavior (no network dependencies)
- macOS-native feel (frameless window, media key integration)
- Performance with large libraries (indexed lookups, virtualized lists)
- Gapless audio playback integrity
