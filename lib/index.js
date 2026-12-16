/**
 * dsh-omihompage — Host half.
 *
 * Mounts the personal home page on the Host: the shared read layer the cards
 * poll (collector), the write layer they trigger (actions), the `homepage/*`
 * sessionless endpoint set, the GitHub workbench behind the four GitHub cards
 * (loaded on first use), and the opt-in `homepage` tool over the same data.
 *
 * Nothing runs in the background. The account ledger, the device history and
 * every GitHub read are filled only by an on-demand read — an open card or the
 * model-facing tool — so an installed-but-unused plugin runs nothing: no
 * Platform requests, no subprocesses, no timers. Disabled cards never mount,
 * so they never call an endpoint either.
 *
 * @module dsh-omihompage
 */
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createActions } from './host/actions.js'
import { installArchiveHost } from './host/archive.js'
import { createAuditRunner } from './host/audit-runner.js'
import { createAutoContinue } from './host/auto-continue.js'
import { createCollector } from './host/collector.js'
import { createDesktopMaintenance } from './host/desktop-maintenance.js'
import { createDiagnostics } from './host/diagnostics.js'
import { createGhostSessions } from './host/ghost-sessions.js'
import { sampleDevice } from './host/device.js'
import { sampleDshRelease } from './host/dsh.js'
import { buildConfig } from './host/config-schema.js'
import { allEndpoints, serviceKeyOf } from './host/endpoints.js'
import { defaultInstallRoot, defaultRunningCore, desktopCore, installKind, listInstalled, startInstall } from './host/dsh-install.js'
import { createHygiene } from './host/hygiene.js'
import { createToolUsage } from './host/tool-usage.js'
import { prepareSource } from './host/source-snapshot.js'
import { configValue, installBundle, messageOf, runtimeVersion, service, toolLanguage } from './host/context.js'
import { environment } from './host/environment.js'
import { overview, sample } from './host/ledger.js'
import { readProjects, runtimeSummary } from './host/runtime.js'
import {
  auditWorkspaceDir, cwdOf, dshHome, installRoot, loadState, readAuditHistory, saveState,
  skillStore, skillSources, statePath, storageRoot, writeAuditHistory,
} from './host/storage.js'
import { TOOL_DESCRIPTION, copyFor, fill, humanBytes, renderDevice, renderDsh, renderEnvironment, renderHygiene, renderOverview, renderProjects, renderRuntime, renderSkills } from './host/tool-copy.js'

/** Plugin row id. */
export const name = 'dsh-omihompage'
/** The tool registry is the only hard dependency; every other service is optional. */
export const inject = ['tools']

const REMOTE_PREFIX = 'homepage'
const NAMESPACE = 'homepage'
const PLUGIN_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version.trim() : ''
  } catch {
    return ''
  }
})()

/**
 * Plugin configuration. Always a schema: the module falls back to a
 * dependency-free shape when the DSH peer is not installed, so the switch on the
 * Plugins page exists on every host.
 */
export const Config = await buildConfig()


/** @returns one error carrying the plugin's own prefix, without doubling it. */
function remoteError(error) {
  return REMOTE_PREFIX + ': ' + messageOf(error).replace(new RegExp('^' + REMOTE_PREFIX + ':\\s*'), '')
}

/**
 * Mount the host half: local stores, the `homepage/*` Remote endpoints and
 * the model-facing tool.
 * @param ctx - plugin context with the tool registry.
 * @param config - the parsed plugin config.
 * @returns nothing; every disposable is owned by the plugin fiber.
 */
