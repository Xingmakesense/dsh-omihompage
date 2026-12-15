/**
 * Text the `homepage` tool returns to the model, in both languages, plus the
 * renderers that fold each wall document into a few compact lines.
 *
 * The Host has no locale service — the UI language is a browser preference — so
 * the language is a plugin option. `auto` follows the saved `locale` entry
 * preference and otherwise answers in English, which is what DSH's own tools
 * ship; `en` and `zh` pin it.
 *
 * ship; `en` and `zh` pin it.
 */
export const TOOL_DESCRIPTION =
  'Read the user\'s personal home page data: today\'s DeepSeek account spend and current balance, the ' +
  'per-day history the ledger recorded, the proxy settings in this process environment, the local ' +
  'agent Skills installed on this machine, the project wall (workspace registry plus each repository\'s ' +
  'git state), the DSH home storage inventory, the live runtime summary, and the GitHub connection ' +
  '(signed-in account and the first page of its repositories). Use it when the user asks about spend, ' +
  'balance, remaining credit, which proxy the harness is using, which projects are dirty, how much disk ' +
  'the DSH home uses, what is running, or which GitHub account and repositories are connected. ' +
  'GitHub writes (creating repositories, committing files, publishing releases) are done in the home ' +
  'page cards, never through this tool.'

export const TOOL_COPY = {
  en: {
    balance: 'Balance',
    bonus: 'Bonus balance',
    balanceUnavailable: 'Balance: unavailable ({reason})',
    today: 'Today: {spend} {currency} ({open} → {last}, {samples} samples{partial})',
    partial: ', partial window',
    history: 'Last {n} days: {series}',
    platform: 'Platform: {platform} {arch}, Node {node}',
    cwd: 'Working directory: {cwd}',
    noProxy: 'Proxy: not set (direct)',
    proxyHeader: 'Proxy:',
    credentials: '    (contains credentials, shown on demand in the UI)',
    bypass: 'Bypass {name} = {value}',
    cpu: 'CPU: {usage} ({count} cores, {model})',
    unknownModel: 'unknown model',
    memory: 'Memory: {used} / {total} ({usage})',
    gpu: 'GPU: {name}{usage}{vram}',
    gpuUsage: ' (usage {pct}{engine})',
    gpuEngine: ' · {engine}',
    notDetected: 'not detected',
    vram: ', VRAM {pair}',
    capacityUnknown: 'capacity unknown',
    temperature: 'Temperature: {value}',
    temperatureUnavailable: 'unavailable ({reason})',
    storage: 'Storage: {path}, {usage} used',
    sampled: 'Sampled: {when}',
    skills: 'Skills: {total} total (model-invocable {enabled}, manual only {userOnly}, off {disabled}{invalid})',
    invalidPart: ', {n} unparseable',
    scanned: 'Scanned: {list}',
    root: '{path} ({source}, {count})',
    noSkills: 'No Skills are installed yet.',
    skillEnabled: 'enabled',
    skillManual: 'manual only (/name)',
    skillOff: 'off',
    unparseable: 'unparseable: {note}',
    readOnly: 'read-only',
    readFailed: 'Read failed: {list}',
    dshCore: 'DSH core: {repo} (branch {branch})',
    latestCommit: 'Latest commit: {sha}  {message} ({author}, {date})',
    latestCommitUnreadable: 'Latest commit: unreadable',
    latestRelease: 'Latest release: {name} (tag {tag}, {publishedAt})',
    latestReleaseUnreadable: 'Latest release: unreadable',
    routes: 'Routes: commits {commits}, releases {releases}, HEAD {head}',
    cached: 'Cached: reused the previous result',
    status: 'Status: {reason}{error}',
    runtime: 'Runtime: {agents} agents (running {running}, idle {idle}, roots {roots}), {sessions} sessions',
    runtimeUnavailable: 'Runtime: unavailable ({reason})',
    projects: 'Projects: {total} (dirty {dirty}, live {live}, extra worktrees {worktrees})',
    projectsUnavailable: 'Projects: unavailable ({reason})',
    notGit: 'not a git repository',
    gitFailed: 'git read failed',
    projectRow: '- {title}: {state}',
    projectState: '{branch}, {dirty} changes{ahead}{behind}',
    ahead: ', ahead {n}',
    behind: ', behind {n}',
    moreProjects: '…{n} more projects',
    hygiene: 'Storage: {total}, {files} files, {reclaimable} reclaimable',
    hygieneUnavailable: 'Storage: unavailable ({reason})',
    hygieneRow: '- {id}: {bytes} ({files} files)',
  },
  zh: {
    balance: '余额',
    bonus: '赠送余额',
    balanceUnavailable: '余额：不可用（{reason}）',
    today: '今日消费：{spend} {currency}（{open} → {last}，{samples} 次采样{partial}）',
    partial: '，区间可能不完整',
    history: '近 {n} 天：{series}',
    platform: '平台：{platform} {arch}，Node {node}',
    cwd: '工作目录：{cwd}',
    noProxy: '代理：未设置（直连）',
    proxyHeader: '代理：',
    credentials: '    （含凭据，已在界面上按需显示）',
    bypass: '代理绕行 {name} = {value}',
    cpu: '处理器：{usage}（{count} 核，{model}）',
    unknownModel: '未知型号',
    memory: '内存：{used} / {total}（{usage}）',
    gpu: 'GPU：{name}{usage}{vram}',
    gpuUsage: '（占用 {pct}{engine}）',
    gpuEngine: ' · {engine}',
    notDetected: '未识别',
    vram: '，显存 {pair}',
    capacityUnknown: '容量未知',
    temperature: '温度：{value}',
    temperatureUnavailable: '不可用（{reason}）',
    storage: '存储：{path} 已用 {usage}',
    sampled: '采样：{when}',
    skills: '技能库：共 {total} 个（模型可调用 {enabled}，仅手动 {userOnly}，已停用 {disabled}{invalid}）',
    invalidPart: '，其中 {n} 个无法解析',
    scanned: '扫描目录：{list}',
    root: '{path}（{source}，{count} 个）',
    noSkills: '本地还没有技能。',
    skillEnabled: '启用',
    skillManual: '仅手动（/名字 可调用）',
    skillOff: '停用',
    unparseable: '无法解析：{note}',
    readOnly: '只读',
    readFailed: '读取失败：{list}',
    dshCore: 'DSH 核心：{repo}（分支 {branch}）',
    latestCommit: '最新提交：{sha}  {message}（{author}，{date}）',
    latestCommitUnreadable: '最新提交：读不到',
    latestRelease: '最新发布：{name}（标签 {tag}，{publishedAt}）',
    latestReleaseUnreadable: '最新发布：读不到',
    routes: '取数路由：提交 {commits}，发布 {releases}，HEAD {head}',
    cached: '缓存：本次复用上一次的结果',
    status: '状态：{reason}{error}',
    runtime: '运行时：{agents} 个 agent（运行中 {running}，空闲 {idle}，顶层 {roots}），{sessions} 个会话',
    runtimeUnavailable: '运行时：不可用（{reason}）',
    projects: '项目：{total} 个（有改动 {dirty}，活跃 {live}，额外工作树 {worktrees}）',
    projectsUnavailable: '项目：不可用（{reason}）',
    notGit: '不是 git 仓库',
    gitFailed: 'git 读取失败',
    projectRow: '- {title}：{state}',
    projectState: '{branch}，{dirty} 处改动{ahead}{behind}',
    ahead: '，领先 {n}',
    behind: '，落后 {n}',
    moreProjects: '…还有 {n} 个项目',
    hygiene: '存储：{total}，{files} 个文件，可清理 {reclaimable}',
    hygieneUnavailable: '存储：不可用（{reason}）',
    hygieneRow: '- {id}：{bytes}（{files} 个文件）',
  },
}

