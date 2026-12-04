/**
 * Zotero 10+ 本地写入 API 客户端（Node 侧，桌面主进程与本机网页服务共用）。
 *
 * - status：`GET /api/` 探测 Zotero 是否在运行、拿 `Zotero-Server-ID`（写请求必须带）；
 * - authorize：`POST /api/local/authorize`，由 Zotero 弹窗让用户授权，密钥只留在本进程内存里；
 * - write：`POST /api/users/0/items` 批量创建 annotation 条目；
 * - read-notes / write-note：读取条目子笔记，并创建或用对象版本更新笔记。
 * - readJson / readAll：宿主内部只读查询，供 SQLite 锁库时同步全库与单篇标注。
 *
 * 密钥是单次或长期（用户选「Always Allow」）两种；单次密钥在成功写入后即失效，
 * 所以调用方收到 `unauthorized` 时重新 authorize 再试一次即可。
 * 只读查询不发写请求，也不需要写入授权；Zotero 数据库文件始终不由本模块修改。
 */
'use strict'

const DEFAULT_BASE_URL = 'http://127.0.0.1:23119/api/'
const DEFAULT_TIMEOUT_MS = 8000
const MAX_BATCH = 50
const APP_NAME = '知识图谱'
const KEY_RE = /^[A-Za-z0-9]{8}$/

/** 把底层 fetch 错误翻成人能看懂的提示（Node 的 cause 里才有 ECONNREFUSED） */
function describeNetworkError(error) {
  if (error && error.name === 'AbortError') return '连接 Zotero 超时，请确认 Zotero 正在运行'
  const code = error && error.cause && error.cause.code
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET') {
    return 'Zotero 没有在运行（或本地 API 没有打开：设置 → 高级 → 允许本机其它应用与 Zotero 通信）'
  }
  const message = error instanceof Error ? error.message : String(error)
  return message || '无法连接 Zotero 本地 API'
}

function baseOf(baseUrl) {
  return String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '') + '/'
}

function failedAction(action, code, error) {
  if (action === 'authorize') return { action, ok: false, remember: false, code, error }
  if (action === 'read-notes') return { action, ok: false, parentKey: '', notes: [], code, error }
  return { action, ok: false, saved: [], failed: [], code, error }
}

/**
 * @param {{ baseUrl?: string, timeoutMs?: number, fetch?: typeof fetch, appName?: string }} [options]
 */
