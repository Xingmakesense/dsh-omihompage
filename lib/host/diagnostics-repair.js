/**
 * Session diagnosis, log repair and session details for dsh-omihompage.
 *
 * Zero hard dependencies: uses only Node built-ins plus optional dynamic
 * imports of DSH session peers during actual repair. When the host's
 * `workspaceRegistry` already provides `diagnoseSession` / `repairSession` /
 * `sessionDetails`, delegates to it cleanly; otherwise runs the self-contained
 * verification and atomic repair pipeline against `sessions` and
 * `sessionPersistence`.
 *
 * @module dsh-omihompage/host/diagnostics-repair
 */
import { createHash, randomUUID } from 'node:crypto'
import { link, lstat, open, readdir, readFile, rename, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import * as zlib from 'node:zlib'
import { messageOf, service } from './context.js'

const LIMIT = 32 * 1024 * 1024

function asRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('expected an object record')
  }
  return value
}

function errorCodeOf(error) {
  return error && typeof error === 'object' && typeof error.code === 'string' ? error.code : undefined
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function normalizeSessionId(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 1024) {
    throw new TypeError('会话 ID 无效 / invalid sessionId')
  }
  return value.trim()
}

function normalizeToken(value) {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new TypeError('修复凭据无效 / invalid repair token')
  }
  return value
}

function unwrapResponse(response, method) {
  if (response && typeof response === 'object' && response.ok === false) {
    throw new Error(response.error?.message || method + ' failed')
  }
  return response && typeof response === 'object' && response.ok === true ? response.value : response
}

/** Classify a session-read error into structured diagnostic code, reason, and advice. */
export function classifySessionError(error) {
  const message = messageOf(error)
  const descriptions = {
    'repair-frame': [
      '旧版修复生成的压缩格式不符合宿主要求',
      '重新诊断可纠正压缩帧格式，原始日志保持不变。',
    ],
    'legacy-source': [
      '旧版消息来源不受新版 DSH 支持',
      '运行诊断，检查是否为可转换的旧版来源。',
    ],
    missing: [
      '会话日志或附件路径不存在',
      '检查原目录或磁盘是否可用；缺失正文不能通过重建缓存恢复。',
    ],
    permission: [
      '没有权限读取会话文件',
      '检查目录访问权限、文件占用与安全软件限制，再重试。',
    ],
    corrupt: [
      '会话日志可能损坏或未完整写入',
      '保留现有日志，检查磁盘和原始文件；不自动截断或删除消息。',
    ],
    unknown: [
      '会话暂时无法读取',
      '先重试；仍失败时按具体错误检查宿主兼容性。',
    ],
  }
  const codes = { ENOENT: 'missing', EACCES: 'permission', EPERM: 'permission' }
  const patterns = [
    ['repair-frame', /first frame is not exactly one header line/],
    ['legacy-source', /unclassified message source/],
    ['missing', /ENOENT|不存在|not found/i],
    ['permission', /EACCES|EPERM|permission/i],
    ['corrupt', /corrupt|JSON|incomplete|truncat|损坏|SessionFormatError/i],
  ]
  const rawCode = errorCodeOf(error)
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name ?? '') : ''
  const explicit = typeof rawCode === 'string' ? codes[rawCode] ?? rawCode : ''
  if (Object.hasOwn(descriptions, explicit)) {
    const [reason, advice] = descriptions[explicit]
    return { code: explicit, reason, advice }
  }
  if (/requires toolCallId matching its tool source|tool call id requires a nonempty string/i.test(message)) {
    return {
      code: 'corrupt',
      reason: '日志尾部有未闭合的工具调用，且 toolCallId 为空',
      advice: '保留现有日志，检查磁盘和原始文件；不自动截断或改写日志。',
    }
  }
  const namedCorrupt = name === 'SessionFormatError' || name === 'SessionPersistenceCorruptionError' ? 'corrupt' : undefined
  const code = namedCorrupt ?? patterns.find(([, pattern]) => pattern.test(message))?.[0] ?? 'unknown'
  const [reason, advice] = descriptions[code]
  return { code, reason, advice }
}