/** @returns the copy table for a language, falling back to English. */
export function copyFor(language) {
  return TOOL_COPY[language] || TOOL_COPY.en
}

/** Fill `{name}` placeholders; an unknown key keeps its braces visible. */
export function fill(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (match, key) => (
    values !== undefined && values[key] !== undefined ? String(values[key]) : match
  ))
}

/** @returns a compact text rendering of an overview document. */
export function renderOverview(value, c) {
  const lines = []
  const wallet = value.wallets && value.wallets.length > 0 ? value.wallets : []
  if (wallet.length > 0) {
    lines.push(c.balance + ': ' + wallet.map((entry) => entry.currency + ' ' + entry.balance).join(' / '))
    if (value.bonusWallets && value.bonusWallets.length > 0) {
      lines.push(c.bonus + ': ' + value.bonusWallets.map((entry) => entry.currency + ' ' + entry.balance).join(' / '))
    }
  } else {
    lines.push(fill(c.balanceUnavailable, {
      reason: value.error ? value.error.message : 'account grant missing',
    }))
  }
  const today = value.today || {}
  lines.push(fill(c.today, {
    spend: today.spend || '0.00',
    currency: today.currency || '',
    open: today.open || '-',
    last: today.last || '-',
    samples: today.samples || 0,
    partial: today.partial ? c.partial : '',
  }))
  if (Array.isArray(value.history) && value.history.length > 1) {
    lines.push(fill(c.history, {
      n: value.history.length,
      series: value.history.slice(0, 7).map((day) => day.day.slice(5) + '=' + day.spend).join('  '),
    }))
  }
  return lines.join('\n')
}

