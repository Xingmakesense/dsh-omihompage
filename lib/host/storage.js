/**
 * Storage: where this plugin keeps its files, and the shape of the one document
 * every browser paints from.
 *
 * One directory, `<DSH_HOME>/storages/dsh-omihompage/` (`DSH_HOME` defaults to
 * `~/.dsh`), resolved per call rather than at import time so a `DSH_HOME`
 * change between two calls is honoured. Every JSON write goes through a
 * sibling `.tmp` file plus `rename`, so an existing file is never left
 * half-written.
 *
 * @module dsh-omihompage/host/storage
 */
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DEFAULT_SCHEME } from '../default-state.js'
import { createSkillStore } from './skills.js'

/** @returns the DSH home directory this process is configured with. */
export function dshHome() {
  const fromEnv = process.env.DSH_HOME
  return fromEnv && fromEnv.trim() !== '' ? fromEnv : join(homedir(), '.dsh')
}

/** @returns this plugin's own storage directory. */
export function storageRoot() { return join(dshHome(), 'storages', 'dsh-omihompage') }
/** @returns the balance ledger file path. */
export function ledgerPath() { return join(storageRoot(), 'balance-ledger.json') }
/** @returns the persisted UI state file path. */
export function statePath() { return join(storageRoot(), 'home-state.json') }
/** @returns the plugin-audit history file path. */
export function auditHistoryPath() { return join(storageRoot(), 'plugin-audit-history.json') }
/** @returns the directory a review session works in (never one of the user's workspaces). */
export function auditWorkspaceDir() { return join(dshHome(), 'plugin-audit') }

/**
 * @param cwd - a session working directory, or null for the user roots alone.
 * @returns the local Skill store for this call, scanning that project's own
 *   roots instead of whatever directory this process happens to be in.
 */
export function skillStore(cwd) {
  return createSkillStore({
    dshHome: dshHome(),
    agentsHome: process.env.DSH_AGENTS_HOME,
    projectCwd: cwd === undefined || cwd === null || String(cwd).trim() === '' ? null : String(cwd),
  })
}

let skillSourceCache = null
/**
 * The external Skill sources (ClawHub and friends), imported lazily: a profile
 * whose installation predates this module still answers `skillList`, and the
 * Discover pane is the only surface that needs the network half at all.
 * @returns the source adapter.
 */
export async function skillSources() {
  if (skillSourceCache !== null) return skillSourceCache
  const module = await import('./skill-sources.js')
  skillSourceCache = module.createSkillSources({})
  return skillSourceCache
}

/** @returns `options.cwd` as a trimmed string, or null. */
export function cwdOf(options) {
  const value = options && options.cwd
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/**
 * Resolve the absolute directory one destination name means, so the client
 * never has to know a path.
 * @param destination - `'user-dsh'` (default) or `'user-agents'`.
 * @returns the absolute directory.
 */
export function installRoot(destination) {
  if (destination === 'user-agents') {
    const configured = process.env.DSH_AGENTS_HOME
    const base = configured && configured.trim() !== '' ? configured : join(homedir(), '.agents')
    return join(base, 'skills')
  }
  return join(dshHome(), 'skills')
}

/**
 * Read one JSON document, tolerating a missing or damaged file.
 * @param path - file to read.
 * @param fallback - value returned when the file cannot be used.
 * @returns the parsed value or the fallback.
 */
export async function readJson(path, fallback) {
  try {
    const text = await readFile(path, 'utf8')
    const value = JSON.parse(text)
    return value === null || typeof value !== 'object' ? fallback : value
  } catch { return fallback }
}

let writeSeq = 0

/**
 * Write one JSON document atomically enough for a local cache.
 * Uses a per-call temp file so concurrent writes never collide, and cleans up
 * on rename fallback.
 * @param path - destination file.
 * @param value - JSON-serializable value.
 * @returns nothing; a write failure propagates to the caller.
 */
export async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true })
  const text = JSON.stringify(value)
  const temp = path + '.' + process.pid + '.' + (++writeSeq) + '.tmp'
  try {
    await writeFile(temp, text, 'utf8')
    try {
      await rename(temp, path)
    } catch {
      await writeFile(path, text, 'utf8')
      await unlink(temp).catch(() => {})
    }
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

// ---------------------------------------------------------------- state

/** @returns whether a new state section is a plain JSON map, not a list. */
function stateMap(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @returns a bounded card id; prototype-related keys are never map entries. */
function cardStateId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
    && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value)
    && !['__proto__', 'prototype', 'constructor'].includes(value)
}