/** Count user-authored conversation turns in a decoded event list. */
export function countConversationTurns(events) {
  if (!Array.isArray(events)) throw new TypeError('会话日志无效')
  return events.filter((value) => {
    if (!value || typeof value !== 'object' || value.type !== 'user/message') return false
    const data = value.data
    const message = (data && typeof data === 'object' && 'message' in data ? data.message : undefined) ?? data
    if (!message || typeof message !== 'object') return false
    const source = 'source' in message ? message.source : undefined
    const kind = source && typeof source === 'object' && 'kind' in source ? source.kind : undefined
    return !kind || kind === 'user'
  }).length
}

/** Decompress a single zstd frame with strict output bounds. */
export function decompressFrame(bytes, maxOutputLength) {
  const result = asRecord(zlib.zstdDecompressSync(bytes, { info: true, maxOutputLength }))
  const engine = asRecord(result.engine)
  if (!Buffer.isBuffer(result.buffer) || typeof engine.bytesWritten !== 'number') {
    throw new Error('压缩帧返回格式无效')
  }
  return { buffer: result.buffer, engine: { bytesWritten: engine.bytesWritten } }
}

/** Decode a plain or zstd-compressed JSONL session log into parsed records. */
export function decodeRepairLog(bytes, compressed) {
  if (bytes.length > LIMIT) throw new Error('日志超过 32 MB，需离线处理')
  const chunks = []
  let offset = 0
  let size = 0
  if (compressed && typeof zlib.zstdDecompressSync !== 'function') {
    throw new Error('当前 Node.js 不支持压缩日志诊断')
  }
  while (compressed && offset < bytes.length) {
    const result = decompressFrame(bytes.subarray(offset), LIMIT - size)
    if (!result.engine.bytesWritten) throw new Error('压缩日志没有完整帧')
    offset += result.engine.bytesWritten
    size += result.buffer.length
    chunks.push(result.buffer)
    if (size > LIMIT) throw new Error('解压日志超过 32 MB，需离线处理')
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(compressed ? Buffer.concat(chunks) : bytes)
  if (!text.endsWith('\n')) throw new Error('日志末尾不完整，不能自动修复')
  return text.trimEnd().split('\n').map((line) => asRecord(JSON.parse(line)))
}

function pluginSource(plugin, extra = {}) {
  return { kind: 'plugin', plugin, ...extra }
}

function assertKnownHintShape(source, kind) {
  if (Object.keys(source).some((key) => !['kind', 'form'].includes(key)) || source.form !== 'hint') {
    throw new Error('旧版提示来源 ' + kind + ' 形状未知，需人工检查')
  }
}

const LEGACY_SOURCE_RULES = [
  { kind: 'automation', convert: (source) => pluginSource('dsh-automation', { form: 'notice', summary: JSON.stringify(source) }) },
  {
    kind: 'instruction-hint',
    convert: (source) => {
      assertKnownHintShape(source, 'instruction-hint')
      return pluginSource('agent-instructions')
    },
  },
  {
    kind: 'delivery-contract',
    convert: (source) => {
      assertKnownHintShape(source, 'delivery-contract')
      return pluginSource('delivery-contract')
    },
  },
]
const LEGACY_SOURCE_RULES_BY_KIND = new Map(LEGACY_SOURCE_RULES.map((rule) => [rule.kind, rule]))

/** Rewrite known legacy v0 message sources to plugin attribution without touching body text. */
export function normalizeAutomationSources(input) {
  const rows = structuredClone(input)
  let count = 0
  const fix = (value) => {
    if (!value || typeof value !== 'object') return
    const message = asRecord(value)
    const candidate = message.source
    if (!candidate || typeof candidate !== 'object') return
    const source = asRecord(candidate)
    const rule = typeof source.kind === 'string' ? LEGACY_SOURCE_RULES_BY_KIND.get(source.kind) : undefined
    if (!rule) return
    if (
      rule.kind === 'automation'
      && (
        Object.keys(source).some((key) => !['kind', 'automationId', 'runId', 'scheduledFor'].includes(key))
        || !['automationId', 'runId', 'scheduledFor'].every((key) => typeof source[key] === 'string' && source[key].length > 0 && source[key].length < 512)
        || !Number.isFinite(Date.parse(String(source.scheduledFor)))
      )
    ) {
      throw new Error('自动化归属信息不完整或存在未知字段，需人工检查')
    }
    message.source = rule.convert(source)
    count++
  }
  for (const row of rows.slice(1)) {
    const data = row.data && typeof row.data === 'object' ? asRecord(row.data) : {}
    if (row.type === 'user/message') fix(data)
    if (typeof row.type === 'string' && ['assistant/message', 'tool/result'].includes(row.type)) fix(data.message)
    if (row.type === 'agent/inbox/spliced' && Array.isArray(data.inserted)) data.inserted.forEach(fix)
    if (row.type === 'session/title-llm-request' && Array.isArray(data.messages)) data.messages.forEach(fix)
  }
  return { rows, count }
}

async function regularFile(path) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > LIMIT) {
    throw new Error('工件不是可安全处理的常规日志文件')
  }
}