/** @returns a compact text rendering of an environment document. */
export function renderEnvironment(value, c) {
  const lines = [
    fill(c.platform, { platform: value.platform, arch: value.arch, node: value.node }),
    fill(c.cwd, { cwd: value.cwd }),
  ]
  const proxies = (value.proxies || []).filter((entry) => entry.kind === 'proxy')
  if (proxies.length === 0) {
    lines.push(c.noProxy)
  } else {
    lines.push(c.proxyHeader)
    for (const entry of proxies) {
      lines.push('  ' + entry.name + ' = ' + entry.masked)
      if (entry.raw !== entry.masked) lines.push(c.credentials)
    }
  }
  for (const entry of (value.proxies || []).filter((item) => item.kind === 'bypass')) {
    lines.push(fill(c.bypass, { name: entry.name, value: entry.raw }))
  }
  for (const entry of value.tls || []) lines.push(entry.name + ' = ' + entry.value)
  return lines.join('\n')
}

/** @returns a byte count as a short human string, base 1024. */
export function humanBytes(value) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let count = Number(value) || 0
  let index = 0
  while (count >= 1024 && index < units.length - 1) {
    count = count / 1024
    index += 1
  }
  return count.toFixed(index === 0 || count >= 100 ? 0 : 1) + ' ' + units[index]
}

/** @returns a compact text rendering of a device document. */
export function renderDevice(value, c) {
  const cpu = value.cpu || {}
  const memory = value.memory || {}
  const temperature = value.temperature || {}
  const gpu = value.gpu || {}
  const video = gpu.memory || {}
  const usage = (ratio) => Math.round((Number(ratio) || 0) * 100) + '%'
  const pair = (used, total) => Number(total) > 0
    ? humanBytes(used) + ' / ' + humanBytes(total)
    : c.capacityUnknown
  const lines = [
    fill(c.cpu, {
      usage: usage(cpu.usage),
      count: cpu.count || 0,
      model: cpu.model || c.unknownModel,
    }),
    fill(c.memory, {
      used: humanBytes(memory.used),
      total: humanBytes(memory.total),
      usage: usage(memory.usage),
    }),
  ]
  if (gpu.name || gpu.reason) {
    lines.push(fill(c.gpu, {
      name: gpu.name || c.notDetected,
      usage: gpu.usage === null || gpu.usage === undefined
        ? ''
        : fill(c.gpuUsage, {
          pct: usage(gpu.usage),
          engine: gpu.engine ? fill(c.gpuEngine, { engine: gpu.engine }) : '',
        }),
      vram: Number(video.total) > 0 ? fill(c.vram, { pair: pair(video.used, video.total) }) : '',
    }))
  }
  lines.push(fill(c.temperature, {
    value: typeof temperature.celsius === 'number'
      ? temperature.celsius.toFixed(1) + ' °C'
      : fill(c.temperatureUnavailable, { reason: temperature.reason || 'unknown' }),
  }))
  if (value.disk) lines.push(fill(c.storage, { path: value.disk.path, usage: usage(value.disk.usage) }))
  lines.push(fill(c.sampled, { when: new Date(value.at).toLocaleString() }))
  return lines.join('\n')
}

/**
 * Render the local Skill catalog for the model: how the library divides, then
 * one line per skill with the state it is in and where it came from. The state
 * is the part that matters to a caller — a skill the model cannot invoke is
 * still worth knowing about, and saying so is cheaper than a failed load.
 * @param value - the `skillList` document.
 * @param c - the copy table.
 * @returns a compact text rendering.
 */
export function renderSkills(value, c) {
  const counts = value.counts || {}
  const roots = Array.isArray(value.roots) ? value.roots : []
  const lines = [
    fill(c.skills, {
      total: counts.total || 0,
      enabled: counts.enabled || 0,
      userOnly: counts.userOnly || 0,
      disabled: counts.disabled || 0,
      invalid: counts.invalid ? fill(c.invalidPart, { n: counts.invalid }) : '',
    }),
  ]
  const scanned = roots.filter((root) => root.exists !== false)
  if (scanned.length > 0) {
    lines.push(fill(c.scanned, {
      list: scanned
        .map((root) => fill(c.root, { path: root.path, source: root.source, count: root.count }))
        .join('; '),
    }))
  }
  const skills = Array.isArray(value.skills) ? value.skills : []
  if (skills.length === 0) {
    lines.push(c.noSkills)
    return lines.join('\n')
  }
  for (const skill of skills) {
    const state = skill.modelInvocable
      ? c.skillEnabled
      : skill.userInvocable ? c.skillManual : c.skillOff
    const extra = []
    if (skill.source) extra.push(String(skill.source))
    if (skill.note) extra.push(fill(c.unparseable, { note: String(skill.note) }))
    if (skill.writable === false) extra.push(c.readOnly)
    lines.push('  ' + skill.name + ': ' + state + (extra.length > 0 ? ' (' + extra.join(', ') + ')' : '')
      + (skill.description ? ' — ' + String(skill.description).slice(0, 120) : ''))
  }
  const warnings = Array.isArray(value.warnings) ? value.warnings : []
  if (warnings.length > 0) lines.push(fill(c.readFailed, { list: warnings.join('; ') }))
  return lines.join('\n')
}

