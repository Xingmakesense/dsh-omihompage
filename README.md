# dsh-omihompage

[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node: >=22.19](https://img.shields.io/badge/node-%3E%3D22.19-339933.svg)](package.json)
[![DSH: 0.2.3+](https://img.shields.io/badge/DSH-0.2.3%2B-6f42c1.svg)](package.json)

[English](README.md) | [简体中文](README.zh.md)

`dsh-omihompage` is a personal home page for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH): one sidebar panel built from a composable card wall. It brings together the things you check on your machine every day — sessions, projects, tool usage, device, storage, DSH cores, Skills and cost — and a complete GitHub workbench (account, repositories, releases, search) as cards on the same wall. There is no separate settings page or second entry point: everything is a card.

The wall is modular. Cards can be reordered by dragging, resized, restyled (background, texture, animation) and tuned per card for text size; other plugins can register their own cards through a small, documented interface. Dragging works the same on a phone as on a desktop: the handle is always visible on a touch screen and a press on it lifts the card immediately, while a press on the card header still scrolls the wall until you hold it.

- **Free card sizing** — the editor lists every width × height a card allows (up to 6 × 6) rather than five fixed shapes, and the wall's column count is measured from its own width: roughly one column per 210 px, from 1 to 6, so a wide monitor carries more cards and a phone carries two.

## Install

```bash
dsh plugin --profile web add dsh-omihompage
```

Or hand this repository's address to a DSH session and ask the Agent to install it.

**Requirements**: Node.js >= 22.19 and DSH `0.2.3-alpha.2` or newer.

## Cards

Fifteen built-in cards. Each preview gives the reading; click to expand the full view.

| Card | What it does |
| --- | --- |
| **Token usage** | Balance, today's spend, the daily history and the account wallets |
| **Sessions** | Running, waiting and unread sessions with one-click entry |
| **Projects** | Branch, change count, ahead/behind, last commit and sessions per workspace |
| **GitHub account** | Device-flow sign-in (no secret typed into the plugin), Client ID setup, disconnect |
| **GitHub repositories** | Browse your repositories down to a text file, create a repository (the description can be written by your default model from local source), commit local text files |
| **GitHub releases** | Publish a version — tag, title, notes (AI-assisted from the README and recent commits) — and attach installers read straight from a local path |
| **GitHub explore** | Search public repositories and code; read the Issues and Pull Requests of any public repository |
| **Plugin review** | Review a plugin's source in a restricted session before installing it |
| **Network** | The proxy and TLS environment the DSH core is running with |
| **Device** | CPU, memory, GPU/VRAM and disk |
| **DSH storage** | Size of the DSH home, what can be reclaimed, old-log cleanup |
| **Tool usage** | Calls, error rate, argument and output volume, estimated tokens and time, per project |
| **DSH core** | Upstream commits and releases versus the running core, homepage plugin version, one-click update |
| **Skills** | Browse and manage installed Skills; discover and install community Skills |
| **Diagnostics** | Error sessions, aggregated tool failures, model failure reasons, repeated-failure evidence, and session log diagnosis/repair |
| **Auto-continue** | Configurable retry and continuation recovery across transient model/network failures |
| **Ghost & empty sessions** | Split root empty-session and orphan subagent-session statistics with safe two-step cleanup |
| **Desktop maintenance** | Exit `dsh-auth-*` cookie cleanup, crash-log/backup retention, and one-shot startup DSH window maximization (Windows) |

It also bundles session archive management (preserved at **Settings → Archived Sessions**: search, filter, preview, favorite, single/batch restore, archive by project, log repair, and cascading delete from the session context menu) and event-driven DSH Desktop exit maintenance (pruning stale loopback `dsh-auth-*` cookies and old crash logs without a resident background process).

### GitHub, in detail

The login is GitHub's **Device Flow**: you register an OAuth App once (any name, Device Flow enabled, your own homepage URL such as `https://github.com/<your-username>`), paste its public Client ID into the account card, click **Sign in**, and type the shown device code on `github.com/login/device`. The token is sealed by the system credential store — Windows DPAPI or the macOS Keychain — and renewed automatically; nothing is stored in the plugin's files. The scopes are `repo` and `offline_access`.

Writes are explicit. The repository and release forms are the preview: what they show is what the button creates. Release assets are never copied or staged — the Host streams the file from the path you give it. The model-facing `homepage` tool is **read-only** for GitHub (it reports the account and the first page of repositories) and is off by default.

## Model-facing tool

The plugin can expose one tool, `homepage`, so a session can read what the wall shows (balance, environment, device, DSH release, Skills, projects, storage, runtime, GitHub connection). It ships **off**: enabling it is an explicit choice on the Plugins page (`exposeTool`), because it reads this machine. `toolLanguage` picks the tool's language (`auto` follows the UI locale).

## Extend the wall

Any plugin that loads the client bundle can register cards through `globalThis.__DSH_HOMEPAGE__` (interface version `1`). See **[docs/card-api.md](docs/card-api.md)** for the card definition, the `api` object, controls, effects and the Remote endpoints.

## Storage and footprint

One directory, `<DSH_HOME>/storages/dsh-omihompage/` (`DSH_HOME` defaults to `~/.dsh`), holding the wall state, the balance ledger, the tool-usage index and the audit history. The GitHub Client ID and drafts live beside them under `github/`; the token itself lives only in the system credential store.

Nothing runs in the background. Every reading is taken on demand when a card is open or the tool is called; a hidden card polls nothing, and a card covered by another card's expanded page stops its timer until it is visible again. The GitHub workbench (and its one runtime dependency, `undici`, used so the proxy environment is honoured) is loaded on the first GitHub call, so a profile that keeps the GitHub cards hidden never loads it.

## No dependencies, and built to survive a host update

The package declares **no hard dependency**. The configuration schema imports
`@deepseek-ai/schemastery` defensively and falls back to a built-in shape, so the
Plugins-page switch exists even on a host that does not provide the peer; `undici`
is an optional proxy accelerator, and without it a GitHub request uses the
runtime's own `fetch`. `test/standalone.mjs` proves this by loading the whole host
half with the dependency tree moved out of the way.

The surface is split so a host change has one place to land:

| Path | Owns |
| --- | --- |
| `lib/index.js` | mount, service wiring, the model-facing tool |
| `lib/host/endpoints.js` | the endpoint catalogue — the one source both the service and the typert declaration derive from |
| `lib/host/config-schema.js` | the configuration schema and its dependency-free fallback |
| `lib/host/{storage,ledger,environment,context,runtime,tool-copy}.js` | one subject each |
| `lib/host/{device,dsh,dsh-install,hygiene,projects,skills,skill-sources,tool-usage,audit,audit-runner,collector,actions}.js` | one probe or layer each |
| `lib/host/github/` | the workbench: transport, credentials, auth, client, search, inspect, copy, drafts |
| `lib/framework.part.js` + `lib/cards/*` | the client: the wall, then one file per card |

Every host service is resolved lazily through `service(ctx, name)` and may be
absent; `ctx.provide` and `ctx.inject` are guarded, and the client `apply` checks
for the slot service before using it. A missing service costs its own feature,
never the plugin.

## Development

```bash
npm install
npm run build          # regenerate lib/client.js from lib/framework.part.js + lib/cards/*
npm run check:build    # fail when lib/client.js is stale
npm test               # host, card and smoke tests; no browser needed
```

- One file per card in `lib/cards/`; a `_`-prefixed file is a shared partial.
- `lib/client.js` is generated — never edit it by hand.
- `lib/host/` holds the Host modules; `lib/host/github/` the GitHub workbench.
- Everything user-visible is bilingual (`dict({ zh, en })` with identical key sets).

## License

- `dsh-omihompage`: MIT — see [LICENSE](LICENSE).
- `vendor/archive-manager` (`@michengai/dsh-archive-manager`): Apache-2.0 — see `vendor/archive-manager/LICENSE` and `vendor/archive-manager/MODIFICATIONS.md`.
