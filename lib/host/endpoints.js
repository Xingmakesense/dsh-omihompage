/**
 * The plugin's endpoint catalogue: one table that both the service object and
 * the typert declaration are built from.
 *
 * It exists because those two lists used to be written out separately — the
 * `api` object listed its methods by hand and the contribution listed the same
 * methods again — so adding an endpoint meant editing two places and a typo in
 * either one failed silently at runtime instead of at load. A single table
 * removes that class of bug.
 *
 * The table is grouped by domain. A domain is a name, the parameters every
 * endpoint in it takes, and the method names; the parameters default to the one
 * `options` envelope the client always sends.
 *
 * @module dsh-omihompage/host/endpoints
 */
import { GITHUB_METHODS } from './github/methods.js'

/** The envelope every sessionless endpoint takes. */
const OPTIONS = ['options']

/**
 * Domains in registration order. `prefix` is stripped from the service method
 * name when it does not match: the GitHub endpoints are named `githubState` on
 * the wire and `state` on the workbench object.
 */
export const DOMAINS = [
  { name: 'account', methods: [['overview', OPTIONS], ['refresh', []], ['environment', []], ['device', []], ['state', []], ['saveState', ['patch']]] },
  { name: 'dsh', methods: [['dsh', []], ['dshCheck', []], ['dshLocal', OPTIONS], ['dshInstall', OPTIONS]] },
  { name: 'audit', methods: [['pluginAuditStart', OPTIONS], ['pluginAuditModels', OPTIONS], ['pluginAuditStatus', OPTIONS], ['pluginAuditList', []], ['pluginAuditDecide', OPTIONS]] },
  { name: 'skills', methods: [['skillList', OPTIONS], ['skillSetEnabled', OPTIONS], ['skillContent', OPTIONS], ['skillSources', OPTIONS], ['skillSearch', OPTIONS], ['skillDetail', OPTIONS], ['skillInstall', OPTIONS]] },
  { name: 'collect', methods: [['projects', OPTIONS], ['hygiene', OPTIONS], ['toolUsage', OPTIONS], ['collect', OPTIONS], ['act', OPTIONS]] },
  { name: 'diagnostics', methods: [['diagnostics', OPTIONS], ['diagnosticsDiagnose', OPTIONS], ['diagnosticsRepair', OPTIONS], ['diagnosticsDetails', OPTIONS]] },
  { name: 'autoContinue', methods: [['autoContinueState', []], ['autoContinueSave', OPTIONS], ['autoContinueDismiss', OPTIONS]] },
  { name: 'ghostSessions', methods: [['ghostSessionsPreview', OPTIONS], ['ghostSessionsDelete', OPTIONS]] },
  { name: 'desktopMaintenance', methods: [['desktopMaintenanceState', OPTIONS], ['desktopMaintenanceSave', OPTIONS], ['desktopMaintenanceRun', OPTIONS]] },
  { name: 'github', prefix: 'github', methods: GITHUB_METHODS.map((method) => [method, OPTIONS]) },
]

/**
 * Every endpoint, flattened.
 * @returns `{ method, params }[]` in registration order.
 */
export function allEndpoints() {
  const out = []
  for (const domain of DOMAINS) {
    for (const [method, params] of domain.methods) out.push({ method, params, domain: domain.name })
  }
  return out
}

/**
 * The service method a wire method maps to. A domain with a `prefix` strips it
 * and lower-cases the first letter, so `githubState` calls `state` on the
 * workbench.
 * @param method - the wire name.
 * @returns the object key that answers it.
 */
export function serviceKeyOf(method) {
  for (const domain of DOMAINS) {
    if (!domain.prefix) continue
    if (!domain.methods.some(([name]) => name === method)) continue
    const rest = method.slice(domain.prefix.length)
    return rest.charAt(0).toLowerCase() + rest.slice(1)
  }
  return method
}
