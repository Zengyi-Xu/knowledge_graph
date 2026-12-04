/**
 * 本机 AI 网关调用。支持两个提供方：
 * - kimi：与 Kimi Code 相同的模型、OpenAI 兼容端点和登录凭据；兼容旧 openclaw 配置
 * - deepseek：DeepSeek 官方 OpenAI 兼容接口（key 从 ZCode 的 provider_config.json 只读提取）
 *
 * 安全红线（写死）：
 * - API key 只存在于本机进程内，绝不写日志、绝不进返回值（渲染端只能拿到脱敏预览）；
 * - 端点由本模块决定（只允许用环境变量覆盖），调用方不能传任意 URL；
 * - 报错信息一律脱敏。
 */
const fs = require('node:fs')
const path = require('node:path')

const HOME = process.env.USERPROFILE || process.env.HOME || ''
const KIMI_CODE_HOME = process.env.KIMI_CODE_HOME || path.join(HOME, '.kimi-code')

const DEFAULT_CONFIG = path.join(KIMI_CODE_HOME, 'config.toml')
const LEGACY_KIMI_CONFIG = path.join(HOME, '.kimi', 'kimi-claw', 'openclaw.json')
/** ZCode 桌面端的 provider 配置（DeepSeek key 的“单一来源”，只读） */
const DEFAULT_DEEPSEEK_CONFIG = path.join(HOME, '.zcode', 'v2', 'provider_config.json')
/** 备用来源：DSH 的凭据文件（与 ZCode 当前使用的是同一把 key） */
const DSH_CREDENTIALS = path.join(HOME, '.dsh', '.credentials.yaml')

const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash'

/** 脱敏：前 6 位 + … + 后 4 位；非字符串直接返回空 */
function maskKey(key) {
  if (typeof key !== 'string' || key.length < 10) return ''
  return `${key.slice(0, 6)}…${key.slice(-4)}`
}

function tomlKey(raw) {
  const key = raw.trim()
  if (key.startsWith('"')) {
    try { return JSON.parse(key) } catch { return '' }
  }
  return key.replace(/^'|'$/g, '')
}

/** 只解析 Kimi Code 配置用到的 TOML 表、字符串和数字，不引入第三方运行时依赖。 */
function parseKimiToml(raw) {
  const root = {}
  let target = root
  for (const sourceLine of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = sourceLine.trim()
    if (!line || line.startsWith('#')) continue
    const section = line.match(/^\[([^\[\]]+)\]$/)
    if (section) {
      const keys = section[1].match(/"(?:\\.|[^"])*"|'[^']*'|[^.]+/g) || []
      target = root
      for (const rawKey of keys) {
        const key = tomlKey(rawKey)
        if (!key) return null
        if (!target[key] || typeof target[key] !== 'object') target[key] = {}
        target = target[key]
      }
      continue
    }
    const assignment = line.match(/^("(?:\\.|[^"])*"|'[^']*'|[A-Za-z0-9_-]+)\s*=\s*(.*)$/)
    if (!assignment) continue
    const key = tomlKey(assignment[1])
    const value = assignment[2].trim()
    if (value.startsWith('"')) {
      try { target[key] = JSON.parse(value) } catch { /* 忽略不完整的非目标字段 */ }
    } else if (value.startsWith("'") && value.endsWith("'")) {
      target[key] = value.slice(1, -1)
    } else if (/^-?\d+(?:\.\d+)?$/.test(value)) {
      target[key] = Number(value)
    }
  }
  return root
}

function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf-8')) } catch { return null }
}

function kimiOAuthToken(oauth) {
  if (!oauth || oauth.storage !== 'file' || typeof oauth.key !== 'string') return { apiKey: '' }
  const name = oauth.key.split('/').pop() || ''
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return { apiKey: '', error: 'Kimi Code OAuth 凭据名不合法' }
  const file = path.join(KIMI_CODE_HOME, 'credentials', `${name}.json`)
  const credential = readJsonFile(file)
  if (!credential || typeof credential.access_token !== 'string') {
    return { apiKey: '', error: `找不到 Kimi Code 登录凭据：${file}；请先在 Kimi Code 登录` }
  }
  if (Number(credential.expires_at) * 1000 <= Date.now() + 5000) {
    return { apiKey: '', error: 'Kimi Code 登录凭据已过期；请打开 Kimi Code 刷新登录后重试' }
  }
  return { apiKey: credential.access_token }
}

