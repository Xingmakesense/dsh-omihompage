/**
 * Host service lookup and plugin-config reads, shared by every host module.
 *
 * Everything here is optional-by-construction: a profile that lacks a service
 * gets `undefined` and a visible reason, never a crash at apply time.
 *
 * @module dsh-omihompage/host/context
 */
import { versionFromEntry } from './audit.js'

/**
 * Resolve a service from the plugin context without making it a hard dependency.
 * @param ctx - plugin context.
 * @param key - service key.
 * @returns the service instance, or undefined when it is not mounted.
 */
export function service(ctx, key) {
  try {
    if (typeof ctx.get === 'function') {
      const found = ctx.get(key)
      if (found !== undefined && found !== null) return found
    }
  } catch { /* an unmounted service must not break the caller */ }
  return ctx[key]
}

/** @returns a stable message for a thrown value. */
export function messageOf(error) {
  return String(error && error.message !== undefined ? error.message : error)
}

/**
 * Read one plugin-config field, unwrapping a volatile reference.
 * @param config - the parsed plugin config (volatile fields are references).
 * @param key - the field name.
 * @param fallback - the value when the field is absent.
 * @returns the current value.
 */
export function configValue(config, key, fallback) {
  if (config === null || config === undefined) return fallback
  const field = config[key]
  if (field === null || field === undefined) return fallback
  const value = typeof field.get === 'function' ? field.get() : field
  return value === undefined ? fallback : value
}

/**
 * The language the tool answers in: the plugin option, or for `auto` the saved
 * `locale` preference. The Host has no locale service of its own, so an unset
 * or unknown preference falls back to English.
 * @param ctx - plugin context.
 * @param config - the parsed plugin config.
 * @returns `'en'` or `'zh'`.
 */
export function toolLanguage(ctx, config) {
  const chosen = configValue(config, 'toolLanguage', 'auto')
  if (chosen === 'en' || chosen === 'zh') return chosen
  try {
    const settings = service(ctx, 'settings')
    if (settings && typeof settings.describe === 'function') {
      const entries = settings.describe({ redactSecrets: true }) || []
      const locale = entries.find((entry) => entry && entry.ns === 'locale')
      const preference = locale && ((locale.user && locale.user.preference)
        || (locale.value && locale.value.preference))
      if (typeof preference === 'string' && preference.toLowerCase().startsWith('zh')) return 'zh'
    }
  } catch (error) {
    void error
  }
  return 'en'
}

/**
 * Install one bundle through the plugin manager, which is the only install path
 * that keeps the profile's own bookkeeping in one place.
 * @param ctx - plugin context.
 * @param spec - the package spec to install.
 * @param options - `{ requestId }`, forwarded when present.
 * @returns what the manager answered.
 */
export async function installBundle(ctx, spec, options = {}) {
  const manager = service(ctx, 'pluginManager')
  if (!manager || typeof manager.installBundle !== 'function') {
    throw new Error('本机的 pluginManager 服务不可用，无法安装插件')
  }
  const wanted = { enabled: true }
  if (options && typeof options.requestId === 'string' && options.requestId !== '') {
    wanted.requestId = options.requestId
  }
  return manager.installBundle(spec, wanted)
}

let runtimeVersionCache = null
/**
 * Which DSH is running: the harness's own entry script lives inside the checkout
 * that is executing, so walking up from `process.argv[1]` answers it without
 * importing anything. Read once and remembered.
 * @returns the version, or '' when this layout does not expose one.
 */
export async function runtimeVersion() {
  if (runtimeVersionCache !== null) return runtimeVersionCache
  let found = ''
  try {
    const { readFile } = await import('node:fs/promises')
    found = await versionFromEntry(process.argv[1], { readFile })
  } catch { /* an unreadable layout answers 'unknown', which the check reports */ }
  runtimeVersionCache = found
  return found
}
