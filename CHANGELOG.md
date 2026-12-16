# Changelog

## 0.3.4

### Added

- **Desktop Maintenance card (`desktop-maintenance`)**:
  - New shipped card on the homepage wall to inspect and control DSH Desktop lifecycle maintenance without any resident polling process.
  - Shows Cookies DB size & exit-cleanup armed status, crash log and cookie backup counts/reclaimable totals, and DSH window maximization status.
  - Provides persisted toggles (`<storageRoot>/desktop-maintenance.json`) for exit `dsh-auth-*` cookie pruning, startup crash-log/backup cleanup, startup DSH window auto-maximization, and retention counts (`crashKeep`, `backupKeep`), plus one-click manual clean and maximize buttons.
- **DSH-only startup window maximization (`lib/host/desktop-maintenance.js`)**:
  - Integrates the DSH-only half of `watch-and-maximize.ps1` into the plugin host (Windows): maximizes `DeepSeek Harness` once on startup without fighting manual restore/minimize and without touching any other application.
  - Adds `homepage/desktopMaintenanceState`, `homepage/desktopMaintenanceSave`, and `homepage/desktopMaintenanceRun` endpoints.

## 0.3.3

### Added

- **Session archive & cascading delete (merged from `dsh-cockpit`)**:
  - Vendors `@michengai/dsh-archive-manager` (Apache-2.0, `vendor/archive-manager/`) and mounts its host overlay and client UI, keeping the archived conversations entry point unchanged at **Settings → Archived Sessions** (`settings.section`, `archived-sessions`).
  - Preserves search, filter, preview, favorite, single/batch restore, archive-by-project, log diagnosis/repair, and right-click context menu cascading session delete.
  - Omits the duplicate archive-page empty-session cleanup block and HTTP route; keeps the homepage **Ghost & Empty Sessions** card, which delegates to the mounted `workspaceRegistry` for archive-consistent deletion.
- **DSH Desktop profile exit maintenance (`lib/host/desktop-maintenance.js`, `lib/host/cookie-prune-worker.mjs`)**:
  - Replaces the external resident exit-cleanup script with an event-driven, zero-idle-overhead host lifecycle hook: deferred one-shot cleanup of old `crash-*.log` reports (keeps newest 3) and cookie backups (keeps newest 5), plus a bounded detached one-shot Node.js `node:sqlite` worker on exit that waits for DSH Desktop to close before pruning loopback `dsh-auth-*` cookies to prevent HTTP 431 startup auth failures.
- **Homepage plugin version on the DSH Core card**:
  - Displays the running `dsh-omihompage` version (`v0.3.3`) in both the compact card preview and the expanded detail view (reported by `homepage/dshLocal` with build-time fallback).

### Performance

- **Client CPU & GPU**:
  - Added a shared `visibilitychange` observer that pauses all `useRemote` polling timers, `useClock` timers, and infinite CSS animations while the window/tab is hidden, resuming smoothly when visible again.
  - Eliminated redundant pre-fetch and unchanged-payload React re-renders on silent background polls in `useRemote`.
  - Fixed `auto-continue` and `ghost-sessions` card `useRemote` options (`refreshMs` / `busy`) and added missing `paused` forwarding to `dshLocal` in the DSH Core preview.
- **Host disk, memory & CPU**:
  - Skipped spawning `git` subprocesses for workspaces whose directory is `missing-dir`; tuned `projects` collector TTL (`15s → 45s`), `hygiene` (`120s → 300s`, `STAT_BATCH 64 → 32`), and `toolUsage` (`60s → 120s`).
  - Added `(mtimeMs, size)`-keyed in-memory caches for `tool-usage.json` and `home-state.json` to eliminate repeated disk reads and `JSON.parse` overhead on steady-state polls.
  - Rewrote `estimateTokens` as a zero-allocation `charCodeAt` loop.
  - Trimmed bulky per-core arrays and static metadata from `device` history ring entries, lowered default history cap (`120 → 60`), and cached default `statfs` disk probes for 30 s.
  - Ensured `collector.dispose()` runs cleanly on plugin fiber disposal.

## 0.1.0

The first version meant for other people to install: no hard dependency, one
source of truth for the endpoint surface, and the host contracts read
defensively so a DSH update cannot silently break the plugin.

### Standalone