function loadCurrentKimiConfig(raw, configPath) {
  const json = parseKimiToml(raw)
  const models = json?.models && typeof json.models === 'object' ? json.models : {}
  const aliases = Object.keys(models)
  const defaultAlias = typeof json?.default_model === 'string' ? json.default_model : ''
  const alias = models[defaultAlias]
    ? defaultAlias
    : aliases.find((key) => json?.providers?.[models[key]?.provider]?.type === 'kimi')
  const selected = alias ? models[alias] : null
  const provider = selected && typeof selected.provider === 'string' ? json?.providers?.[selected.provider] : null
  if (!provider || provider.type !== 'kimi' || typeof selected.model !== 'string' || !selected.model) {
    return { ok: false, error: `Kimi Code 配置里没有可用的 Kimi 默认模型：${configPath}` }
  }
  const env = provider.env && typeof provider.env === 'object' ? provider.env : {}
  let apiKey = typeof provider.api_key === 'string' ? provider.api_key.trim() : ''
  if (!apiKey && typeof provider.api_key_env === 'string') apiKey = (process.env[provider.api_key_env] || '').trim()
  if (!apiKey && typeof env.KIMI_API_KEY === 'string') apiKey = env.KIMI_API_KEY.trim()
  let credential = 'apiKey'
  if (!apiKey) {
    const oauth = kimiOAuthToken(provider.oauth)
    apiKey = oauth.apiKey
    credential = 'oauth'
    if (!apiKey) return { ok: false, error: oauth.error || 'Kimi Code 未配置 API key 或 OAuth 登录' }
  }
  const baseUrl = provider.base_url || env.KIMI_BASE_URL || 'https://api.moonshot.ai/v1'
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) return { ok: false, error: 'Kimi Code 配置缺少 base_url' }
  const modelIds = aliases
    .filter((key) => models[key]?.provider === selected.provider && typeof models[key]?.model === 'string')
    .map((key) => models[key].model)
  return {
    ok: true,
    baseUrl: baseUrl.replace(/\/+$/, ''),
    apiKey,
    model: selected.model,
    models: [selected.model, ...modelIds.filter((model) => model !== selected.model)],
    headers: provider.custom_headers && typeof provider.custom_headers === 'object' ? provider.custom_headers : {},
    protocol: 'openai',
    credential,
  }
}

function loadLegacyKimiConfig(raw, configPath) {
  let json
  try { json = JSON.parse(raw) } catch { return { ok: false, error: `Kimi Code 配置文件不是合法 TOML/JSON：${configPath}` } }
  const provider = json?.models?.providers?.['kimi-coding']
  if (!provider || typeof provider.baseUrl !== 'string' || typeof provider.apiKey !== 'string') {
    return { ok: false, error: '旧配置里缺少 models.providers.kimi-coding（baseUrl/apiKey）' }
  }
  const model = Array.isArray(provider.models) && provider.models[0]?.id ? provider.models[0].id : ''
  if (!model) return { ok: false, error: '旧配置里 kimi-coding 没有可用模型' }
  return {
    ok: true,
    baseUrl: provider.baseUrl.replace(/\/+$/, ''),
    apiKey: provider.apiKey,
    model,
    models: [model],
    headers: provider.headers && typeof provider.headers === 'object' ? provider.headers : {},
    protocol: 'anthropic',
    credential: 'apiKey',
  }
}

/** 优先读现行 ~/.kimi-code/config.toml；不存在或不可用时回退旧 openclaw.json。 */
function loadKimiConfig(configPath = DEFAULT_CONFIG) {
  let raw
  try { raw = fs.readFileSync(configPath, 'utf-8') } catch {
    if (configPath === DEFAULT_CONFIG) {
      try { raw = fs.readFileSync(LEGACY_KIMI_CONFIG, 'utf-8'); configPath = LEGACY_KIMI_CONFIG } catch {
        return { ok: false, error: `找不到 Kimi Code 配置文件：${configPath}` }
      }
    } else return { ok: false, error: `找不到 Kimi Code 配置文件：${configPath}` }
  }
  const current = raw.trimStart().startsWith('{')
    ? loadLegacyKimiConfig(raw, configPath)
    : loadCurrentKimiConfig(raw, configPath)
  if (current.ok || configPath !== DEFAULT_CONFIG) return current
  try {
    return loadLegacyKimiConfig(fs.readFileSync(LEGACY_KIMI_CONFIG, 'utf-8'), LEGACY_KIMI_CONFIG)
  } catch {
    return current
  }
}