/** @returns a compact text rendering of a DSH release document. */
export function renderDsh(value, c) {
  const head = value.head
  const release = value.release
  const routes = value.routes || {}
  const lines = [fill(c.dshCore, { repo: value.repo || '', branch: value.branch || 'master' })]
  lines.push(head
    ? fill(c.latestCommit, {
      sha: head.short, message: head.message, author: head.author, date: head.date,
    })
    : c.latestCommitUnreadable)
  lines.push(release
    ? fill(c.latestRelease, { name: release.name, tag: release.tag, publishedAt: release.publishedAt })
    : c.latestReleaseUnreadable)
  lines.push(fill(c.routes, {
    commits: routes.commits || '—',
    releases: routes.releases || '—',
    head: routes.head || '—',
  }))
  if (value.cached) lines.push(c.cached)
  if (value.reason) {
    lines.push(fill(c.status, {
      reason: value.reason,
      error: value.error ? ' (' + value.error + ')' : '',
    }))
  }
  return lines.join('\n')
}

/**
 * Render the live runtime summary for the model.
 * @param value - the collector's `runtime` document.
 * @param c - the copy table.
 * @returns a compact text rendering.
 */
export function renderRuntime(value, c) {
  if (!value || value.available === false) {
    return fill(c.runtimeUnavailable, {
      reason: value && value.reason ? value.reason : 'unknown',
    })
  }
  const agents = value.agents || {}
  const sessions = value.sessions || {}
  return fill(c.runtime, {
    agents: agents.total || 0,
    running: agents.running || 0,
    idle: agents.idle || 0,
    roots: agents.roots || 0,
    sessions: sessions.total || 0,
  })
}

/**
 * Render the project wall for the model.
 * @param value - the collector's `projects` document.
 * @param c - the copy table.
 * @returns a compact text rendering.
 */
export function renderProjects(value, c) {
  if (!value || value.available === false) {
    return fill(c.projectsUnavailable, {
      reason: value && value.reason ? value.reason : 'unknown',
    })
  }
  const summary = value.summary || {}
  const lines = [fill(c.projects, {
    total: summary.total || 0,
    dirty: summary.dirty || 0,
    live: summary.live || 0,
    worktrees: summary.worktrees || 0,
  })]
  for (const project of (value.projects || []).slice(0, 8)) {
    const git = project.git
    let state = c.notGit
    if (git && git.repo === false) state = c.gitFailed
    else if (git) {
      state = fill(c.projectState, {
        branch: git.branch,
        dirty: git.dirty || 0,
        ahead: git.ahead ? fill(c.ahead, { n: git.ahead }) : '',
        behind: git.behind ? fill(c.behind, { n: git.behind }) : '',
      })
    }
    lines.push(fill(c.projectRow, { title: project.title || project.id || project.path, state }))
  }
  if ((value.projects || []).length > 8) {
    lines.push(fill(c.moreProjects, { n: (value.projects || []).length - 8 }))
  }
  return lines.join('\n')
}

/**
 * Render the storage inventory for the model.
 * @param value - the collector's `hygiene` document.
 * @param c - the copy table.
 * @returns a compact text rendering.
 */
export function renderHygiene(value, c) {
  if (!value || value.available === false) {
    return fill(c.hygieneUnavailable, {
      reason: value && value.reason ? value.reason : 'unknown',
    })
  }
  const lines = [fill(c.hygiene, {
    total: humanBytes(value.totalBytes || 0),
    files: value.totalFiles || 0,
    reclaimable: humanBytes(value.reclaimableBytes || 0),
  })]
  for (const row of (value.categories || []).slice(0, 6)) {
    lines.push(fill(c.hygieneRow, {
      id: row.id,
      bytes: humanBytes(row.bytes || 0),
      files: row.files || 0,
    }))
  }
  return lines.join('\n')
}

/**
 * Read the project wall from the services the host actually has.
 * @param ctx - plugin context.
 * @returns {Promise<object>} the projects document; never rejects.
 */