function createZoteroLocalApi(options = {}) {
  const baseUrl = baseOf(options.baseUrl)
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS
  const appName = options.appName || APP_NAME
  const fetchImpl = options.fetch || ((url, init) => globalThis.fetch(url, init))
  const state = { serverId: '', key: '', remember: false, version: '' }

  async function request(pathname, init = {}) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetchImpl(baseUrl + pathname, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  function headers(extra) {
    return { 'Zotero-API-Version': '3', ...extra }
  }

  function clearKey() {
    state.key = ''
    state.remember = false
  }

  async function status() {
    let response
    try {
      response = await request('', { method: 'GET', headers: headers() })
    } catch (error) {
      return {
        action: 'status',
        available: false,
        serverId: '',
        version: '',
        writeSupported: false,
        error: describeNetworkError(error),
      }
    }
    const serverId = response.headers.get('zotero-server-id') || ''
    const version = response.headers.get('zotero-api-version') || ''
    if (!response.ok) {
      if (response.status === 403) {
        return {
          action: 'status',
          available: false,
          serverId,
          version,
          writeSupported: false,
          error: 'Zotero 本地 API 没有打开：设置 → 高级 → 勾选「允许本机其它应用与 Zotero 通信」',
        }
      }
      return {
        action: 'status',
        available: false,
        serverId,
        version,
        writeSupported: false,
        error: `Zotero 本地 API 返回 HTTP ${response.status}`,
      }
    }
    // 换了数据库（Server ID 变了）就不再复用旧密钥
    if (state.serverId && serverId !== state.serverId) clearKey()
    if (serverId) state.serverId = serverId
    state.version = version
    return {
      action: 'status',
      available: true,
      serverId,
      version,
      writeSupported: Boolean(serverId),
      error: serverId ? '' : 'Zotero 版本过低：回写需要 Zotero 10+（带本地写入接口）',
    }
  }

  async function authorize() {
    if (!state.serverId) {
      const probe = await status()
      if (!probe.available) return failedAction('authorize', 'unavailable', probe.error)
      if (!probe.writeSupported) return failedAction('authorize', 'unsupported', probe.error)
    }
    let response
    try {
      response = await request('local/authorize', {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json', 'Zotero-Server-ID': state.serverId }),
        body: JSON.stringify({ appName }),
      })
    } catch (error) {
      return failedAction('authorize', 'unavailable', describeNetworkError(error))
    }
    if (response.status === 403) {
      const body = await response.json().catch(() => null)
      const denied = Boolean(body && body.denied)
      return failedAction('authorize', 'denied', denied ? '你在 Zotero 里拒绝了这次写入' : 'Zotero 拒绝了写入授权（HTTP 403）')
    }
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after') || ''
      return failedAction(
        'authorize',
        'rate-limited',
        retryAfter ? `授权请求太频繁，请 ${retryAfter} 秒后再试` : '授权请求太频繁，请稍后再试',
      )
    }
    if (!response.ok) {
      return failedAction('authorize', 'failed', `授权失败（HTTP ${response.status}）`)
    }
    const body = await response.json().catch(() => null)
    if (!body || typeof body.key !== 'string' || !body.key) {
      return failedAction('authorize', 'failed', 'Zotero 没有返回写入密钥')
    }
    state.key = body.key
    state.remember = Boolean(body.remember)
    return { action: 'authorize', ok: true, remember: state.remember, code: '', error: '' }
  }

  /** 单条annotation：itemType → parentItem → annotationType 的顺序不能动（Zotero 要求先定类型） */
  function annotationItem(attachmentKey, annotation) {
    const color = typeof annotation.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(annotation.color)
      ? annotation.color.toLowerCase()
      : '#ffd400'
    return {
      itemType: 'annotation',
      parentItem: attachmentKey,
      annotationType: 'highlight',
      annotationText: String(annotation.text || ''),
      annotationComment: String(annotation.comment || ''),
      annotationColor: color,
      annotationPageLabel: String(annotation.pageLabel || ''),
      annotationSortIndex: String(annotation.sortIndex || ''),
      annotationPosition: String(annotation.position || ''),
    }
  }

  function mapSaved(annotations, body) {
    const successful = (body && (body.successful || body.success)) || {}
    const saved = []
    const seen = new Set()
    for (const [index, value] of Object.entries(successful)) {
      const item = annotations[Number(index)]
      const key = typeof value === 'string' ? value : (value && (value.key || (value.data && value.data.key))) || ''
      const version = typeof value === 'object' && value ? Number(value.version || (value.data && value.data.version)) : 0
      if (!item || !key) continue
      saved.push({ index: Number(index), id: String(item.id || ''), key, version: Number.isFinite(version) ? version : 0 })
      seen.add(Number(index))
    }
    const failed = []
    const failures = (body && body.failed) || {}
    for (const [index, value] of Object.entries(failures)) {
      const item = annotations[Number(index)]
      if (!item) continue
      failed.push({
        index: Number(index),
        id: String(item.id || ''),
        message: (value && (value.message || `HTTP ${value.code}`)) || 'Zotero 拒绝了这条高亮',
      })
      seen.add(Number(index))
    }
    for (let index = 0; index < annotations.length; index++) {
      if (seen.has(index)) continue
      failed.push({ index, id: String(annotations[index].id || ''), message: 'Zotero 没有返回这条高亮的结果' })
    }
    return { saved, failed }
  }

  async function write(payload) {
    const attachmentKey = payload && typeof payload.attachmentKey === 'string' ? payload.attachmentKey : ''
    const annotations = payload && Array.isArray(payload.annotations) ? payload.annotations : []
    if (!KEY_RE.test(attachmentKey)) return failedAction('write', 'bad-request', '回写目标不是有效的 Zotero 附件 key')
    if (!annotations.length) return { action: 'write', ok: true, saved: [], failed: [], code: '', error: '' }
    if (annotations.length > MAX_BATCH) {
      return failedAction('write', 'bad-request', `一次最多回写 ${MAX_BATCH} 条高亮`)
    }
    for (const annotation of annotations) {
      if (!annotation || typeof annotation.position !== 'string' || !annotation.position) {
        return failedAction('write', 'bad-request', '高亮缺少 PDF 坐标，无法回写')
      }
    }
    if (!state.serverId) {
      const probe = await status()
      if (!probe.available) return failedAction('write', 'unavailable', probe.error)
      if (!probe.writeSupported) return failedAction('write', 'unsupported', probe.error)
    }
    if (!state.key) return failedAction('write', 'unauthorized', '需要先在 Zotero 里允许写入')

    const items = annotations.map((annotation) => annotationItem(attachmentKey, annotation))
    let response
    try {
      response = await request('users/0/items', {
        method: 'POST',
        headers: headers({
          'Content-Type': 'application/json',
          'Zotero-Server-ID': state.serverId,
          'Zotero-API-Key': state.key,
        }),
        body: JSON.stringify(items),
      })
    } catch (error) {
      return failedAction('write', 'unavailable', describeNetworkError(error))
    }

    if (response.status === 401) {
      clearKey()
      return failedAction('write', 'unauthorized', 'Zotero 写入授权已失效，需要重新授权')
    }
    if (response.status === 409) {
      return failedAction('write', 'locked', 'Zotero 数据库被锁定（正在同步或维护），请稍后再试')
    }
    if (response.status === 412) {
      clearKey()
      state.serverId = ''
      return failedAction('write', 'server-changed', 'Zotero 数据库已经换了（Server ID 不一致），请重新回写')
    }
    if (response.status === 428) {
      state.serverId = ''
      clearKey()
      return failedAction('write', 'unsupported', 'Zotero 版本过低：回写需要 Zotero 10+')
    }
    if (!response.ok) {
      if (response.status === 400) return failedAction('write', 'bad-request', 'Zotero 认为高亮数据不合法（HTTP 400）')
      return failedAction('write', 'failed', `Zotero 返回 HTTP ${response.status}`)
    }

    const body = await response.json().catch(() => null)
    const { saved, failed } = mapSaved(annotations, body)
    // 单次密钥在这次写入后就被消费掉了；长期密钥（remember）继续用
    if (!state.remember) clearKey()
    return { action: 'write', ok: failed.length === 0, saved, failed, code: '', error: '' }
  }

  async function readJson(pathname) {
    let response
    try {
      response = await request(pathname, { method: 'GET', headers: headers() })
    } catch (error) {
      return { ok: false, code: 'unavailable', error: describeNetworkError(error) }
    }
    if (response.status === 404) return { ok: false, code: 'not-found', error: 'Zotero 里找不到这个条目' }
    if (response.status === 403) {
      return { ok: false, code: 'failed', error: 'Zotero 本地 API 没有打开：设置 → 高级 → 勾选「允许本机其它应用与 Zotero 通信」' }
    }
    if (!response.ok) return { ok: false, code: 'failed', error: `读取 Zotero 数据失败（HTTP ${response.status}）` }
    const body = await response.json().catch(() => null)
    if (body === null) return { ok: false, code: 'failed', error: 'Zotero 返回的只读数据格式不正确' }
    return { ok: true, body, total: Number(response.headers.get('total-results')) }
  }

  async function readAll(pathname) {
    const items = []
    const seen = new Set()
    let total = null
    while (total === null || items.length < total) {
      const separator = pathname.includes('?') ? '&' : '?'
      const result = await readJson(`${pathname}${separator}limit=100&start=${items.length}`)
      if (!result.ok) return result
      if (!Array.isArray(result.body) || !Number.isInteger(result.total) || result.total < 0) {
        return { ok: false, code: 'failed', error: 'Zotero 没有返回完整的分页信息，已中止读取' }
      }
      if (total !== null && result.total !== total) {
        return { ok: false, code: 'failed', error: '读取期间 Zotero 条目数量发生变化，请重新同步' }
      }
      total = result.total
      if (!result.body.length && items.length < total) {
        return { ok: false, code: 'failed', error: 'Zotero 分页提前结束，已中止不完整的同步' }
      }
      for (const item of result.body) {
        const key = item && (item.key || (item.data && item.data.key))
        if (typeof key !== 'string' || seen.has(key)) {
          return { ok: false, code: 'failed', error: 'Zotero 分页出现重复或无效条目，请重新同步' }
        }
        seen.add(key)
        items.push(item)
      }
      if (items.length > total) return { ok: false, code: 'failed', error: 'Zotero 分页返回了过多条目，请重新同步' }
    }
    return { ok: true, items }
  }

  async function readNotes(payload) {
    const parentKey = payload && typeof payload.parentKey === 'string' ? payload.parentKey : ''
    if (!KEY_RE.test(parentKey)) return failedAction('read-notes', 'bad-request', '读取目标不是有效的 Zotero 条目 key')
    const result = await readAll(`users/0/items/${parentKey}/children`)
    if (!result.ok) return failedAction('read-notes', result.code, result.error)
    const notes = []
    for (const item of result.items) {
      const data = item && item.data
      if (!data || data.itemType !== 'note' || data.parentItem !== parentKey) continue
      const key = typeof data.key === 'string' ? data.key : item.key
      if (!KEY_RE.test(key)) continue
      notes.push({
        key,
        parentKey,
        html: typeof data.note === 'string' ? data.note : '',
        dateAdded: typeof data.dateAdded === 'string' ? data.dateAdded : '',
        dateModified: typeof data.dateModified === 'string' ? data.dateModified : '',
        version: Number(data.version || item.version) || 0,
      })
    }
    return { action: 'read-notes', ok: true, parentKey, notes, code: '', error: '' }
  }

  async function writeNote(payload) {
    const parentKey = payload && typeof payload.parentKey === 'string' ? payload.parentKey : ''
    const noteKey = payload && typeof payload.noteKey === 'string' ? payload.noteKey : ''
    const html = payload && typeof payload.html === 'string' ? payload.html : ''
    const version = Number(payload && payload.version) || 0
    if (!KEY_RE.test(parentKey)) return failedAction('write-note', 'bad-request', '笔记父级不是有效的 Zotero 条目 key')
    if (noteKey && !KEY_RE.test(noteKey)) return failedAction('write-note', 'bad-request', '无效的 Zotero 笔记 key')
    if (noteKey && (!Number.isInteger(version) || version < 1)) {
      return failedAction('write-note', 'bad-request', '更新 Zotero 笔记必须带有效的对象版本')
    }
    if (html.length > 5_000_000) return failedAction('write-note', 'bad-request', '笔记内容超过 5 MB，无法同步')
    if (!state.serverId) {
      const probe = await status()
      if (!probe.available) return failedAction('write-note', 'unavailable', probe.error)
      if (!probe.writeSupported) return failedAction('write-note', 'unsupported', probe.error)
    }
    if (!state.key) return failedAction('write-note', 'unauthorized', '需要先在 Zotero 里允许写入')

    let response
    try {
      response = noteKey
        ? await request(`users/0/items/${noteKey}`, {
          method: 'PATCH',
          headers: headers({
            'Content-Type': 'application/json',
            'Zotero-Server-ID': state.serverId,
            'Zotero-API-Key': state.key,
            'If-Unmodified-Since-Version': String(version),
          }),
          body: JSON.stringify({ note: html, version }),
        })
        : await request('users/0/items', {
          method: 'POST',
          headers: headers({
            'Content-Type': 'application/json',
            'Zotero-Server-ID': state.serverId,
            'Zotero-API-Key': state.key,
          }),
          body: JSON.stringify([{ itemType: 'note', parentItem: parentKey, note: html }]),
        })
    } catch (error) {
      return failedAction('write-note', 'unavailable', describeNetworkError(error))
    }
    if (response.status === 401) {
      clearKey()
      return failedAction('write-note', 'unauthorized', 'Zotero 写入授权已失效，需要重新授权')
    }
    if (response.status === 409) return failedAction('write-note', 'locked', 'Zotero 数据库被锁定（正在同步或维护），请稍后再试')
    if (response.status === 412) {
      if (noteKey) return failedAction('write-note', 'conflict', 'Zotero 笔记刚被其它程序修改，请重新同步后再选择保留方向')
      clearKey()
      state.serverId = ''
      return failedAction('write-note', 'server-changed', 'Zotero 数据库已经换了（Server ID 不一致），请重新同步')
    }
    if (response.status === 404) return failedAction('write-note', 'not-found', 'Zotero 里的关联笔记已经不存在')
    if (response.status === 400) return failedAction('write-note', 'bad-request', 'Zotero 认为笔记数据不合法（HTTP 400）')
    if (!response.ok) return failedAction('write-note', 'failed', `Zotero 返回 HTTP ${response.status}`)

    let saved
    let failed = []
    if (noteKey) {
      const nextVersion = Number(response.headers.get('last-modified-version')) || version + 1
      saved = [{ index: 0, id: noteKey, key: noteKey, version: nextVersion }]
    } else {
      const body = await response.json().catch(() => null)
      const mapped = mapSaved([{ id: '' }], body)
      saved = mapped.saved
      failed = mapped.failed
    }
    if (!state.remember) clearKey()
    return { action: 'write-note', ok: failed.length === 0 && saved.length === 1, saved, failed, code: '', error: '' }
  }

  return {
    status,
    authorize,
    write,
    readJson,
    readAll,
    readNotes,
    writeNote,
    /** 测试与排查用：当前缓存的 Server ID / 是否已授权（绝不返回密钥本身） */
    inspect() {
      return { serverId: state.serverId, version: state.version, authorized: Boolean(state.key), remember: state.remember }
    },
  }
}

// 进程级单例：桌面主进程与本机网页服务各自持有一份（内存缓存，不落盘）
const shared = createZoteroLocalApi()

module.exports = {
  createZoteroLocalApi,
  status: () => shared.status(),
  authorize: () => shared.authorize(),
  write: (payload) => shared.write(payload),
  readJson: (pathname) => shared.readJson(pathname),
  readAll: (pathname) => shared.readAll(pathname),
  readNotes: (payload) => shared.readNotes(payload),
  writeNote: (payload) => shared.writeNote(payload),
  inspect: () => shared.inspect(),
  DEFAULT_BASE_URL,
  MAX_BATCH,
}
