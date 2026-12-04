const { downloadPdf, publicPdfUrl } = require('./pdfDownload.cjs')

const DEFAULT_BROWSER_TIMEOUT_MS = 30_000

function publisherPageProbe() {
  const candidates = []
  const add = (value) => {
    if (!value) return
    try {
      const url = new URL(value, location.href)
      if (url.protocol === 'http:' || url.protocol === 'https:') candidates.push(url.toString())
    } catch { /* 忽略无效链接 */ }
  }
  for (const meta of document.querySelectorAll('meta[name="citation_pdf_url" i], meta[property="citation_pdf_url" i], meta[name="eprints.document_url" i]')) {
    add(meta.getAttribute('content'))
  }
  for (const link of document.querySelectorAll('link[type="application/pdf" i]')) add(link.getAttribute('href'))
  for (const anchor of document.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href') || ''
    const label = (anchor.textContent || '').replace(/\s+/g, ' ').trim()
    const explicitDownload = /(?:download|view|get)\s+(?:the\s+)?(?:full\s+)?pdf|pdf\s+download|下载\s*(?:pdf|全文)|pdf\s*下载/i.test(label)
    const directPdf = /\.pdf(?:$|[?#])/i.test(href) && /^(?:pdf\b|全文\s*pdf)/i.test(label)
    if (explicitDownload || directPdf) add(href)
  }
  const text = (document.body?.innerText || '').replace(/\s+/g, ' ')
  const rejected = /download\s+(?:is\s+)?not\s+supported|not\s+available\s+for\s+download|no\s+pdf\s+available|access\s+denied|purchase\s+(?:this\s+article|access)|rent\s+this\s+article|(?:sign|log)\s+in\s+to\s+download|不支持下载|无法下载|没有下载权限|购买后下载|登录后下载/i.test(text)
  return { url: candidates[0] || '', rejected }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function downloadPdfWithBrowser(value, options = {}) {
  const BrowserWindow = options.BrowserWindow
  if (!BrowserWindow) throw new Error('内嵌浏览器仅桌面版可用')
  const initialUrl = publicPdfUrl(value).toString()
  const download = options.downloadPdf || downloadPdf
  const timeoutMs = options.timeoutMs || DEFAULT_BROWSER_TIMEOUT_MS
  const pollIntervalMs = options.pollIntervalMs || 300
  const window = new BrowserWindow({
    width: 1200,
    height: 900,
    show: false,
    autoHideMenuBar: true,
    title: '出版方全文访问',
    webPreferences: {
      partition: 'persist:pdf-browser',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
      backgroundThrottling: false,
    },
  })
  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const guardNavigation = (event, url) => {
    try { publicPdfUrl(url) } catch { event.preventDefault() }
  }
  contents.on('will-navigate', guardNavigation)
  contents.on('will-redirect', guardNavigation)
  contents.on('will-download', (event) => event.preventDefault())
  contents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  const userAgent = contents.getUserAgent()
  const sessionFetch = (input, init = {}) => contents.session.fetch(input, {
    ...init,
    credentials: 'include',
    headers: { ...init.headers, 'User-Agent': userAgent },
  })
  try {
    try { await window.loadURL(initialUrl) } catch (error) {
      if (!/ERR_ABORTED/i.test(error?.message || '')) throw error
    }
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (window.isDestroyed()) throw new Error('出版方页面已关闭')
      const currentUrl = contents.getURL()
      let probe = null
      try { probe = await contents.executeJavaScript(`(${publisherPageProbe.toString()})()`, true) } catch { /* 页面正在跳转时等待下一轮 */ }
      if (probe?.rejected) throw new Error('出版方页面提示不支持下载，或需要登录/购买访问')
      const candidate = probe?.url || (/\.pdf(?:$|[?#])/i.test(currentUrl) ? currentUrl : '')
      if (candidate) return await download(candidate, sessionFetch)
      await delay(pollIntervalMs)
    }
    return await download(contents.getURL() || initialUrl, sessionFetch)
  } finally {
    if (!window.isDestroyed()) window.destroy()
  }
}

module.exports = { downloadPdfWithBrowser, publisherPageProbe }
