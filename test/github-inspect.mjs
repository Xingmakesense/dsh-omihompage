/**
 * github-inspect: the dependency-free ZIP reader and the source evidence it
 * gathers. The archive is written here, in memory, with the format's own
 * records, so the reader is proved against real bytes (stored and deflated).
 *
 * Run: node test/github-inspect.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { crc32, decodeText, inspectProgram, zipTexts, readable, safeName } from '../lib/host/github/inspect.js'

let failures = 0
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name) } catch (error) { failures += 1; console.error('FAIL ' + name + ': ' + error.message) }
}

/** Write a minimal ZIP: entries are `{ name, data, deflate? }`. */
function writeZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const data = Buffer.from(entry.data, 'utf8')
    const deflate = entry.deflate !== false
    const packed = deflate ? deflateRawSync(data) : data
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, name, packed)
    central.push({ name, crc, packed: packed.length, size: data.length, offset, deflate })
    offset += local.length + name.length + packed.length
  }
  const centralStart = offset
  for (const c of central) {
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt16LE(0, 8)
    record.writeUInt16LE(c.deflate ? 8 : 0, 10)
    record.writeUInt32LE(c.crc, 16)
    record.writeUInt32LE(c.packed, 20)
    record.writeUInt32LE(c.size, 24)
    record.writeUInt16LE(c.name.length, 28)
    record.writeUInt32LE(c.offset, 42)
    chunks.push(record, c.name)
    offset += 46 + c.name.length
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(central.length, 10)
  eocd.writeUInt32LE(centralStart, 16)
  eocd.writeUInt16LE(22, 12)
  chunks.push(eocd)
  return Buffer.concat(chunks)
}

await check('crc32 matches the format\'s reference values', () => {
  assert.equal(crc32(Buffer.from('123456789', 'utf8')), 0xcbf43926)
})

await check('the reader inflates deflated and stored entries and skips binaries and lock files', () => {
  const zip = writeZip([
    { name: 'README.md', data: '# hello\n', deflate: false },
    { name: 'src/index.js', data: 'console.log(1)\n' },
    { name: 'package-lock.json', data: '{"lockfileVersion":3}' },
    { name: 'node_modules/x/index.js', data: 'nope' },
    { name: 'assets/logo.png', data: '\u0000\u0001binary' },
    { name: '.env', data: 'SECRET=1' },
    { name: 'src/token.txt', data: 'token ghp_' + 'A'.repeat(30) },
  ])
  const { files, names } = zipTexts(zip)
  assert.deepEqual(files.map((f) => f.path), ['README.md', 'src/index.js'])
  assert.ok(names.includes('assets/logo.png'))
  assert.equal(readable('src/a.ts'), true)
  assert.equal(readable('dist/a.js'), false)
  assert.equal(safeName('/a/../b\\c.js'), 'a/b/c.js')
  assert.equal(decodeText(Buffer.from([0, 1])), null)
})

await check('a damaged archive is refused rather than read half-way', () => {
  const zip = writeZip([{ name: 'a.md', data: 'x' }])
  assert.throws(() => zipTexts(zip.subarray(0, zip.length - 10)), /cannot be read or is damaged/)
})

await check('inspectProgram gathers text from files and archives, bounded', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-omihompage-inspect-'))
  const readme = join(dir, 'README.md')
  const source = join(dir, 'main.py')
  const zip = join(dir, 'src.zip')
  const bin = join(dir, 'app.exe')
  await writeFile(readme, '# plugin\n\nDoes things.')
  await writeFile(source, 'print("hi")\n')
  await writeFile(zip, writeZip([{ name: 'lib/a.js', data: 'export const a = 1' }, { name: 'lib/b.js', data: 'export const b = 2' }]))
  await writeFile(bin, 'MZ\u0000\u0000')
  const evidence = await inspectProgram([readme, source, zip, bin])
  assert.deepEqual(evidence.readFiles, ['README.md', 'main.py', 'src.zip/lib/a.js', 'src.zip/lib/b.js'])
  assert.equal(evidence.files[0].text, '# plugin\n\nDoes things.')
  await assert.rejects(inspectProgram([]), /1 to 10/)
  const only = await mkdtemp(join(tmpdir(), 'dsh-omihompage-inspect-bin-'))
  const exe = join(only, 'setup.exe')
  await writeFile(exe, 'MZ')
  await assert.rejects(inspectProgram([exe]), /No source or documentation was readable/)
})

if (failures > 0) { console.error('github-inspect: ' + failures + ' failure(s)'); process.exit(1) }
console.log('github-inspect: all assertions passed')
