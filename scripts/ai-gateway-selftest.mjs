import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const home = await fs.mkdtemp(path.join(os.tmpdir(), 'kg-ai-gateway-'))
process.env.KIMI_CODE_HOME = home
const { aiStatus, aiComplete } = require('../electron/aiGateway.cjs')

let request
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    request = { path: req.url, authorization: req.headers.authorization, body: JSON.parse(body) }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      model: request.body.model,
      choices: [{ message: { role: 'assistant', content: 'OK' } }],
      usage: { total_tokens: 1 },
    }))
  })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
const baseUrl = `http://127.0.0.1:${address.port}/coding/v1`
let checks = 0
const check = (name, ok) => { assert.ok(ok, name); checks++; console.log(`✓ ${name}`) }

try {
  const configPath = path.join(home, 'config.toml')
  await fs.writeFile(configPath, `
default_model = "kimi-code/k3.1-pro"

[providers."managed:kimi-code"]
type = "kimi"
base_url = "${baseUrl}"
api_key = "test-api-key"

[models."kimi-code/k3"]
provider = "managed:kimi-code"
model = "k3"

[models."kimi-code/k3.1-pro"]
provider = "managed:kimi-code"
model = "k3.1-pro"
`)

  const status = await aiStatus({ provider: 'kimi', configPath })
  check('读取 Kimi Code default_model 与 OpenAI 兼容端点', status.configured && status.model === 'k3.1-pro' && status.baseUrl === baseUrl)
  check('同 provider 的模型进入可选列表且默认模型排第一', status.models?.[0] === 'k3.1-pro' && status.models.includes('k3'))
  check('状态只返回脱敏凭据', status.keyPreview !== 'test-api-key' && !JSON.stringify(status).includes('test-api-key'))

  const completed = await aiComplete({ provider: 'kimi', configPath, prompt: '测试', system: '系统', maxTokens: 512 })
  check('Kimi 请求走 Kimi Code 的 chat/completions', completed.ok && completed.text === 'OK' && request.path === '/coding/v1/chat/completions')
  check('Bearer 鉴权、默认模型、system 与 max_tokens 正确', request.authorization === 'Bearer test-api-key'
    && request.body.model === 'k3.1-pro' && request.body.messages[0].role === 'system' && request.body.max_tokens === 512)

  await aiComplete({ provider: 'kimi', configPath, prompt: '测试', model: 'k3' })
  check('可切换到同一 Kimi Code provider 的其他模型', request.body.model === 'k3')

  await fs.mkdir(path.join(home, 'credentials'), { recursive: true })
  await fs.writeFile(path.join(home, 'credentials', 'kimi-code.json'), JSON.stringify({
    access_token: 'oauth-access-token',
    expires_at: Math.floor(Date.now() / 1000) + 900,
  }))
  const oauthConfig = path.join(home, 'oauth.toml')
  await fs.writeFile(oauthConfig, `
default_model = "kimi-code/k3"

[providers."managed:kimi-code"]
type = "kimi"
base_url = "${baseUrl}"
api_key = ""

[providers."managed:kimi-code".oauth]
storage = "file"
key = "oauth/kimi-code"

[models."kimi-code/k3"]
provider = "managed:kimi-code"
model = "k3"
`)
  const oauthStatus = await aiStatus({ provider: 'kimi', configPath: oauthConfig })
  check('读取 Kimi Code 文件型 OAuth 登录凭据', oauthStatus.configured && oauthStatus.keyPreview === 'Kimi Code OAuth 登录')
  await aiComplete({ provider: 'kimi', configPath: oauthConfig, prompt: '测试' })
  check('OAuth 请求复用同一 access token', request.authorization === 'Bearer oauth-access-token')

  console.log(`\nAI 网关：${checks} 项全部通过`)
} finally {
  await new Promise((resolve) => server.close(resolve))
  await fs.rm(home, { recursive: true, force: true })
}