/** 读取 DSH 凭据文件里的 DEEPSEEK_API_KEY（没有就返回空） */
function readDshKey() {
  try {
    const text = fs.readFileSync(DSH_CREDENTIALS, 'utf-8')
    const match = text.match(/DEEPSEEK_API_KEY\s*:\s*["']?([^"'\s]+)/)
    return match ? match[1] : ''
  } catch {
    return ''
  }
}

/**
 * DeepSeek 配置：key 优先级 = 环境变量 → ZCode provider_config.json → DSH 凭据文件。
 * 模型列表取自 provider 的 modelOrder；可用 DEEPSEEK_BASE_URL / DEEPSEEK_MODEL 覆盖。
 * @param {string} [configPath] ZCode provider_config.json 路径
 */
function loadDeepSeekConfig(configPath = process.env.DEEPSEEK_CONFIG || DEFAULT_DEEPSEEK_CONFIG) {
  let models = []
  let fileKey = ''
  let fileError = ''
  try {
    const json = JSON.parse(fs.readFileSync(configPath, 'utf-8'))
    const rules = json?.config?.providerConfigRules?.providerRules
    const rule = Array.isArray(rules) ? rules.find((r) => r && r.providerId === 'deepseek') : null
    if (rule) {
      const order = rule?.config?.modelOrder
      if (Array.isArray(order)) models = order.filter((m) => typeof m === 'string' && m.trim())
      const key = rule?.config?.access?.apiKey
      if (typeof key === 'string') fileKey = key.trim()
    } else {
      fileError = `${configPath} 里没有 deepseek provider`
    }
  } catch {
    fileError = `读不到 ${configPath}`
  }

  const apiKey = (process.env.DEEPSEEK_API_KEY || '').trim() || fileKey || readDshKey()
  if (!apiKey) {
    return {
      ok: false,
      error: `找不到 DeepSeek key：请设置环境变量 DEEPSEEK_API_KEY，或在 ${configPath} 的 deepseek provider 里配置${
        fileError ? `（${fileError}）` : ''
      }`,
    }
  }

  const model = (process.env.DEEPSEEK_MODEL || '').trim() || models[0] || DEEPSEEK_DEFAULT_MODEL
  if (!models.includes(model)) models = [model, ...models]
  return {
    ok: true,
    baseUrl: (process.env.DEEPSEEK_BASE_URL || DEEPSEEK_BASE_URL).replace(/\/+$/, ''),
    apiKey,
    model,
    models,
  }
}

/** 兼容旧调用：字符串参数视为 Kimi 的 configPath */
function normalizeStatusRequest(options) {
  if (typeof options === 'string') return { provider: 'kimi', configPath: options || undefined, baseUrl: undefined }
  if (options && typeof options === 'object') {
    return {
      provider: options.provider === 'deepseek' || options.provider === 'ollama' ? options.provider : 'kimi',
      configPath: typeof options.configPath === 'string' && options.configPath ? options.configPath : undefined,
      baseUrl: typeof options.baseUrl === 'string' && options.baseUrl ? options.baseUrl : undefined,
    }
  }
  return { provider: 'kimi', configPath: undefined, baseUrl: undefined }
}

/**
 * 本地 Ollama（OpenAI 兼容 loopback，无 key）：baseUrl 由渲染端设置传入，
 * 可用 OLLAMA_BASE_URL 环境变量兜底；模型列表探测 /api/tags。
 */
function ollamaBaseUrl(payload) {
  const fromPayload = payload && typeof payload.baseUrl === 'string' && payload.baseUrl.trim()
  return (fromPayload || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')
}

async function ollamaStatus(baseUrl) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal })
    if (!res.ok) return { configured: false, provider: 'ollama', error: `Ollama 返回 ${res.status}` }
    const data = await res.json()
    const models = (Array.isArray(data.models) ? data.models : [])
      .map((m) => (m && typeof m.name === 'string' ? m.name : ''))
      .filter(Boolean)
    return {
      configured: true,
      provider: 'ollama',
      baseUrl,
      model: models[0] || '',
      models,
      keyPreview: '本机服务，无需 key',
    }
  } catch (error) {
    if (error && error.name === 'AbortError') {
      return { configured: false, provider: 'ollama', error: `Ollama 连接超时（6 秒无响应）：${baseUrl}` }
    }
    return { configured: false, provider: 'ollama', error: `Ollama 不可达：${String((error && error.message) || error).slice(0, 200)}` }
  } finally {
    clearTimeout(timer)
  }
}