async function regularDirectory(directory) {
  let current = resolve(directory)
  while (true) {
    const parent = dirname(current)
    if (parent === current) return
    const stat = await lstat(current)
    if (stat.isSymbolicLink()) throw new Error('会话目录存在链接重定向，需人工处理')
    if (!stat.isDirectory()) throw new Error('会话路径不是常规目录，需人工处理')
    current = parent
  }
}

export function childCatalogFact(header, events, inheritedEventCount) {
  if (typeof header?.id !== 'string' || header.id.length === 0) return
  if (typeof header.createdAt !== 'number' || !Number.isSafeInteger(header.createdAt) || header.createdAt < 0) return
  if (!Number.isSafeInteger(inheritedEventCount) || inheritedEventCount < 0) return
  const descriptors = events.filter((event) => event.type === 'subagent/descriptor' && typeof event.seq === 'number' && event.seq >= inheritedEventCount)
  return { childId: header.id, childCreatedAt: header.createdAt, descriptorCount: descriptors.length, descriptor: descriptors[0]?.data ?? null }
}

/** Verify ownership of a JSONL session directory under the persistence root. */
export function jsonlSessionDirectory(persistence, header, location) {
  if (!persistence || persistence.name !== 'session-persistence-jsonl' || !location || location.kind !== 'jsonl') return
  const root = persistence.root ?? persistence.config?.root
  if (typeof root !== 'string' || !isAbsolute(root) || typeof location.path !== 'string' || !isAbsolute(location.path)) return
  if (!/^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/.test(basename(location.path))) return
  if (typeof header?.id !== 'string' || header.id.length === 0) return
  const encode = (text) => text.replace(/[^A-Za-z0-9._-]/g, (ch) => `~${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`)
  const segment = header.id === '.' ? '~002E' : header.id === '..' ? '~002E~002E' : encode(header.id)
  let project = '_no-cwd'
  if (header.cwd !== undefined) {
    if (typeof header.cwd !== 'string' || header.cwd.length === 0) return
    const readable = encode(header.cwd.replace(/[\\/:]+/g, '-')).replace(/^-+/, '') || 'root'
    project = `--${readable.slice(0, 251)}--`
  }
  const directory = join(resolve(root), project, segment)
  if (location.path !== join(directory, basename(location.path))) return
  return directory
}