- **No hard dependencies.** `package.json` declares none: `@deepseek-ai/schemastery`
  is imported defensively and `undici` moved to `optionalDependencies`. The
  configuration schema has a built-in fallback, so the Plugins-page switch exists
  on a host that does not provide the peer; without `undici` a GitHub request uses
  the runtime `fetch` (verified: HTTP 200, only the Windows system-proxy follow is
  lost). `test/standalone.mjs` loads and mounts the whole host half with the
  dependency tree physically moved away.
- The unused `@deepseek-ai/cordis` peer is gone; it was never imported.

### Modularity

- `lib/host/endpoints.js` is the single source of truth for the endpoint surface.
  The service object and the typert declaration both derive from one table grouped
  by domain, so an endpoint can no longer exist in one and be missing from the
  other — the class of bug where a method worked locally and vanished in the
  browser. `test/endpoints.mjs` holds the two to that.
- `lib/host/config-schema.js` owns the configuration schema and its fallback.

### Compatibility hardening

- `ctx.provide` and `ctx.inject` are guarded: a host that renames or drops either
  leaves the plugin mounted instead of failing at load.
- The client `apply` checks for the slot service and degrades with a message rather
  than throwing when a host does not provide it.
- The generated client header listed two card modules that no longer exist; the
  stale list is corrected at its source.

### Carried over from this series

- Fourteen cards on a measured, freely sized wall (0.0.3).
- GitHub as four cards only, with no separate settings page (0.0.1).
- Native sidebar behaviour restored: the plugin never occupies
  `sidebar.workspaces` (0.0.2).
- Storage inventory 4.5x faster (0.0.4) and a device read that no longer blocks
  for seconds on its slowest probes (0.0.5).

## 0.0.5

A full review pass over the whole project, plus the device read no longer
blocking on its slowest probes.

### Fixed

- **The device card no longer waits seconds for its first reading.** A cold GPU or
  temperature probe on Windows is a PowerShell/WMI call, measured here at 6.1 s and
  budgeted up to 8 s. Both now report a `pending` block on the first read and warm
  the cache for the next sample: the first read went from 6100 ms to 323 ms and the
  second answers the finished GPU and temperature in 1 ms. CPU was idle-spinning for
  that window before; it no longer does.

### Security review

Reviewed and found sound (no change needed):

- Every child process is spawned with an argument array and no shell. The install
  script quotes through a tiny allowlist, and a version/ref reaches a path only
  after `sanitizeVersion()`.
- The ZIP reader for source inspection bounds each entry to 200 KiB and the total to
  512 KiB, verifies the inflated length against the declared size, and checks the
  CRC before decoding.
- The storage walk never follows or measures a link, and still resolves every
  category root before descending.
- The GitHub read cache is capped at 64 entries, the device history ring is capped by
  `historyLimit`, and the credential file is written `0600` through a temp + rename.

### Performance

- The device probe result is reused for its TTL, and the history sampler stays on
  the cheap path (`gpu: false, temperature: false`), so no subprocess runs per poll.

## 0.0.4

The probe modules do less work per reading, with the same numbers.

### Performance

- **Storage inventory: 1064 ms to ~237 ms on a 7 200-file home (4.5x).** The walk
  called `realpath` on every directory and awaited one `lstat` per file. Only a
  link can leave the home, and file sizes are now measured in bounded batches of
  64. The per-directory sort, which never reached the result, is gone.
- **Projects: two rounds of git child processes per repository instead of three.**
  The log and worktree queries only need `status` to have confirmed a repository,
  so they run together.

### Tests

- The inventory walk is asserted to resolve links only for the category roots and
  to measure files concurrently; the project probe is asserted to overlap its two
  optional queries.

## 0.0.3

The size editor is free-form and the wall sizes itself to the machine.

### Added

- The size editor lists **every** width x height a card allows instead of five fixed
  shapes, and shows the current column count next to each choice.
- A card size bound is now honoured up to 6 x 6. Writes are clamped to the card's own
  declared range rather than to a global ceiling of four.
- The wall measures its own width and derives its column count from it (roughly one
  column per 210 px, from 1 to 6). The width breakpoints that guessed from the window
  are gone; they overrode the measurement.
- The wall may grow to 1560 px wide so a large monitor can use six columns.

### Changed

- Built-in cards declare wider bounds by content type: lists and tables may span the
  full wall and grow to four rows, readings stay compact.
- A span wider than the columns on screen is stored as written and painted clamped, so
  resizing the window never rewrites a saved layout.

## 0.0.2

Card dragging on a touch screen now works like it does with a mouse.

