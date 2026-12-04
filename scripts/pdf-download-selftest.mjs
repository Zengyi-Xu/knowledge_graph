import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { downloadPdf, publicPdfUrl } = require('../electron/pdfDownload.cjs')
const { downloadPdfWithBrowser } = require('../electron/pdfBrowserDownload.cjs')
let passed = 0
const check = async (name, fn) => {
  await fn()
  passed++
  console.log(`✓ ${name}`)
}
const pdfResponse = (body = '%PDF-1.7\nfixture', init = {}) => new Response(body, { status: 200, ...init })

await check('只允许公网 HTTP/HTTPS，拒绝本机与常见内网地址', () => {
  assert.equal(publicPdfUrl('https://example.com/paper.pdf').hostname, 'example.com')
  for (const url of ['file:///C:/paper.pdf', 'http://localhost/paper.pdf', 'http://127.0.0.1/paper.pdf', 'http://192.168.1.2/paper.pdf', 'http://[::1]/paper.pdf']) {
    assert.throws(() => publicPdfUrl(url))
  }
})

await check('跟随公网重定向并返回真实 PDF 字节与文件名', async () => {
  const seen = []
  const result = await downloadPdf('https://example.com/start', async (url) => {
    seen.push(String(url))
    if (seen.length === 1) return new Response(null, { status: 302, headers: { location: '/files/paper' } })
    return pdfResponse()
  })
  assert.deepEqual(seen, ['https://example.com/start', 'https://example.com/files/paper'])
  assert.equal(Buffer.from(result.data).toString(), '%PDF-1.7\nfixture')
  assert.equal(result.name, 'paper.pdf')
})

await check('重定向到内网会被拒绝', async () => {
  await assert.rejects(() => downloadPdf('https://example.com/start', async () => new Response(null, {
    status: 302, headers: { location: 'http://127.0.0.1/private.pdf' },
  })), /本机或内网/)
})

await check('从 DOI 出版方页面的 citation_pdf_url 下载相对地址并解码 HTML 实体', async () => {
  const seen = []
  const result = await downloadPdf('https://doi.org/10.1234/test', async (url) => {
    seen.push(String(url))
    if (seen.length === 1) return new Response('<html><head><meta content="/files/paper.pdf?download=1&amp;lang=en" name="citation_pdf_url"></head></html>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
    return pdfResponse()
  })
  assert.deepEqual(seen, ['https://doi.org/10.1234/test', 'https://doi.org/files/paper.pdf?download=1&lang=en'])
  assert.equal(result.name, 'paper.pdf')
})

await check('没有元标签时识别明确的 Download PDF 按钮', async () => {
  const seen = []
  await downloadPdf('https://publisher.example/article', async (url) => {
    seen.push(String(url))
    if (seen.length === 1) return new Response('<html><a href="/content/pdf/article.pdf"><span>Download PDF</span></a></html>', {
      headers: { 'content-type': 'text/html' },
    })
    return pdfResponse()
  })
  assert.equal(seen[1], 'https://publisher.example/content/pdf/article.pdf')
})

await check('页面明确拒绝下载时不追随其他链接', async () => {
  let calls = 0
  await assert.rejects(() => downloadPdf('https://publisher.example/article', async () => {
    calls++
    return new Response('<html><meta name="citation_pdf_url" content="/paper.pdf"><p>Purchase access. Sign in to download.</p></html>', {
      headers: { 'content-type': 'text/html' },
    })
  }), /不支持下载|购买/)
  assert.equal(calls, 1)
})

await check('普通 HTML 登录页或没有下载入口的页面不会冒充 PDF', async () => {
  await assert.rejects(() => downloadPdf('https://example.com/login', async () => pdfResponse('<html>login</html>')), /未找到明确的 PDF/)
})

await check('HTTP 错误与超过 150 MB 的响应会失败', async () => {
  await assert.rejects(() => downloadPdf('https://example.com/missing', async () => new Response(null, { status: 404 })), /HTTP 404/)
  await assert.rejects(() => downloadPdf('https://example.com/large', async () => pdfResponse('%PDF-', {
    headers: { 'content-length': String(151 * 1024 * 1024) },
  })), /150 MB/)
})

function fakeBrowser(probes) {
  const state = { destroyed: false, executions: 0, options: null }
  class FakeBrowserWindow {
    constructor(options) {
      state.options = options
      this.webContents = {
        session: { setPermissionRequestHandler() {}, async fetch() {} },
        setWindowOpenHandler() {},
        on() {},
        getUserAgent: () => 'fixture-agent',
        getURL: () => 'https://www.nature.com/articles/test',
        executeJavaScript: async () => probes[Math.min(state.executions++, probes.length - 1)],
      }
    }
    async loadURL() {}
    isDestroyed() { return state.destroyed }
    destroy() { state.destroyed = true }
  }
  return { BrowserWindow: FakeBrowserWindow, state }
}

await check('内嵌浏览器等待 JS 挑战后在同一会话下载正式版 PDF', async () => {
  const { BrowserWindow, state } = fakeBrowser([
    { url: '', rejected: false },
    { url: 'https://www.nature.com/articles/test.pdf', rejected: false },
  ])
  let downloadedUrl = ''
  const result = await downloadPdfWithBrowser('https://doi.org/10.1234/test', {
    BrowserWindow,
    pollIntervalMs: 1,
    downloadPdf: async (url, fetchImpl) => {
      downloadedUrl = url
      assert.equal(typeof fetchImpl, 'function')
      return { data: Buffer.from('%PDF-'), name: 'test.pdf', url }
    },
  })
  assert.equal(downloadedUrl, 'https://www.nature.com/articles/test.pdf')
  assert.equal(result.name, 'test.pdf')
  assert.equal(state.executions, 2)
  assert.equal(state.options.webPreferences.partition, 'persist:pdf-browser')
  assert.equal(state.destroyed, true)
})

await check('浏览器页面明确拒绝下载时停止且销毁窗口', async () => {
  const { BrowserWindow, state } = fakeBrowser([{ url: '', rejected: true }])
  await assert.rejects(() => downloadPdfWithBrowser('https://doi.org/10.1234/test', {
    BrowserWindow,
    downloadPdf: async () => { throw new Error('不应继续下载') },
  }), /不支持下载|购买/)
  assert.equal(state.destroyed, true)
})

console.log(`\nPDF 宿主与内嵌浏览器下载：${passed}/${passed} 通过`)
