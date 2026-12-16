#!/usr/bin/env node
/**
 * Build lib/client.js from lib/framework.part.js plus one module per card in
 * lib/cards/.
 *
 * Why a build step exists at all: the browser receives exactly ONE artifact per
 * plugin — `window.__ModuleLoader__.load({ id, factory })` — and the client
 * module system resolves modules by package name, not by relative path, so a
 * plugin cannot fetch its own chunks at runtime. Card
 * sources are therefore concatenated into that single factory at build time,
 * which is what lets each card live in its own file without a runtime import.
 *
 * Discovery is by directory: drop `lib/cards/<id>.js` in and it is registered.
 * A file whose name starts with `_` is a partial: it is spliced BEFORE the cards,
 * in the same wrapper, and is expected to attach what it defines to `kit` (for
 * example `kit.github = {...}`) so the cards that follow can share it.
 *
 * Usage:
 *   node scripts/build-client.mjs           write lib/client.js
 *   node scripts/build-client.mjs --check   exit 1 when it is out of date
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { DEFAULT_AUDIT_INSTRUCTIONS } from '../lib/audit-instructions.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const frameworkPath = join(root, 'lib', 'framework.part.js')
const cardsDir = join(root, 'lib', 'cards')
const archiveClientPath = join(root, 'vendor', 'archive-manager', 'lib', 'client.js')
const packageJsonPath = join(root, 'package.json')
const outPath = join(root, 'lib', 'client.js')
const MARKER = '    /* @cards */'
const VERSION_MARKER = "/* @plugin-version */ ''"

/** @returns the package version string from package.json. */
export function readPluginVersion(path = packageJsonPath) {
  try {
    const pkg = JSON.parse(readFileSync(path, 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version.trim() : ''
  } catch {
    return ''
  }
}

/** @returns the partial source files (`_`-prefixed), spliced before the cards. */
export function partialFiles(dir = cardsDir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((name) => name.endsWith('.js') && name.startsWith('_')).sort()
}

/** @returns the card source files, in the order they are spliced. */
export function cardFiles(dir = cardsDir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.js') && !name.startsWith('_'))
    .sort()
}

/**
 * Normalize CRLF to LF.
 *
 * `.gitattributes` checks every text file out with `eol=lf`, but a worktree that
 * predates the attribute (or an editor that saved CRLF) must not change what
 * this script produces: the same commit has to build the same bytes on every
 * machine, or `--check` fails for reasons that have nothing to do with the code.
 *
 * @param text - a source file's text, with either line ending.
 * @returns the text with LF endings only.
 */
export function normalizeEol(text) {
  return String(text).replace(/\r\n/g, '\n')
}

/** Indent every non-empty line of a block by two spaces. */
function indent(text) {
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? line : '  ' + line))
    .join('\n')
}

/**
 * @param source - one card's source text, already normalized to LF.
 * @returns the card body without its module doc comment (already in the banner).
 */
function stripHeader(source) {
  // `\r?\n` as well as normalization, so a caller that hands over CRLF source
  // directly still gets its header removed instead of shipping it twice.
  return source.replace(/^\/\*\*[\s\S]*?\*\/\r?\n/, '')
}

/**
 * @param options - `{ framework, cards, partials, vendor, pluginVersion }`: the
 *   framework source, card sources keyed by filename, optional vendored
 *   archive-manager client bundle, and optional plugin version string.
 * @returns the artifact text.
 */