- The drag handle is visible and thumb-sized on a device that cannot hover; it used
to be painted only on hover, so a phone had no way to start a drag at all.
- A press on the handle starts the drag immediately for every pointer type. A touch
on the handle previously waited for a 200 ms hold.
- In arrangement mode the card header claims its gesture (`touch-action:none`), so
holding a card lifts it instead of scrolling the wall.
- The wall's column count follows the viewport: five columns on a desktop, four
under 1024 px and two under 768 px, with card spans clamped to the columns present.

## 0.0.1

First release of `dsh-omihompage`: a personal home page for DeepSeek Harness,
built from a composable card wall, with the GitHub workbench folded into the
same wall.

### Cards

Fourteen built-in cards. Each preview gives the reading; clicking expands the
full view. Cards can be reordered by dragging, resized, restyled and tuned per
card for text size.

- **Token usage** — balance, today's spend, the daily history, account wallets.
- **Sessions** — running, waiting and unread sessions with one-click entry.
- **Projects** — branch, change count, ahead/behind, last commit and session
  count per workspace.
- **GitHub account** — Device Flow sign-in, OAuth App Client ID setup,
  disconnect. The token is sealed by the system credential store (Windows
  DPAPI / macOS Keychain) and renewed automatically.
- **GitHub repositories** — browse a repository down to a text file, create a
  repository whose description the default model can write from local source,
  and commit local text files into a directory of a branch.
- **GitHub releases** — publish a version with an AI-assisted title and notes,
  and attach installers read straight from a local path (never copied or
  staged).
- **GitHub explore** — search public repositories and code, and read the Issues
  and Pull Requests of any public repository.
- **Plugin review** — review a plugin's source in a restricted session before
  installing it.
- **Network** — the proxy and TLS environment the DSH core is running with.
- **Device** — CPU, memory, GPU/VRAM and disk.
- **DSH storage** — size of the DSH home, what can be reclaimed, old-log
  cleanup.
- **Tool usage** — calls, error rate, argument and output volume, estimated
  tokens and time, per project.
- **DSH core** — upstream commits and releases against the running core, with a
  one-click update.
- **Skills** — browse and manage installed Skills; discover and install
  community Skills.

### Host

- `lib/host/` is split by subject: storage, ledger, environment, context,
  runtime, tool copy, and the GitHub workbench under `lib/host/github/`.
- The GitHub workbench is created on the first GitHub call, so a profile that
  never opens a GitHub card never loads `undici` and never touches the network.
- Proxy-aware transport: the environment proxy when one is set, otherwise the
  fixed Windows system proxy (read from the registry) when that is on.
- A dependency-free ZIP reader (central directory plus Node's `zlib`) reads the
  text of a source archive for the AI introduction; installers are never read
  or run.
- The model-facing `homepage` tool gains a read-only `github` section: the
  signed-in account and the first page of its repositories. The tool stays off
  by default.

### Changed

- The plugin no longer occupies `sidebar.workspaces`. The shipped workspace
  browser keeps the region, so clicking a project folder expands or collapses
  it exactly as DSH ships it; the plugin's own overlay had turned that click
  into "open the workspace".

### Performance

- The client bundle drops from 1,013,735 to 762,650 bytes (24.8% smaller) and
  the card modules from 16 to 14 after the sidebar takeover was removed; the
  framework stylesheet drops from 90,907 to 69,508 bytes (23.5% smaller).
- A card covered by another card's expanded page pauses its polling timer
  instead of running a second copy alongside the expanded page's own remote.
- The GitHub identity read is shared across the four GitHub cards for a few
  seconds, and the Client ID / credential-presence reads behind `githubState`
  are cached briefly and dropped by the writes that change them.

### Touch and the narrow wall

- On a device that cannot hover the drag handle is visible and thumb-sized; it used
to be painted only on hover, so a phone had no way to start a drag.
- A press on the handle starts the drag at once for every pointer type. A touch on
the handle used to wait for a 200 ms hold, and a touch on the card header was
reacting to the first movement as a scroll — which is why the wall felt immovable
on a phone.
- The card header claims its gesture while arrangement mode is on
  (`touch-action:none`), so holding a card lifts it instead of scrolling the page.
- The wall's column count follows the viewport: five columns on a desktop, four
  under 1024 px, two under 768 px. A card span is clamped to the columns actually
  present, so nothing overflows on a phone.

### Removed

- The daily npm release check and its toolbar chip.
- The separate GitHub settings page and mobile panel: GitHub is cards only.
- The dev-time dependencies of the former GitHub plugin (Playwright, React,
  react-markdown, esbuild).