/** @returns a finite, bounded number without coercing strings or booleans. */
function textureNumber(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined
}

/** @returns a safe CSS length (numbers remain px), or undefined. */
function textureLength(value, min, max) {
  if (typeof value === 'number') return textureNumber(value, min, max)
  if (typeof value !== 'string' || value.length > 32) return undefined
  const match = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|%|em|rem|vh|vw)$/.exec(value.trim())
  if (!match) return undefined
  const number = Number(match[1])
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) + match[2] : undefined
}

/** @returns a browser image URL only; never fetches anything on the host. */
function textureImage(value) {
  if (typeof value !== 'string' || value.length > 2 * 1024 * 1024 || /[\u0000-\u001f\u007f]/.test(value)) return undefined
  const text = value.trim()
  if (/^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|svg\+xml)(?:;[^,]*)?,/i.test(text)) return text
  if (text.length > 8192 || !/^https?:\/\//i.test(text)) return undefined
  try {
    const url = new URL(text)
    if (url.hostname && !url.username && !url.password) return text
  } catch { /* malformed URLs do not become CSS values */ }
  return undefined
}

/** Mix-blend modes a texture may use to settle into the card surface. */
const TEXTURE_BLENDS = ['normal', 'multiply', 'screen', 'luminosity', 'soft-light']