/** Prepare an atomic, tamper-checked repair plan for a v0 session log. */
export async function prepareAutomationRepair({ directory, target, sessionId, format }) {
  if (!format || !Number.isInteger(format.currentVersion) || format.currentVersion < 3 || typeof format.createRestore !== 'function') {
    throw new Error('当前宿主不支持此修复，请升级 DSH 后重试')
  }
  await regularDirectory(directory)
  const names = (await readdir(directory)).filter((name) => /^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/.test(name))
  const sources = names.filter((name) => /^session\.jsonl(?:\.zstd)?$/.test(name))
  if (sources.length !== 1 || names.some((name) => name !== sources[0] && name !== basename(target))) {
    throw new Error('发现多个或非旧版日志工件，请先检查代际状态')
  }
  const source = join(directory, sources[0])
  await regularFile(source)
  const bytes = await readFile(source)
  const rows = decodeRepairLog(bytes, source.endsWith('.zstd'))
  if (rows[0]?.type !== 'session' || rows[0]?.version !== 0 || rows[0]?.id !== sessionId) {
    throw new Error('日志身份或版本不匹配，不能自动修复')
  }
  const normalized = normalizeAutomationSources(rows)
  if (!normalized.count) throw new Error('未找到符合修复规则的旧版来源')
  const restore = format.createRestore(normalized.rows[0])
  normalized.rows.slice(1).forEach((row) => restore.decodeRow(row))
  const artifact = restore.finish()
  const lines = [
    format.encodeHeader(artifact.header, artifact.inheritedEventCount),
    ...artifact.events.map((event) => format.encodeEvent(event)),
  ]
  const verify = format.createRestore(lines[0])
  lines.slice(1).forEach((row) => verify.decodeRow(row))
  const checked = verify.finish()
  await format.validate?.(checked)
  if (checked.header.id !== sessionId || checked.events.length !== artifact.events.length || checked.inheritedEventCount !== artifact.inheritedEventCount) {
    throw new Error('生成物校验失败')
  }
  const plain = Buffer.from(lines.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8')
  if (plain.length > LIMIT) throw new Error('修复结果超过处理上限')
  const compress = (value) => zlib.zstdCompressSync(value, { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } })
  const headerBytes = Buffer.from(JSON.stringify(lines[0]) + '\n', 'utf8')
  const output = target.endsWith('.zstd')
    ? Buffer.concat([compress(headerBytes), ...(lines.length > 1 ? [compress(plain.subarray(headerBytes.length))] : [])])
    : plain
  await format.validateBytes?.(output)

  let previousTarget
  if (names.includes(basename(target))) {
    await regularFile(target)
    previousTarget = await readFile(target)
    if (!target.endsWith('.zstd')) throw new Error('已有新版日志，不能覆盖')
    const first = decompressFrame(previousTarget, LIMIT)
    if (first.engine.bytesWritten !== previousTarget.length || !first.buffer.equals(plain) || first.buffer.indexOf(10) === first.buffer.length - 1) {
      throw new Error('已有日志与旧版修复产物不匹配，不能覆盖')
    }
  }

  const token = digest(previousTarget ? Buffer.concat([bytes, previousTarget]) : bytes)
  const unchanged = async () => {
    if (digest(await readFile(source)) !== digest(bytes)) throw new Error('日志已变化，请重新诊断')
    if (previousTarget) {
      await regularFile(target)
      if (digest(await readFile(target)) !== digest(previousTarget)) throw new Error('修复产物已变化，请重新诊断')
    }
  }

  return {
    token,
    correctingFrame: Boolean(previousTarget),
    count: normalized.count,
    source,
    async publish(expectedToken, ensureIdle) {
      if (expectedToken !== token) throw new Error('日志已变化，请重新诊断')
      await ensureIdle()
      await regularFile(source)
      await unchanged()
      const temp = join(directory, '.omihompage-repair-' + randomUUID())
      let handle
      try {
        handle = await open(temp, 'wx', 0o600)
        await handle.writeFile(output)
        await handle.sync()
        await handle.close()
        handle = undefined
        await ensureIdle()
        await unchanged()
        if (previousTarget) {
          await rename(temp, target)
        } else {
          try {
            await link(temp, target)
          } catch (error) {
            const code = errorCodeOf(error)
            if (code !== 'EPERM' && code !== 'EXDEV' && code !== 'ENOTSUP') throw error
            // On restricted Windows volumes where hard-link is denied, verify
            // target is still absent and fall back to atomic rename.
            let exists = true
            try { await lstat(target) } catch (stErr) {
              if (errorCodeOf(stErr) === 'ENOENT') exists = false
              else throw stErr
            }
            if (exists) throw new Error('已有新版日志，不能覆盖')
            await rename(temp, target)
          }
        }
      } finally {
        if (handle) await handle.close()
        await unlink(temp).catch((error) => {
          if (errorCodeOf(error) !== 'ENOENT') throw error
        })
      }
    },
  }
}