export function compose({ framework, cards, partials = [], vendor = '', pluginVersion = readPluginVersion() }) {
  // Normalized once, here, so the artifact is a function of the committed text
  // and not of the line endings the worktree happens to hold.
  const source = normalizeEol(framework).replace(VERSION_MARKER, () => JSON.stringify(String(pluginVersion || '')))
  const count = source.split(MARKER).length - 1
  if (count !== 1) throw new Error('framework.part.js must contain exactly one ' + MARKER + ' marker, found ' + count)
  if (cards.length === 0) throw new Error('no card sources found in ' + cardsDir)

  const wrap = ([name, cardSource]) => {
    const id = name.replace(/\.js$/, '')
    const banner = '    // ' + '-'.repeat(Math.max(4, 66 - id.length)) + ' ' + id + '\n'
      + '    // lib/cards/' + name + '\n'
    return banner + '    ;(function (kit) {\n' + indent(stripHeader(normalizeEol(cardSource)).replace("/* @audit-instructions */ ''", () => JSON.stringify(DEFAULT_AUDIT_INSTRUCTIONS))) + '    })(Kit)\n'
  }
  const spliced = partials.map(wrap).concat(cards.map(wrap)).join('\n')

  const banner = '/**\n'
    + ' * dsh-omihompage — Client half. GENERATED FILE — do not edit.\n'
    + ' *\n'
    + ' * Built by scripts/build-client.mjs from vendor/archive-manager/lib/client.js,\n'
    + ' * lib/framework.part.js, and every module in lib/cards/ (one file per card,\n'
    + ' * spliced in filename order). Run `npm run build` after changing any source,\n'
    + ' * and `npm run check:build` before shipping: it fails while this file is out\n'
    + ' * of date. Line endings are normalized on both sides, so a CRLF worktree\n'
    + ' * cannot stale this file.\n'
    + ' *\n'
    + ' * The card sources are the finished text of each module, so read those for\n'
    + ' * anything below the framework: lib/cards/' + cards.map(([name]) => name).join(', lib/cards/') + '\n'
    + ' */\n'

  const vendorSource = vendor ? normalizeEol(vendor).trimEnd() : ''
  if (vendorSource && !vendorSource.includes('id: "@michengai/dsh-archive-manager"')) {
    throw new Error('vendor archive-manager client no longer registers the @michengai/dsh-archive-manager module id')
  }

  // The replacement must be a function: a card may legitimately contain `$&`
  // (a RegExp escape, for example), and String.replace would expand it into the
  // marker itself — a corruption that still parses, so only a diff or a
  // composition test catches it.
  const homepageBundle = source.replace(MARKER, () => spliced.trimEnd())
  return banner + (vendorSource ? vendorSource + '\n' : '') + homepageBundle
}

/** @returns `{ framework, cards, partials, vendor, pluginVersion }` read from disk. */
export function readSources() {
  const framework = readFileSync(frameworkPath, 'utf8')
  const read = (names) => names.map((name) => [name, readFileSync(join(cardsDir, name), 'utf8')])
  const vendor = existsSync(archiveClientPath) ? readFileSync(archiveClientPath, 'utf8') : ''
  return {
    framework,
    cards: read(cardFiles()),
    partials: read(partialFiles()),
    vendor,
    pluginVersion: readPluginVersion(),
  }
}

const invokedDirectly = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false
if (invokedDirectly) {
  const { framework, cards, partials, vendor, pluginVersion } = readSources()
  const artifact = compose({ framework, cards, partials, vendor, pluginVersion })
  if (process.argv.includes('--check')) {
    const current = existsSync(outPath) ? readFileSync(outPath, 'utf8') : ''
    // Compare with line endings normalized: a CRLF checkout of a committed LF
    // artifact is not a stale artifact, and failing on it would report a
    // platform difference as a build defect.
    if (normalizeEol(current) !== normalizeEol(artifact)) {
      const a = normalizeEol(current).split('\n')
      const b = normalizeEol(artifact).split('\n')
      let line = 0
      while (line < Math.max(a.length, b.length) && a[line] === b[line]) line += 1
      console.error('lib/client.js is out of date with lib/framework.part.js + lib/cards/.')
      console.error('  first difference at line ' + (line + 1))
      console.error('  on disk : ' + String(a[line] === undefined ? '<eof>' : a[line]).slice(0, 110))
      console.error('  rebuilt : ' + String(b[line] === undefined ? '<eof>' : b[line]).slice(0, 110))
      console.error('  run: npm run build')
      process.exit(1)
    }
    console.log('build-client: lib/client.js is up to date (' + cards.length + ' card modules)')
  } else {
    writeFileSync(outPath, artifact)
    console.log('build-client: wrote lib/client.js (' + artifact.split('\n').length + ' lines, ' + cards.length + ' card modules)')
  }
}