/** @returns an allowlisted texture override; missing properties use client defaults. */
function normalizeTexture(value) {
  if (typeof value === 'string') value = { icon: value }
  if (!stateMap(value)) return undefined
  const result = {}
  if (typeof value.icon === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value.icon)) result.icon = value.icon
  if (typeof value.tint === 'string' && value.tint.length <= 128
    && /^(?:#[a-fA-F0-9]{3,8}|[a-zA-Z]+|(?:rgb|rgba|hsl|hsla)\([0-9.,%+\-\s/]+\)|var\(--[a-zA-Z0-9_-]+(?:,\s*#[a-fA-F0-9]{3,8})?\))$/.test(value.tint)) result.tint = value.tint
  const image = textureImage(value.image)
  if (image !== undefined) result.image = image
  const opacity = textureNumber(value.opacity, 0, 100)
  if (opacity !== undefined) result.opacity = opacity
  if (typeof value.fade === 'boolean') result.fade = value.fade
  const fadePosition = textureNumber(value.fadePosition, 0, 100)
  if (fadePosition !== undefined) result.fadePosition = fadePosition
  if (TEXTURE_BLENDS.includes(value.blend)) result.blend = value.blend
  const size = textureLength(value.size, 0, 4096)
  if (size !== undefined) result.size = size
  const bleed = textureLength(value.bleed, -2048, 2048)
  if (bleed !== undefined) result.bleed = bleed
  if (['left', 'center', 'right'].includes(value.anchor)) result.anchor = value.anchor
  if (['contain', 'cover'].includes(value.fit)) result.fit = value.fit
  const angle = typeof value.rotate === 'string' && /^-?(?:\d+(?:\.\d+)?|\.\d+)deg$/.test(value.rotate.trim())
    ? Number(value.rotate.trim().slice(0, -3)) : value.rotate
  const rotate = textureNumber(angle, -360, 360)
  if (rotate !== undefined) result.rotate = rotate
  if (Array.isArray(value.offset) && value.offset.length === 2) {
    const offset = value.offset.map((part) => textureLength(part, -2048, 2048))
    if (offset.every((part) => part !== undefined)) result.offset = offset
  }
  return result
}

/** @returns at most 128 card overrides; null explicitly disables a texture. */
function normalizeAppearance(value) {
  const result = {}
  if (!stateMap(value)) return result
  for (const [id, texture] of Object.entries(value).filter(([id]) => cardStateId(id)).slice(0, 128)) {
    const normalized = texture === null ? null : normalizeTexture(texture)
    if (normalized !== undefined) result[id] = normalized
  }
  return result
}

/** @returns at most 128 distinct hidden card ids, retaining their order. */
function normalizeHidden(value) {
  return Array.isArray(value) ? [...new Set(value.filter(cardStateId))].slice(0, 128) : []
}

/** @returns per-card font-size multipliers, bounded to the range the client applies. */
function normalizeType(value) {
  const result = {}
  if (!stateMap(value)) return result
  for (const [cardId, items] of Object.entries(value).filter(([id]) => cardStateId(id)).slice(0, 128)) {
    if (!stateMap(items)) continue
    const scales = {}
    for (const [key, scale] of Object.entries(items).filter(([id]) => cardStateId(id)).slice(0, 64)) {
      if (typeof scale !== 'number' || !Number.isFinite(scale)) continue
      scales[key] = Math.round(Math.max(0.5, Math.min(3, scale)) * 100) / 100
    }
    if (Object.keys(scales).length > 0) result[cardId] = scales
  }
  return result
}

/** @returns one state record, with every persisted section normalised. */
function normalizeState(value) {
  return {
    version: 1,
    order: Array.isArray(value.order) ? value.order.filter((id) => typeof id === 'string') : [],
    layout: value.layout && typeof value.layout === 'object' ? value.layout : {},
    effects: value.effects && typeof value.effects === 'object' ? value.effects : {},
    controls: value.controls && typeof value.controls === 'object' ? value.controls : {},
    settings: value.settings && typeof value.settings === 'object' ? value.settings : {},
    appearance: normalizeAppearance(value.appearance),
    hidden: normalizeHidden(value.hidden),
    type: normalizeType(value.type),
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
  }
}

/** In-memory cache for home-state.json keyed by path + file mtime/size. */
let stateFileCache = null

async function readStateRaw(path) {
  try {
    const info = await stat(path)
    if (
      stateFileCache !== null
      && stateFileCache.path === path
      && stateFileCache.mtimeMs === info.mtimeMs
      && stateFileCache.size === info.size
    ) {
      return stateFileCache.value
    }
    const text = await readFile(path, 'utf8')
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object') return null
    stateFileCache = { path, mtimeMs: info.mtimeMs, size: info.size, value }
    return value
  } catch {
    if (stateFileCache !== null && stateFileCache.path === path) stateFileCache = null
    return null
  }
}

/**
 * @returns the persisted UI state, or the shipped default scheme when this
 *   profile has never written one (cloned: the caller owns the result).
 */
export async function loadState() {
  const value = await readStateRaw(statePath())
  if (!value || typeof value !== 'object') {
    return normalizeState(JSON.parse(JSON.stringify(DEFAULT_SCHEME)))
  }
  return normalizeState(JSON.parse(JSON.stringify(value)))
}

/**
 * Merge one state patch. Whole sections are replaced rather than deep-merged so
 * a removed card id cannot survive in the file forever.
 * @param patch - partial state; unknown sections are ignored.
 * @returns the persisted state.
 */
export async function saveState(patch) {
  const path = statePath()
  const existing = await readStateRaw(path)
  const hadDisk = existing !== null && typeof existing === 'object'
  const current = hadDisk ? normalizeState(JSON.parse(JSON.stringify(existing))) : normalizeState(JSON.parse(JSON.stringify(DEFAULT_SCHEME)))
  const next = Object.assign({}, current)
  if (patch && typeof patch === 'object') {
    for (const key of ['order', 'layout', 'effects', 'controls', 'settings']) {
      if (patch[key] !== undefined && patch[key] !== null && typeof patch[key] === 'object') next[key] = patch[key]
    }
    if (stateMap(patch.appearance)) next.appearance = normalizeAppearance(patch.appearance)
    if (Array.isArray(patch.hidden)) next.hidden = normalizeHidden(patch.hidden)
    if (stateMap(patch.type)) next.type = normalizeType(patch.type)
  }
  next.version = 1
  if (hadDisk) {
    const same = JSON.stringify({ ...current, updatedAt: 0 }) === JSON.stringify({ ...next, updatedAt: 0 })
    if (same) return current
  }
  next.updatedAt = Date.now()
  await writeJson(path, next)
  try {
    const info = await stat(path)
    stateFileCache = { path, mtimeMs: info.mtimeMs, size: info.size, value: next }
  } catch {
    stateFileCache = null
  }
  return next
}

/** @returns the saved plugin audits, or an empty list when nothing is readable. */
export async function readAuditHistory() {
  try {
    const raw = await readFile(auditHistoryPath(), 'utf8')
    const held = JSON.parse(raw)
    return Array.isArray(held && held.audits) ? held.audits : []
  } catch {
    return []
  }
}

/**
 * Save the audits, best effort: a history that cannot be written must not break
 * the review that produced it.
 * @param audits - the records, newest first.
 */
export async function writeAuditHistory(audits) {
  try {
    await writeJson(auditHistoryPath(), { version: 1, audits })
  } catch { /* the record stays in memory only */ }
}