async function hostRepairFormat(format, children = []) {
  if (!format || !Number.isInteger(format.currentVersion) || format.currentVersion < 3) {
    throw new Error('当前宿主不支持此修复，请升级 DSH 后重试')
  }
  if (typeof format.createRestore === 'function') return format
  if (typeof format.encodeHeader !== 'function' || typeof format.encodeEvent !== 'function') {
    throw new Error('当前宿主不支持此修复，请升级 DSH 后重试')
  }
  let catalog
  try {
    catalog = await import('@deepseek-ai/dsh-session-format-catalog')
  } catch {
    throw new Error('当前宿主不支持此修复，请升级 DSH 后重试')
  }
  if (typeof catalog.createSessionFormatCatalogWithChildren !== 'function') {
    throw new Error('当前宿主不支持此修复，请升级 DSH 后重试')
  }
  const bound = catalog.createSessionFormatCatalogWithChildren(children)
  return {
    ...format,
    createRestore(header) {
      return bound.createRestore(header, { recovery: 'recoverable', validation: 'transformed' })
    },
  }
}

async function listStoredHeaders(persistence) {
  if (!persistence || typeof persistence.list !== 'function') return []
  const items = await persistence.list()
  if (!Array.isArray(items)) return []
  return items.map((item) => (item && typeof item === 'object' && 'header' in item && item.header ? item.header : item)).filter((h) => h && typeof h.id === 'string')
}

async function readSessionHeader(ctx, sessionId) {
  const sessions = service(ctx, 'sessions')
  const live = typeof sessions?.get === 'function' ? sessions.get(sessionId) : undefined
  if (live?.header) return live.header
  const persistence = service(ctx, 'sessionPersistence')
  const headers = await listStoredHeaders(persistence)
  const found = headers.find((header) => header.id === sessionId)
  if (!found) throw new Error('会话不存在，请刷新列表')
  return found
}

async function readStoredEvents(persistence, sessionId) {
  if (!persistence) throw new Error('当前宿主不支持只读会话，请打开完整会话查看')
  if (typeof persistence.readFrom === 'function') {
    const result = await persistence.readFrom(sessionId, 0)
    if (Array.isArray(result)) return result
    if (result && Array.isArray(result.events)) return result.events
  }
  if (typeof persistence.open === 'function') {
    const reader = await persistence.open(sessionId, 'read')
    try {
      const events = []
      let cursor = 0
      while (true) {
        const batch = await reader.read(cursor, 500)
        if (!Array.isArray(batch) || batch.length === 0) break
        events.push(...batch)
        const last = batch[batch.length - 1]
        cursor = Number.isSafeInteger(last?.seq) ? last.seq + 1 : cursor + batch.length
        if (batch.length < 500) break
      }
      return events
    } finally {
      await reader?.close?.()
    }
  }
  throw new Error('当前宿主不支持只读会话，请打开完整会话查看')
}

async function readConversationEvents(ctx, sessionId) {
  const sessions = service(ctx, 'sessions')
  const live = typeof sessions?.get === 'function' ? sessions.get(sessionId) : undefined
  if (typeof live?.snapshotEvents === 'function') return live.snapshotEvents()
  return readStoredEvents(service(ctx, 'sessionPersistence'), sessionId)
}

async function ensureRepairIdle(ctx, sessionId) {
  const sessions = service(ctx, 'sessions')
  if (typeof sessions?.get === 'function' && sessions.get(sessionId)) {
    throw new Error('会话仍在宿主内打开，请关闭会话并重启 DSH 后修复')
  }
  const registry = service(ctx, 'workspaceRegistry')
  if (registry && typeof registry.requireState === 'function') {
    try {
      const state = registry.requireState()
      if (Array.isArray(state?.archivedSessionIds) && !state.archivedSessionIds.includes(sessionId)) {
        throw new Error('请先归档会话，再进行修复')
      }
    } catch (error) {
      if (messageOf(error).includes('请先归档')) throw error
    }
  }
}