/** 渲染端可见的状态：脱敏，绝不包含完整 key */
function aiStatus(options) {
  const { provider, configPath, baseUrl } = normalizeStatusRequest(options)
  if (provider === 'ollama') return ollamaStatus(baseUrl || ollamaBaseUrl(null))
  if (provider === 'deepseek') {
    const cfg = loadDeepSeekConfig(configPath)
    if (!cfg.ok) return { configured: false, provider, error: cfg.error }
    return {
      configured: true,
      provider,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      models: cfg.models,
      keyPreview: maskKey(cfg.apiKey),
    }
  }
  const cfg = loadKimiConfig(configPath)
  if (!cfg.ok) return { configured: false, provider, error: cfg.error }
  return {
    configured: true,
    provider,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    models: cfg.models ?? [cfg.model],
    keyPreview: cfg.credential === 'oauth' ? 'Kimi Code OAuth 登录' : maskKey(cfg.apiKey),
  }
}

/** prompt 或 messages 至少给一个；messages 支持多轮对话 */
function normalizeConversation(payload) {
  if (Array.isArray(payload.messages)) {
    const messages = payload.messages
      .filter(
        (m) =>
          m &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string' &&
          m.content.trim(),
      )
      .slice(-40)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 200_000) }))
    if (messages.length) return messages
  }
  if (typeof payload.prompt === 'string' && payload.prompt.trim()) {
    return [{ role: 'user', content: payload.prompt }]
  }
  return null
}

function clamp(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(Math.round(n), min), max)
}

