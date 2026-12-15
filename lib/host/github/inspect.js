/**
 * Read the text evidence of a program — source files, README, or a source ZIP
 * — so the model can describe what the code does. Installers are never read
 * or run; only files with readable text are handed over, bounded in count and
 * size, with obvious secrets and lock files dropped.
 *
 * The ZIP reader is the format's own central directory plus Node's zlib: no
 * dependency, and only the entries worth reading are ever inflated.
 *
 * @module dsh-omihompage/host/github/inspect
 */
import { inflateRawSync } from 'node:zlib'
import { readFile, stat } from 'node:fs/promises'

const MAX_SOURCES = 24
const MAX_TOTAL = 512 * 1024
const MAX_ENTRY = 200 * 1024
const MAX_ZIP = 32 * 1024 * 1024
const MAX_ENTRIES = 2000
const TEXT_TYPES = /\.(md|markdown|txt|py|js|mjs|cjs|ts|tsx|jsx|java|kt|kts|go|rs|c|h|cpp|hpp|cs|swift|rb|php|sh|bash|bat|cmd|ps1|html|htm|css|scss|json|ya?ml|toml|xml|gradle|properties|ini|cfg|conf|vue|svelte|sql|lua|dart|r|pl)$/i
const BLOCKED_DIR = /(^|\/)(node_modules|\.git|\.svn|vendor|build|dist|out|target|\.venv|venv|__pycache__|\.next|coverage)\//i
const BLOCKED_FILE = /(^|\/)(\.env[^/]*|id_rsa|id_ed25519|credentials[^/]*|\.npmrc|\.netrc|package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i
const SECRET = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16})/

/** @returns a normalized, traversal-free archive path. */
export function safeName(name) {
  return String(name ?? '').replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter((p) => p && p !== '.' && p !== '..').join('/').slice(0, 300)
}

/** @returns whether an archive entry is worth reading as text. */
export function readable(name) {
  const p = safeName(name)
  return !!p && TEXT_TYPES.test(p) && !BLOCKED_DIR.test(p.toLowerCase()) && !BLOCKED_FILE.test(p.toLowerCase())
}

/**
 * Decode bytes as UTF-8, then GBK, strictly; a file with a NUL or a secret is skipped.
 * @returns the text, or null.
 */
export function decodeText(buffer) {
  if (buffer.includes(0)) return null
  for (const encoding of ['utf-8', 'gbk']) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(buffer)
      return SECRET.test(text) ? null : text
    } catch { /* try the next encoding */ }
  }
  return null
}

/**
 * Read the text entries of a ZIP buffer.
 * @param buffer - the whole archive (at most MAX_ZIP bytes).
 * @returns `{ files: [{ path, text }], names }`.
 */
export function zipTexts(buffer) {
  // Locate the End Of Central Directory record: it sits at the end, preceded
  // by an optional comment of at most 65535 bytes.
  const EOCD = 0x06054b50
  const CEN = 0x02014b50
  const LOC = 0x04034b50
  let eocd = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535) && i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('The ZIP cannot be read or is damaged. Pack the source again.')
  const count = buffer.readUInt16LE(eocd + 10)
  let offset = buffer.readUInt32LE(eocd + 16)
  const files = []
  const names = []
  let total = 0
  for (let index = 0; index < count && index < MAX_ENTRIES; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CEN) throw new Error('The ZIP central directory is damaged.')
    const method = buffer.readUInt16LE(offset + 10)
    const crc = buffer.readUInt32LE(offset + 16)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const size = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const flags = buffer.readUInt16LE(offset + 8)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const name = safeName(buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8'))
    offset += 46 + nameLength + extraLength + commentLength
    if (name && names.length < 120) names.push(name)
    if (files.length >= MAX_SOURCES || total >= MAX_TOTAL) break
    if (!readable(name) || size > MAX_ENTRY || size + total > MAX_TOTAL || (flags & 0x1)) continue
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOC) throw new Error('The ZIP local header is damaged.')
    const dataOffset = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
    const data = buffer.subarray(dataOffset, dataOffset + compressedSize)
    let plain
    try {
      plain = method === 0 ? data : method === 8 ? inflateRawSync(data) : null
    } catch { plain = null }
    if (!plain || plain.length !== size) continue
    // The CRC is the format's own integrity check; a mismatch means the entry is not what it claims.
    if (crc !== crc32(plain)) continue
    total += size
    const text = decodeText(plain)
    if (text && text.trim()) files.push({ path: name, text })
  }
  return { files, names }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** @returns the standard ZIP CRC-32 of a buffer. */
export function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Gather the text evidence of one to ten local files.
 * @param paths - absolute paths of source files, README files or source ZIPs.
 * @returns `{ files: [{ path, text }], readFiles, uploadedFiles }`.
 */
export async function inspectProgram(paths) {
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > 10 || paths.some((p) => typeof p !== 'string')) {
    throw new Error('Pass 1 to 10 program or source files.')
  }
  const uploadedFiles = []
  const sources = []
  let bytes = 0
  for (const given of new Set(paths)) {
    const path = given.trim()
    const info = await stat(path).catch(() => null)
    if (!info || !info.isFile()) throw new Error('No file exists at: ' + path)
    const name = path.split(/[\\/]/).pop()
    uploadedFiles.push({ name, size: info.size })
    if (/\.zip$/i.test(name)) {
      if (info.size > MAX_ZIP) throw new Error('A ZIP read for the AI must not exceed 32 MiB. Provide a lean source archive or the README.')
      const { files } = zipTexts(await readFile(path))
      for (const file of files) {
        const size = Buffer.byteLength(file.text)
        if (sources.length >= MAX_SOURCES || bytes + size > MAX_TOTAL) break
        sources.push({ path: name + '/' + file.path, text: file.text })
        bytes += size
      }
    } else if (readable(name) && info.size <= MAX_ENTRY) {
      const text = decodeText(await readFile(path))
      if (text && text.trim() && sources.length < MAX_SOURCES && bytes + Buffer.byteLength(text) <= MAX_TOTAL) {
        sources.push({ path: safeName(name), text })
        bytes += Buffer.byteLength(text)
      }
    }
  }
  if (!sources.length) {
    throw new Error('No source or documentation was readable. An installer alone (exe, msi, apk) cannot show what a program does: add a source ZIP, code files or the README.')
  }
  // Explicitly bounded model context; archive names and binaries are not evidence.
  let remaining = 28000
  const files = sources.map((f) => { const text = f.text.slice(0, Math.min(6000, remaining)); remaining -= text.length; return { path: f.path, text } }).filter((f) => f.text)
  return { uploadedFiles, files, readFiles: files.map((f) => f.path), notice: 'Only the listed text was read; nothing was run. Do not infer unverified behaviour from file names.' }
}
