/**
 * Session-management host for dsh-omihompage (migrated from dsh-cockpit):
 * mounts the vendored archive-manager host (`@michengai/dsh-archive-manager`,
 * Apache-2.0, see `vendor/archive-manager/`) which owns the workspace-registry
 * overlay, archive bookkeeping, favorite/restore/search/preview/repair, and
 * cascading session deletion.
 *
 * The duplicate empty-session cleanup UI and HTTP route from dsh-cockpit are
 * intentionally omitted: `dsh-omihompage` keeps its own `ghost-sessions` card,
 * which automatically delegates to `workspaceRegistry.previewEmptySessions` and
 * `workspaceRegistry.deleteEmptySessions` when this host overlay is mounted.
 *
 * @module dsh-omihompage/host/archive
 */

const ARCHIVE_INJECT = ['workspaceRegistry', 'sessionProjectionCache', 'typert']

/**
 * Install the vendored archive host through an inject fork.
 * Non-fatal when the host does not expose the archive services (e.g. standalone tests).
 *
 * @param {object} ctx - host Cordis context
 */
export function installArchiveHost(ctx) {
  if (!ctx || typeof ctx.inject !== 'function') return
  try {
    ctx.inject(ARCHIVE_INJECT, (scope) => {
      if (!scope || !scope.workspaceRegistry || !scope.sessionProjectionCache) return
      let disposed = false
      const pending = import('../../vendor/archive-manager/lib/host-install.js')
        .then(async (mod) => {
          if (disposed) return async () => {}
          const dispose = await mod.apply(scope)
          if (disposed) {
            await dispose()
            return async () => {}
          }
          return async () => {
            await dispose()
          }
        })

      const registerEffect = typeof scope.effect === 'function' ? scope.effect.bind(scope) : null
      if (registerEffect) {
        registerEffect(() => () => {
          disposed = true
          pending.then((dispose) => dispose()).catch(() => {})
        }, 'dsh-omihompage: archive-manager host')
      }

      pending.catch((error) => {
        try {
          ctx.logger?.warn?.('dsh-omihompage: archive host skipped: ' + (error?.message ?? String(error)))
        } catch {
          /* ignore */
        }
      })
    })
  } catch (error) {
    try {
      ctx.logger?.warn?.('dsh-omihompage: archive host unavailable: ' + (error?.message ?? String(error)))
    } catch {
      /* ignore */
    }
  }
}
