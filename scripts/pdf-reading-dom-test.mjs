import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import esbuild from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = path.join(root, '.tmp-vault-test', 'pdf-reading-dom')
fs.mkdirSync(tmp, { recursive: true })
await esbuild.build({
  entryPoints: [path.join(root, 'scripts', 'pdf-reading-dom.tsx')],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome110',
  jsx: 'automatic',
  alias: { '@': './src' },
  absWorkingDir: root,
  outfile: path.join(tmp, 'app.js'),
  logLevel: 'warning',
  plugins: [
    {
      name: 'pdf-worker-url',
      setup(build) {
        build.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'pdf-worker-url' }))
        build.onLoad({ filter: /.*/, namespace: 'pdf-worker-url' }, () => ({ contents: 'export default "/pdf.worker.min.mjs"', loader: 'js' }))
      },
    },
    {
      name: 'note-editor-stub',
      setup(build) {
        build.onResolve({ filter: /(^|\/)WysiwygEditor$/ }, () => ({ path: 'note-editor-stub', namespace: 'note-editor-stub' }))
        build.onLoad({ filter: /.*/, namespace: 'note-editor-stub' }, () => ({
          contents: 'export default function WysiwygEditor(props) { return <textarea aria-label="笔记正文" style={{width:"100%",height:"100%"}} value={props.value} onChange={(event) => props.onChange(event.currentTarget.value)} /> }',
          loader: 'tsx',
          resolveDir: root,
        }))
      },
    },
  ],
})
const worker = fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'))
const server = http.createServer((request, response) => {
  if (request.url === '/pdf.worker.min.mjs') {
    response.setHeader('Content-Type', 'text/javascript')
    fs.createReadStream(worker).pipe(response)
    return
  }
  if (request.url === '/app.js') {
    response.setHeader('Content-Type', 'text/javascript')
    fs.createReadStream(path.join(tmp, 'app.js')).pipe(response)
    return
  }
  if (request.url === '/app.css') {
    response.setHeader('Content-Type', 'text/css')
    fs.createReadStream(path.join(tmp, 'app.css')).pipe(response)
    return
  }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end('<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>PDF 划词与引用区 DOM 测试</title><link rel="stylesheet" href="app.css"></head><body><div id="root"></div><script src="app.js"></script></body></html>')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
if (!address || typeof address === 'string') throw new Error('测试服务未启动')
const chrome = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((candidate) => fs.existsSync(candidate))
if (!chrome) { server.close(); console.error('找不到 Chrome/Edge'); process.exit(2) }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-pdf-reading-dom-'))
const child = spawn(chrome, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--window-size=1440,900', '--remote-debugging-port=0', '--remote-allow-origins=*',
  `--user-data-dir=${profile}`, 'about:blank',
], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] })
let report = ''
let socket
try {
  const endpoint = await new Promise((resolve, reject) => {
    let stderr = ''
    const timer = setTimeout(() => reject(new Error(`浏览器调试端口启动超时：${stderr.slice(-1000)}`)), 10000)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr += chunk
      const url = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1]
      if (url) { clearTimeout(timer); resolve(url) }
    })
    child.on('error', reject)
  })
  socket = new WebSocket(endpoint)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let sequence = 0
  const pending = new Map()
  const errors = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.id) {
      const handler = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) handler?.reject(new Error(message.error.message))
      else handler?.resolve(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text)
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  await send('Runtime.enable', {}, sessionId)
  await send('Page.navigate', { url: `http://127.0.0.1:${address.port}/` }, sessionId)
  for (let attempt = 0; attempt < 180 && !report; attempt++) {
    const result = await send('Runtime.evaluate', { expression: 'document.querySelector("#report")?.textContent ?? ""', returnByValue: true }, sessionId)
    report = result.result.value || ''
    if (!report) await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (!report) {
    const result = await send('Runtime.evaluate', { expression: 'document.body.innerText.slice(-5000)', returnByValue: true }, sessionId)
    throw new Error(`没有拿到 PDF 阅读自测报告：${errors.join('; ')}\n${result.result.value}`)
  }
  if (process.env.KG_TEST_SYSTEM_CLIPBOARD === '1') {
    await send('Browser.grantPermissions', {
      origin: `http://127.0.0.1:${address.port}`,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    })
    const expression = `(async () => {
      const descriptor = window.__kgSystemClipboardDescriptor
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor)
      else Reflect.deleteProperty(navigator, 'clipboard')
      window.knowledgeGraphDesktop.writeClipboardRtf = undefined
      const previous = await navigator.clipboard.readText().catch(() => null)
      if (previous === null) return { ok: false, error: '无法备份当前文本剪贴板，未执行写入' }
      let value = ''
      let restored = false
      try {
        await navigator.clipboard.writeText('__kg_pdf_clipboard_pending__')
        document.querySelector('[aria-label="复制第 1 页引用"]').click()
        for (let attempt = 0; attempt < 30; attempt++) {
          value = await navigator.clipboard.readText()
          if (value === 'reaches') break
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
      } catch (error) {
        return { ok: false, error: String(error) }
      } finally {
        try {
          await navigator.clipboard.writeText(previous)
          restored = await navigator.clipboard.readText() === previous
        } catch { /* 恢复失败会在结果里明确报告 */ }
      }
      return { ok: value === 'reaches' && restored, value, restored }
    })()`
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    const outcome = result.result.value
    report += `\n${outcome?.ok ? 'PASS' : 'FAIL'} 真实浏览器系统剪贴板读写（已恢复原内容）${outcome?.ok ? '' : ` — ${JSON.stringify({ outcome, exception: result.exceptionDetails, raw: result.result })}`}`
  }
  await send('Browser.close')
} finally {
  socket?.close()
  if (child.exitCode === null) child.kill()
  server.close()
}
console.log(report)
process.exit(report.split('\n').some((line) => line.startsWith('FAIL')) ? 1 : 0)