async function kimiComplete(payload, cfg, conversation) {
  const requested = typeof payload.model === 'string' && /^[A-Za-z0-9._-]+$/.test(payload.model) ? payload.model : ''
  const model = requested || cfg.model
  const openAi = cfg.protocol === 'openai'
  const messages = payload.system
    ? [{ role: openAi ? 'system' : 'user', content: payload.system }, ...conversation]
    : conversation
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 180_000)
  try {
    const res = await fetch(`${cfg.baseUrl}${openAi ? '/chat/completions' : '/v1/messages'}`, {
      method: 'POST',
      signal: controller.signal,
      headers: openAi
        ? { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}`, ...cfg.headers }
        : { 'content-type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', ...cfg.headers },
      body: JSON.stringify(openAi
        ? { model, messages, max_tokens: clamp(payload.maxTokens, 256, 32768, 8192), stream: false }
        : {
            model,
            max_tokens: clamp(payload.maxTokens, 256, 32768, 8192),
            ...(payload.system ? { system: payload.system } : {}),
            messages: conversation,
          }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      // 只透出状态码与服务器返回的 error.message，不透出请求体（可能含 key 上下文）
      let detail = ''
      try {
        const j = JSON.parse(body)
        detail = j?.error?.message ? String(j.error.message).slice(0, 200) : ''
      } catch {
        detail = ''
      }
      return { ok: false, error: `Kimi 网关返回 ${res.status}${detail ? `：${detail}` : ''}` }
    }
    const data = await res.json()
    const text = openAi
      ? (typeof data?.choices?.[0]?.message?.content === 'string' ? data.choices[0].message.content : '')
      : (Array.isArray(data.content) ? data.content : [])
          .filter((b) => b && b.type === 'text')
          .map((b) => b.text)
          .join('')
    if (!text.trim()) return { ok: false, error: 'Kimi 网关返回了空内容' }
    return { ok: true, text, model: data.model || model, usage: data.usage ?? null }
  } catch (error) {
    if (error && error.name === 'AbortError') return { ok: false, error: 'Kimi 请求超时（180 秒）' }
    return { ok: false, error: `Kimi 网络错误：${String((error && error.message) || error).slice(0, 200)}` }
  } finally {
    clearTimeout(timer)
  }
}

async function deepseekComplete(payload, cfg, conversation) {
  const requested = typeof payload.model === 'string' && /^[A-Za-z0-9._-]+$/.test(payload.model) ? payload.model : ''
  const model = requested || cfg.model
  const messages = payload.system ? [{ role: 'system', content: payload.system }, ...conversation] : conversation
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 180_000)
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: clamp(payload.maxTokens, 256, 8192, 8192),
        stream: false,
      }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      let detail = ''
      try {
        const j = JSON.parse(body)
        detail = j?.error?.message ? String(j.error.message).slice(0, 200) : ''
      } catch {
        detail = ''
      }
      return { ok: false, error: `DeepSeek 网关返回 ${res.status}${detail ? `：${detail}` : ''}` }
    }
    const data = await res.json()
    const choice = Array.isArray(data.choices) ? data.choices[0] : null
    const text = typeof choice?.message?.content === 'string' ? choice.message.content : ''
    if (!text.trim()) return { ok: false, error: 'DeepSeek 网关返回了空内容' }
    return { ok: true, text, model: data.model || model, usage: data.usage ?? null }
  } catch (error) {
    if (error && error.name === 'AbortError') return { ok: false, error: 'DeepSeek 请求超时（180 秒）' }
    return { ok: false, error: `DeepSeek 网络错误：${String((error && error.message) || error).slice(0, 200)}` }
  } finally {
    clearTimeout(timer)
  }
}

async function ollamaComplete(payload, conversation) {
  const baseUrl = ollamaBaseUrl(payload)
  const requested = typeof payload.model === 'string' && /^[A-Za-z0-9._:-]+$/.test(payload.model) ? payload.model : ''
  if (!requested) return { ok: false, error: 'Ollama 未指定模型名（可用 aiStatus 探测本机模型列表）' }
  const messages = payload.system ? [{ role: 'system', content: payload.system }, ...conversation] : conversation
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 300_000)
  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: requested,
        messages,
        stream: false,
        // qwen3 系思考模型默认先吐长思考链，num_predict 预算会被思考吃光、正文为空：
        // 追问/问答场景要的是直接答案，关掉思考（Ollama 对不支持 think 参数的模型会忽略）
        think: false,
        options: { num_predict: clamp(payload.maxTokens, 256, 8192, 2048) },
      }),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      let detail = ''
      try {
        const j = JSON.parse(body)
        detail = j?.error ? String(j.error).slice(0, 200) : ''
      } catch {
        detail = ''
      }
      return { ok: false, error: `Ollama 返回 ${res.status}${detail ? `：${detail}` : ''}` }
    }
    const data = await res.json()
    const text = typeof data?.message?.content === 'string' ? data.message.content : ''
    if (!text.trim()) return { ok: false, error: 'Ollama 返回了空内容' }
    return { ok: true, text, model: data.model || requested, usage: data.eval_count != null ? { evalCount: data.eval_count } : null }
  } catch (error) {
    if (error && error.name === 'AbortError') return { ok: false, error: 'Ollama 请求超时（300 秒）' }
    return { ok: false, error: `Ollama 网络错误：${String((error && error.message) || error).slice(0, 200)}` }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 调模型网关（非流式，取完整文本）。
 * @param {{
 *   provider?: 'kimi'|'deepseek'|'ollama', prompt?: string,
 *   messages?: { role: 'user'|'assistant', content: string }[],
 *   system?: string, model?: string, maxTokens?: number, configPath?: string,
 *   baseUrl?: string
 * }} payload
 * @returns {{ ok: true, text, model, usage? } | { ok: false, error }}
 */
async function aiComplete(payload) {
  if (!payload || typeof payload !== 'object') return { ok: false, error: '缺少请求内容' }
  const conversation = normalizeConversation(payload)
  if (!conversation) return { ok: false, error: '缺少 prompt' }

  if (payload.provider === 'ollama') return ollamaComplete(payload, conversation)
  if (payload.provider === 'deepseek') {
    const cfg = loadDeepSeekConfig(payload.configPath)
    if (!cfg.ok) return { ok: false, error: cfg.error }
    return deepseekComplete(payload, cfg, conversation)
  }

  const cfg = loadKimiConfig(payload.configPath)
  if (!cfg.ok) return { ok: false, error: cfg.error }
  return kimiComplete(payload, cfg, conversation)
}

module.exports = {
  aiStatus,
  aiComplete,
  maskKey,
  DEFAULT_CONFIG,
  DEFAULT_DEEPSEEK_CONFIG,
  DSH_CREDENTIALS,
}