export function apply(ctx, config) {
  // Mount the vendored archive-manager host (migrated from dsh-cockpit):
  // Settings -> Archived Sessions, cascading session delete, repair, favorites.
  installArchiveHost(ctx)

  // DSH Desktop profile maintenance (migrated from dsh-cleanup-on-exit.ps1):
  // deferred crash-log tidy + bounded one-shot exit cookie pruner.
  const desktopMaintenance = createDesktopMaintenance({ ctx, storageRoot })
  if (typeof ctx.effect === 'function') ctx.effect(() => () => desktopMaintenance.dispose(), name + ': desktop-maintenance')

  // The audit runner owns one review at a time: the card starts it, the review
  // session reports its verdict through the `report_plugin_audit` tool, and the
  // runner installs the plugin when the verdict allows it.
  const audits = createAuditRunner({
    agents: () => service(ctx, 'agents'),
    sessions: () => service(ctx, 'sessions'),
    defaultModel: () => service(ctx, 'agentDefaultModel'),
    llm: () => service(ctx, 'llm'),
    permissions: () => service(ctx, 'permissionPresets'),
    title: () => service(ctx, 'sessionTitle'),
    on: (event, handler) => ctx.on(event, handler),
    prepareSource: (target, options) => prepareSource(target, options),
    install: (spec, options) => installBundle(ctx, spec, options),
    runtimeVersion: () => runtimeVersion(),
    store: { read: () => readAuditHistory(), write: (records) => writeAuditHistory(records) },
    cwd: async () => {
      const dir = auditWorkspaceDir()
      await mkdir(dir, { recursive: true, mode: 0o700 })
      return dir
    },
  })
  // Seed the guard with sessions restored from the audit history before the
  // sidebar can hand one of them to the user.
  void audits.list().catch(() => {})

  // The shared read layer: one cache in front of the host reads a card asks for
  // repeatedly, so ten cards polling `runtime` cost one registry read per TTL.
  const collector = createCollector({ logger: ctx.logger })
  const diagnostics = createDiagnostics(ctx)
  if (typeof ctx.effect === 'function') ctx.effect(() => () => diagnostics.dispose(), name + ': diagnostics')
  const hygiene = createHygiene()
  const autoContinue = createAutoContinue({ ctx, storageRoot })
  const ghostSessions = createGhostSessions({ ctx })
  if (typeof ctx.effect === 'function') ctx.effect(() => () => ghostSessions.dispose(), name + ': ghost-sessions')
  const toolUsage = createToolUsage({ root: storageRoot(), sessions: () => service(ctx, 'sessions'), sessionPersistence: () => service(ctx, 'sessionPersistence') })
  collector.define('runtime', { ttlMs: 5000, events: ['agent/created', 'agent/disposed', 'agent/status'], load: () => runtimeSummary(ctx) })
  collector.define('projects', { ttlMs: 45000, load: () => readProjects(ctx) })
  collector.define('hygiene', { ttlMs: 300000, load: () => hygiene.sample() })
  collector.define('toolUsage', { ttlMs: 120000, load: () => toolUsage.sample() })
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      const unbind = collector.bind(ctx)
      return () => {
        unbind()
        collector.dispose()
      }
    }, name + ': collector bindings')
  } else {
    collector.bind(ctx)
  }

  // The action layer: the write side a card reaches through `homepage/act`.
  const actions = createActions({ logger: ctx.logger, context: ctx })
  actions.register('session.stop', {
    /** Stop one live session on the user's behalf. @returns `{ stopped, reason? }`. */
    run(payload, actionContext) {
      const request = payload !== null && typeof payload === 'object' ? payload : {}
      const sessionId = request.sessionId === undefined || request.sessionId === null ? '' : String(request.sessionId).trim()
      if (sessionId === '') return { stopped: false, reason: 'no_session' }
      const registry = service(actionContext || ctx, 'agents')
      if (!registry || typeof registry.get !== 'function') return { stopped: false, reason: 'agents_unavailable' }
      const handle = registry.get(sessionId)
      if (!handle || typeof handle.cancel !== 'function') return { stopped: false, reason: 'not_live' }
      // The engine's own user-initiated stop keeps queued input.
      handle.cancel({ kind: 'user' }, { keepInbox: true })
      return { stopped: true }
    },
  })
  actions.register('hygiene.logs.prune', {
    /** Delete old `.log` files below `<DSH_HOME>/logs`, tidy old desktop crash logs, and expire the inventory. */
    async run(payload) {
      try {
        const value = await hygiene.pruneLogs(payload)
        await desktopMaintenance.cleanDisposableFiles().catch(() => {})
        collector.invalidate('hygiene')
        return value
      } catch (error) {
        collector.invalidate('hygiene')
        throw error
      }
    },
  })

  // The GitHub workbench is created on the first GitHub call: a profile that
  // never opens a GitHub card never loads undici or touches the network.
  let github = null
  let githubLoading = null
  const githubRoot = () => join(storageRoot(), 'github')
  async function githubApi() {
    if (github !== null) return github
    if (githubLoading === null) {
      githubLoading = (async () => {
        const [{ createGitHub }, { mkdir }] = await Promise.all([import('./host/github/index.js'), import('node:fs/promises')])
        const root = githubRoot()
        await mkdir(root, { recursive: true, mode: 0o700 })
        const api = createGitHub({ root, ctx: () => ctx, harness: () => service(ctx, 'credentials') })
        if (typeof ctx.effect === 'function') ctx.effect(() => () => api.dispose(), name + ': github')
        github = api
        return api
      })().finally(() => { githubLoading = null })
    }
    return githubLoading
  }
  // The endpoint names carry the `github` prefix; the workbench's own methods do not.
  const api = {
    /** Read today's spend, the current balance and the recorded history. */
    async overview(options) {
      try { return await overview(ctx, options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Re-read the balance immediately, bypassing the sampling interval. */
    async refresh() {
      try { return await overview(ctx, { force: true }) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the proxy-related process environment. */
    async environment() {
      try { return environment() } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read this machine's performance counters plus the recent history. */
    async device() {
      try { return await sampleDevice() } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the DSH release document. */
    async dsh() {
      try { return await sampleDshRelease({}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Re-read the release document now, bypassing the sampling TTL. */
    async dshCheck() {
      try { return await sampleDshRelease({ force: true }) } catch (error) { throw new Error(remoteError(error)) }
    },
    /**
     * Which DSH cores are already unpacked under a directory; an empty `root`
     * means the one this core was started from.
     */
    async dshLocal(options) {
      try {
        const asked = options && typeof options.root === 'string' ? options.root.trim() : ''
        const root = asked !== '' ? asked : defaultInstallRoot()
        const scanned = root === '' ? [] : await listInstalled(root)
        const desktop = desktopCore()
        return {
          root,
          running: desktop === null ? defaultRunningCore() : '',
          versions: desktop === null ? scanned : [desktop].concat(scanned),
          install: { kind: installKind(), version: desktop === null ? null : desktop.version },
          pluginVersion: PLUGIN_VERSION,
        }
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Start installing one DSH core version into the configured directory. */
    async dshInstall(options) {
      try {
        const input = { ...(options || {}) }
        if (typeof input.root !== 'string' || input.root.trim() === '') input.root = defaultInstallRoot()
        if (typeof input.root === 'string' && input.root.trim() !== '') await mkdir(input.root, { recursive: true })
        return await startInstall(input)
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the persisted UI state. */
    async state() {
      try { return await loadState() } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Persist a UI state patch. */
    async saveState(patch) {
      try { return await saveState(patch) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** @returns available audit models, reasoning efforts and the profile default. */
    async pluginAuditModels() {
      try { return await audits.models() } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Start a security review of one plugin. */
    async pluginAuditStart(options) {
      try { return await audits.start(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read one audit, or the newest one when no id is given. */
    async pluginAuditStatus(options) {
      try { return await audits.status(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Every audit this profile has run, newest first. */
    async pluginAuditList() {
      try { return await audits.list() } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Answer a verdict: install it, or decline it. */
    async pluginAuditDecide(options) {
      try { return await audits.decide(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the local Skill library. */
    async skillList(options) {
      try { return await skillStore(cwdOf(options)).list({}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Flip one local Skill's invocation switches by editing its frontmatter. */
    async skillSetEnabled(options) {
      try {
        const input = options || {}
        const cwd = cwdOf(input)
        return await skillStore(cwd).setEnabled({ name: input.name, mode: input.mode, ...(cwd === null ? {} : { cwd }) })
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Which external Skill sources this card can search. */
    async skillSources(options) {
      try {
        void options
        const sources = await skillSources()
        return await sources.sources()
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read one local Skill's actual content. */
    async skillContent(options) {
      try {
        const input = options || {}
        const cwd = cwdOf(input)
        return await skillStore(cwd).read({ name: input.name, ...(cwd === null ? {} : { cwd }) })
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Search the external Skill sources. */
    async skillSearch(options) {
      try {
        const input = options || {}
        const sources = await skillSources()
        return await sources.search({ query: input.query, source: input.source, limit: input.limit })
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read one external Skill's package listing and body. */
    async skillDetail(options) {
      try {
        const input = options || {}
        const sources = await skillSources()
        return await sources.detail({ id: input.id, source: input.source, ref: input.ref })
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Install one external Skill into a local root. */
    async skillInstall(options) {
      try {
        const input = options || {}
        const sources = await skillSources()
        const destination = input.destination === 'user-agents' ? 'user-agents' : 'user-dsh'
        const result = await sources.install({
          id: input.id, source: input.source, ref: input.ref, destination, root: installRoot(destination), force: input.force === true,
        })
        const catalog = await skillStore(null).list({})
        return { ...result, skill: catalog.skills.find((skill) => skill.name === result.name) || null, counts: catalog.counts, warnings: catalog.warnings }
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the project wall: registry records plus each repository's git state. */
    async projects(options) {
      const input = options !== null && typeof options === 'object' ? options : {}
      try { return (await collector.read('projects', input.force === true ? { force: true } : {})).value } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the DSH home inventory. */
    async hygiene(options) {
      const input = options !== null && typeof options === 'object' ? options : {}
      try { return (await collector.read('hygiene', input.force === true ? { force: true } : {})).value } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the accumulated tool usage. */
    async toolUsage(options) {
      const input = options !== null && typeof options === 'object' ? options : {}
      try { return (await collector.read('toolUsage', input.force === true ? { force: true } : {})).value } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read the shared collector — the read half of the collector layer. */
    async collect(options) {
      const input = options !== null && typeof options === 'object' ? options : {}
      try {
        const names = Array.isArray(input.names) ? input.names : typeof input.names === 'string' ? [input.names] : undefined
        return await collector.snapshot(names, input.force ? { force: true } : {})
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Run one registered action — the write half of the action layer. */
    async act(options) {
      const input = options !== null && typeof options === 'object' ? options : {}
      try {
        const id = input.action === undefined || input.action === null ? '' : String(input.action).trim()
        if (id === '') return { ok: false, action: '', error: 'act: an action id is required' }
        return await actions.run(id, input.payload)
      } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read diagnostics overview (lazy projection, zero startup cost). */
    async diagnostics(options) {
      try { return await diagnostics.overview(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Diagnose one session and compute an atomic repair token when applicable. */
    async diagnosticsDiagnose(options) {
      try { return await diagnostics.diagnose(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Execute a verified, lease-protected session repair. */
    async diagnosticsRepair(options) {
      try { return await diagnostics.repair(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read-only session details (turn count + artifact basename). */
    async diagnosticsDetails(options) {
      try { return await diagnostics.details(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read auto-continue settings, active notices, and recent events. */
    async autoContinueState() {
      try { return await autoContinue.state() } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Persist updated auto-continue settings atomically. */
    async autoContinueSave(options) {
      try { return await autoContinue.save(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Dismiss one or all active auto-continue notices. */
    async autoContinueDismiss(options) {
      try { return await autoContinue.dismiss(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Preview empty root sessions and orphan/ghost subagent sessions with split stats. */
    async ghostSessionsPreview(options) {
      try { return await ghostSessions.preview(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Safely delete verified empty root and/or ghost subagent sessions. */
    async ghostSessionsDelete(options) {
      try { return await ghostSessions.remove(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Read DSH Desktop maintenance settings, crash log/backup inventory, and maximize status. */
    async desktopMaintenanceState() {
      try { return await desktopMaintenance.state() } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Persist updated DSH Desktop maintenance settings atomically. */
    async desktopMaintenanceSave(options) {
      try { return await desktopMaintenance.save(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
    /** Trigger an on-demand DSH Desktop maintenance action (`clean` or `maximize`). */
    async desktopMaintenanceRun(options) {
      try { return await desktopMaintenance.run(options || {}) } catch (error) { throw new Error(remoteError(error)) }
    },
  }
  // Every endpoint in the catalogue is wired the same way: the GitHub domain
  // proxies to the lazily created workbench, everything else is already a
  // method on this object. The table is the one place a new endpoint is added.
  for (const { method, domain } of allEndpoints()) {
    if (domain !== 'github') continue
    const inner = serviceKeyOf(method)
    api[method] = async (options) => {
      try {
        const workbench = await githubApi()
        return await workbench[inner](options !== null && typeof options === 'object' ? options : {})
      } catch (error) { throw new Error(remoteError(error)) }
    }
  }
  Object.defineProperty(api, 'typertRemote', {
    value: Object.freeze({ service: api, serviceKey: NAMESPACE, namespace: NAMESPACE }),
  })

  const remoteParam = (parameter) => ({ name: parameter, wire: parameter, source: 'json', codec: { mode: 'src-json' } })
  const remoteInvocation = (method, parameters) => ({
    id: name + '#homepage/' + method,
    service: NAMESPACE,
    namespace: NAMESPACE,
    method: method,
    invocation: { kind: 'direct' },
    parameters: parameters.map(remoteParam),
    result: { mode: 'src-json' },
  })
  const REMOTE_CONTRIBUTION = {
    package: name,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: allEndpoints().map(({ method, params }) => remoteInvocation(method, params)),
  }
  // Both of these are host contracts, and a host that renames or drops one must
  // not take the plugin down with it: the service still mounts, and only the
  // remote declaration is lost. A missing `typert` costs nothing at runtime —
  // the client reaches the service through the ordinary gateway instead.
  try {
    if (typeof ctx.provide === 'function') ctx.provide(NAMESPACE, api)
  } catch (error) {
    if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('dsh-omihompage: ctx.provide failed: ' + messageOf(error))
  }
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['typert'], (scope) => scope.typert.register(REMOTE_CONTRIBUTION))
  } catch (error) {
    if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('dsh-omihompage: the typert declaration could not be registered: ' + messageOf(error))
  }

  const tools = service(ctx, 'tools')
  if (tools && typeof tools.register === 'function') {
    // The model-facing tool is opt-in. An unregistered tool costs no context and
    // exposes no machine data; `exposeTool` flips it in place on a volatile
    // config edit, without remounting the plugin.
    const toolDefinition = () => ({
      name: 'homepage',
      description: TOOL_DESCRIPTION,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          section: {
            type: 'string',
            enum: ['overview', 'environment', 'device', 'dsh', 'skills', 'projects', 'hygiene', 'runtime', 'github', 'all'],
            description: 'Which part of the personal home page to read. Defaults to all.',
          },
          refresh: {
            type: 'boolean',
            description: 'When true, re-read the account balance instead of using the sampled value.',
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            text: { type: 'string' },
            spend: { type: 'string' },
            currency: { type: 'string' },
            proxyCount: { type: 'integer' },
            device: { type: 'string' },
            dsh: { type: 'string' },
            skills: { type: 'string' },
            projects: { type: 'string' },
            hygiene: { type: 'string' },
            runtime: { type: 'string' },
            github: { type: 'string' },
          },
          required: ['text', 'spend', 'currency', 'proxyCount', 'device', 'dsh', 'skills', 'projects', 'hygiene', 'runtime', 'github'],
        },
        render: (_args, value) => [{ type: 'text', text: value.text }],
      },
      async execute(args) {
        const input = args && typeof args === 'object' ? args : {}
        const section = typeof input.section === 'string' ? input.section : 'all'
        const copy = copyFor(toolLanguage(ctx, config))
        const parts = []
        const out = { spend: '0.00', currency: '', proxyCount: 0, device: '', dsh: '', skills: '', projects: '', hygiene: '', runtime: '', github: '' }
        if (section === 'overview' || section === 'all') {
          const value = await overview(ctx, { force: input.refresh === true })
          out.spend = (value.today && value.today.spend) || '0.00'
          out.currency = value.currency || ''
          parts.push(renderOverview(value, copy))
        }
        if (section === 'environment' || section === 'all') {
          const value = environment()
          out.proxyCount = value.proxyCount
          parts.push(renderEnvironment(value, copy))
        }
        if (section === 'device' || section === 'all') {
          out.device = renderDevice(await sampleDevice(), copy)
          parts.push(out.device)
        }
        if (section === 'dsh' || section === 'all') {
          out.dsh = renderDsh(await sampleDshRelease(), copy)
          parts.push(out.dsh)
        }
        if (section === 'skills' || section === 'all') {
          try { out.skills = renderSkills(await skillStore(null).list({}), copy) } catch (error) { out.skills = 'Skills: read failed (' + messageOf(error) + ')' }
          parts.push(out.skills)
        }
        if (section === 'projects' || section === 'all') {
          out.projects = renderProjects((await collector.read('projects')).value, copy)
          parts.push(out.projects)
        }
        if (section === 'hygiene' || section === 'all') {
          out.hygiene = renderHygiene((await collector.read('hygiene')).value, copy)
          parts.push(out.hygiene)
        }
        if (section === 'runtime' || section === 'all') {
          out.runtime = renderRuntime((await collector.read('runtime')).value, copy)
          parts.push(out.runtime)
        }
        if (section === 'github' || section === 'all') {
          try {
            const summary = await (await githubApi()).summary()
            out.github = summary.connected
              ? 'GitHub: @' + summary.login + (summary.name ? ' (' + summary.name + ')' : '') + ' — ' + summary.publicRepos + ' public, ' + summary.privateRepos + ' private repositories (first page)\n'
                + summary.recent.map((r) => '- ' + r).join('\n')
              : 'GitHub: not connected' + (summary.error ? ' (' + summary.error + ')' : '')
          } catch (error) {
            out.github = 'GitHub: unavailable (' + messageOf(error) + ')'
          }
          parts.push(out.github)
        }
        return { text: parts.join('\n\n'), ...out }
      },
    })

    let disposeTool = null
    const syncTool = () => {
      const wanted = configValue(config, 'exposeTool', false) === true
      if (wanted && disposeTool === null) {
        const dispose = tools.register(toolDefinition())
        disposeTool = typeof dispose === 'function' ? dispose : () => {}
      } else if (!wanted && disposeTool !== null) {
        disposeTool()
        disposeTool = null
      }
    }
    syncTool()
    if (typeof ctx.on === 'function') {
      ctx.on('loader/volatile-update', (paths) => {
        const touched = !Array.isArray(paths) || paths.some((path) => Array.isArray(path) && (path[0] === 'exposeTool' || path[0] === 'toolLanguage'))
        if (touched) syncTool()
      })
    }
    ctx.effect(() => () => { if (disposeTool !== null) { disposeTool(); disposeTool = null } })

    // The audit card's verdict channel, and the execution boundary around it.
    tools.register(audits.tool())
    if (typeof tools.guard === 'function') {
      try {
        const disposeGuard = tools.guard(audits.guard)
        if (typeof disposeGuard === 'function') ctx.effect(() => () => disposeGuard())
      } catch (error) {
        if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('dsh-omihompage: the audit tool guard could not be installed: ' + messageOf(error))
      }
    }
  }
}


export default { name, inject, apply, Config }
