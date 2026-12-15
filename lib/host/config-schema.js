/**
 * The plugin's configuration schema, with a dependency-free fallback.
 *
 * DSH ships `@deepseek-ai/schemastery` as a peer, and that is what the Plugins
 * page renders a form from. The import is defensive because a bare checkout, a
 * future host that drops the peer, or a profile that has not installed it must
 * still mount the plugin: without a schema the only loss is the settings form,
 * and this module replaces that loss with a minimal object that declares the same
 * two fields so the rest of the code can read them the same way.
 *
 * @module dsh-omihompage/host/config-schema
 */

/** The two configurable fields, and the only values they accept. */
const FIELDS = {
  exposeTool: { kind: 'boolean', fallback: false },
  toolLanguage: { kind: 'enum', values: ['auto', 'en', 'zh'], fallback: 'auto' },
}

/**
 * A stand-in for the schema builder that DSH understands: it records the field
 * names and their fallbacks and answers the two methods the plugin itself calls
 * (`object({...})` is the factory, the returned function fills defaults).
 * @returns a schema factory shaped like the peer's.
 */
function fallbackSchema() {
  const field = (kind, meta) => ({
    kind,
    values: meta.values || null,
    fallback: meta.fallback,
    optional: false,
    /** Ignored by the fallback; kept so a call chain written for the peer works. */
    default(value) { this.fallback = value; return this },
    description() { return this },
    volatile() { return this },
  })
  const object = (shape) => {
    const apply = (input) => {
      const source = input && typeof input === 'object' ? input : {}
      const out = {}
      for (const key of Object.keys(shape)) {
        const spec = shape[key]
        const given = source[key]
        out[key] = given === undefined ? spec.fallback : given
      }
      return out
    }
    apply.shape = shape
    return apply
  }
  return {
    boolean: () => field('boolean', FIELDS.exposeTool),
    union: () => field('enum', FIELDS.toolLanguage),
    const: (value) => ({ const: value }),
    object,
  }
}

/**
 * Resolve the schema library: the DSH peer when it is installed, else the
 * built-in fallback.
 * @returns the schema module; never null.
 */
export async function loadSchema() {
  try {
    const loaded = await import('@deepseek-ai/schemastery')
    const module = loaded?.default ?? loaded
    if (module && typeof module.object === 'function') return module
  } catch (error) {
    void error
  }
  return fallbackSchema()
}

/**
 * Build the exported `Config` for this plugin.
 * @returns a schema whose defaults are `{ exposeTool: false, toolLanguage: 'auto' }`.
 */
export async function buildConfig() {
  const schema = await loadSchema()
  return schema.object({
    exposeTool: schema.boolean()
      .default(false)
      .description('Expose the model-facing homepage tool. It reads this machine; keep it off unless a session needs it.')
      .volatile(),
    toolLanguage: schema.union([schema.const('auto'), schema.const('en'), schema.const('zh')])
      .default('auto')
      .description('Language of the tool text. auto follows the saved UI locale and otherwise answers in English.')
      .volatile(),
  })
}
