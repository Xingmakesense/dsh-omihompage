/**
 * The live runtime summary and the project wall: what the collector's `runtime`
 * and `projects` items load.
 *
 * @module dsh-omihompage/host/runtime
 */
import { createProjectsReader } from './projects.js'
import { messageOf, service } from './context.js'

/** The agent shape a degraded runtime summary still returns. */
function emptyRuntimeAgents() {
  return { total: 0, running: 0, idle: 0, roots: 0 }
}

/**
 * Summarise the live agent registry and the session count. Every service is
 * optional: a host without an agent registry answers `{ available: false, reason }`
 * with the empty shape in place, so a card renders the same document either way.
 * @param ctx - plugin context.
 * @returns `{ available, agents: { total, running, idle, roots }, sessions: { total }, at }`.
 */
export function runtimeSummary(ctx) {
  const at = Date.now()
  const registry = service(ctx, 'agents')
  if (!registry || typeof registry.list !== 'function') {
    return { available: false, reason: 'agent registry is not available', agents: emptyRuntimeAgents(), sessions: { total: 0 }, at }
  }
  try {
    const live = registry.list() || []
    let running = 0
    for (const agent of live) if (agent && agent.status === 'running') running += 1
    // Roots are the top-level agents. A registry without `roots()` treats every
    // live agent as a root instead of dropping the field.
    let roots = live.length
    if (typeof registry.roots === 'function') {
      try { roots = (registry.roots() || []).length } catch (error) { void error }
    }
    let sessionTotal = live.length
    const sessions = service(ctx, 'sessions')
    if (sessions && typeof sessions.list === 'function') {
      try { sessionTotal = (sessions.list() || []).length } catch (error) { void error }
    }
    return { available: true, agents: { total: live.length, running, idle: live.length - running, roots }, sessions: { total: sessionTotal }, at }
  } catch (error) {
    return { available: false, reason: 'agent registry read failed: ' + messageOf(error), agents: emptyRuntimeAgents(), sessions: { total: 0 }, at }
  }
}

/**
 * Read the project wall from the services the host actually has.
 * @param ctx - plugin context.
 * @returns the projects document; never rejects.
 */
export function readProjects(ctx) {
  const registry = service(ctx, 'workspaceRegistry')
  const agents = service(ctx, 'agents')
  return createProjectsReader({
    // A missing registry is passed as absent, not as an empty list: the card
    // renders "not wired" instead of claiming this person has zero projects.
    registry: registry && typeof registry.list === 'function' ? { list: () => registry.list() } : null,
    agents: agents && typeof agents.list === 'function' ? { list: () => agents.list() } : null,
  }).sample()
}