async function collectChildCatalogFacts(ctx, sessionId) {
  const persistence = service(ctx, 'sessionPersistence')
  if (!persistence) return []
  const ids = new Set()
  const sessions = service(ctx, 'sessions')
  if (typeof sessions?.list === 'function') {
    for (const session of sessions.list()) {
      const header = session?.header
      if (header?.parentSession === sessionId && header.origin === 'subagent' && typeof session.id === 'string') ids.add(session.id)
    }
  }
  try {
    for (const header of await listStoredHeaders(persistence)) {
      if (header.parentSession === sessionId && header.origin === 'subagent') ids.add(header.id)
    }
  } catch { /* ignore child listing failure */ }
  const facts = []
  for (const childId of ids) {
    try {
      const header = await readSessionHeader(ctx, childId)
      const events = await readStoredEvents(persistence, childId)
      const fact = childCatalogFact(header, events, header.inheritedEventCount ?? 0)
      if (fact !== undefined) facts.push(fact)
    } catch { /* unreadable child skipped */ }
  }
  return facts
}

async function buildRepairPlan(ctx, sessionId) {
  const header = await readSessionHeader(ctx, sessionId)
  await ensureRepairIdle(ctx, sessionId)
  const persistence = service(ctx, 'sessionPersistence')
  if (!persistence || typeof persistence.locate !== 'function') {
    throw new Error('当前存储后端或格式不支持自动修复')
  }
  const location = await persistence.locate(header)
  const directory = location && jsonlSessionDirectory(persistence, header, location)
  const version = persistence.generationFormat?.currentVersion
  const currentGeneration = Number.isInteger(version) && version >= 3 ? new RegExp(`^session\\.v${version}\\.jsonl(?:\\.zstd)?$`) : undefined
  if (!directory || currentGeneration === undefined || !currentGeneration.test(basename(location.path))) {
    throw new Error('当前存储后端或格式不支持自动修复')
  }
  const format = await hostRepairFormat(persistence.generationFormat, await collectChildCatalogFacts(ctx, sessionId))
  let validateSessionLog = null
  try {
    const storeMod = await import('@deepseek-ai/dsh-session-store')
    if (typeof storeMod?.validateSessionLog === 'function') validateSessionLog = storeMod.validateSessionLog
  } catch { /* optional validation peer */ }

  return prepareAutomationRepair({
    directory,
    target: location.path,
    sessionId,
    format: {
      ...format,
      validateBytes: async (bytes) => {
        if (location.path.endsWith('.zstd')) {
          if (typeof persistence.readZstdPrefix !== 'function') {
            throw new Error('当前宿主缺少压缩日志校验能力')
          }
          const parsed = await persistence.readZstdPrefix(bytes)
          if (parsed.meta.id !== sessionId || parsed.tornTruncateTo !== undefined) {
            throw new Error('生成的压缩日志未通过宿主校验')
          }
        }
      },
      validate: (artifact) => {
        if (validateSessionLog) validateSessionLog(artifact.header, artifact.events, artifact.inheritedEventCount)
      },
    },
  })
}

const repairChains = new Map()
function enqueueRepair(sessionId, task) {
  const prev = repairChains.get(sessionId) || Promise.resolve()
  const run = prev.catch(() => {}).then(task)
  repairChains.set(sessionId, run)
  const cleanup = () => {
    if (repairChains.get(sessionId) === run) repairChains.delete(sessionId)
  }
  run.then(cleanup, cleanup)
  return run
}

/**
 * Diagnose one session: checks readability first, classifies failures, and
 * prepares a verifiable repair token when the failure is an eligible legacy log.
 */
export async function diagnoseSession(ctx, input) {
  const sessionId = normalizeSessionId(input?.sessionId)
  const registry = service(ctx, 'workspaceRegistry')
  if (registry && typeof registry.diagnoseSession === 'function') {
    return unwrapResponse(await registry.diagnoseSession({ sessionId }), 'diagnoseSession')
  }
  const result = { code: 'unknown', sessionId, repairable: false, repaired: false, token: '', count: 0, reason: '', advice: '' }
  try {
    await readSessionHeader(ctx, sessionId)
    await readConversationEvents(ctx, sessionId)
    return {
      ...result,
      code: 'healthy',
      reason: '会话已可正常读取',
      advice: '刷新会话详情即可，无需修复。',
    }
  } catch (error) {
    const diagnostic = classifySessionError(error)
    result.code = diagnostic.code
    result.reason = diagnostic.reason
    result.advice = diagnostic.advice
  }
  try {
    const plan = await buildRepairPlan(ctx, sessionId)
    return {
      ...result,
      code: plan.correctingFrame ? 'ready-frame' : 'ready',
      repairable: true,
      token: plan.token,
      count: plan.count,
      reason: plan.correctingFrame
        ? '发现旧版修复的压缩帧问题，已通过宿主读取校验'
        : `发现 ${plan.count} 处旧版来源，已通过宿主格式转换校验`,
      advice: '将来源改写为宿主支持的插件归属，保留正文，生成新版日志；旧日志原样保留。请确保其他 DSH 进程未打开该会话。',
    }
  } catch (error) {
    return {
      ...result,
      code: result.code === 'unknown' ? 'blocked' : result.code,
      advice: (result.advice + ' 暂不能自动修复：' + messageOf(error)).slice(0, 1000),
    }
  }
}

/**
 * Execute an atomic, lease-protected session repair using the diagnosis token.
 */
export async function repairSession(ctx, input) {
  const sessionId = normalizeSessionId(input?.sessionId)
  const token = normalizeToken(input?.token)
  if (!token) throw new Error('请先诊断，再确认修复')
  const registry = service(ctx, 'workspaceRegistry')
  if (registry && typeof registry.repairSession === 'function') {
    return unwrapResponse(await registry.repairSession({ sessionId, token }), 'repairSession')
  }
  return enqueueRepair(sessionId, async () => {
    const plan = await buildRepairPlan(ctx, sessionId)
    const persistence = service(ctx, 'sessionPersistence')
    if (!persistence || typeof persistence.acquireLease !== 'function') {
      throw new Error('当前宿主缺少会话写锁，无法安全修复')
    }
    const lease = await persistence.acquireLease(sessionId, undefined, dirname(plan.source))
    try {
      await plan.publish(token, () => ensureRepairIdle(ctx, sessionId))
    } finally {
      await lease?.release?.()
    }
    try {
      await readConversationEvents(ctx, sessionId)
    } catch {
      return {
        sessionId, repairable: false, repaired: false, token: '', count: plan.count,
        code: 'published-unreadable',
        reason: '新版日志已生成，但宿主复读未通过',
        advice: '旧日志仍保留，请重启 DSH 后重新诊断；不要反复修复或删除日志。',
      }
    }
    return {
      sessionId, repairable: false, repaired: true, token: '', count: plan.count,
      code: 'repaired',
      reason: '修复完成，宿主已能正常读取',
      advice: '旧日志保留，归档状态不变；可以重新预览或打开会话。',
    }
  })
}

/**
 * Return read-only details (turn count, createdAt, artifact basename — never a
 * full host filesystem path) for 1..20 session IDs.
 */
export async function sessionDetails(ctx, input) {
  const rawList = Array.isArray(input?.sessionIds)
    ? input.sessionIds
    : (typeof input?.sessionId === 'string' && input.sessionId.trim() ? [input.sessionId] : [])
  const sessionIds = [...new Set(rawList.map(normalizeSessionId))].slice(0, 20)
  if (sessionIds.length === 0) throw new TypeError('请至少提供一个会话 ID')

  const registry = service(ctx, 'workspaceRegistry')
  if (registry && typeof registry.sessionDetails === 'function') {
    return unwrapResponse(await registry.sessionDetails({ sessionIds }), 'sessionDetails')
  }

  const persistence = service(ctx, 'sessionPersistence')
  const items = []
  for (const sessionId of sessionIds) {
    const item = { sessionId, turnCount: null, path: null, error: '' }
    try {
      const header = await readSessionHeader(ctx, sessionId)
      if (Number.isSafeInteger(header.createdAt) && header.createdAt >= 0) item.createdAt = header.createdAt
      try {
        const location = typeof persistence?.locate === 'function' ? await persistence.locate(header) : undefined
        if (typeof location?.path === 'string') {
          const locatedPath = jsonlSessionDirectory(persistence, header, location) ?? location.path
          await lstat(locatedPath)
          // Expose only the artifact basename to the browser, never a host path.
          item.path = basename(locatedPath)
        }
      } catch {
        item.error = '路径不可用：无法读取会话日志所在位置'
      }
      item.turnCount = countConversationTurns(await readConversationEvents(ctx, sessionId))
    } catch (error) {
      item.error = messageOf(error).slice(0, 500)
    }
    items.push(item)
  }
  return { items }
}
