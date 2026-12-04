const { isIP } = require('node:net')

const MAX_PDF_BYTES = 150 * 1024 * 1024
const MAX_REDIRECTS = 5
const DOWNLOAD_TIMEOUT_MS = 45_000

function publicPdfUrl(value) {
  let url
  try { url = new URL(value) } catch { throw new Error('无效的 PDF 下载地址') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('PDF 下载地址必须使用公网 HTTP/HTTPS')
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('PDF 下载地址不能指向本机或内网')
  }
  const ipVersion = isIP(host)
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number)
    const privateIp = parts[0] === 0 || parts[0] === 10 || parts[0] === 127 ||
      (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) || parts[0] >= 224
    if (privateIp) throw new Error('PDF 下载地址不能指向本机或内网')
  } else if (ipVersion === 6) {
    if (host === '::' || host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')) {
      throw new Error('PDF 下载地址不能指向本机或内网')
    }
  }
  return url
}

async function readResponseBytes(response, maxBytes, tooLargeMessage) {
  const length = Number(response.headers.get('content-length') || 0)
  if (length > maxBytes) throw new Error(tooLargeMessage)
  const chunks = []
  let total = 0
  if (response.body?.getReader) {
    const reader = response.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const bytes = Buffer.from(value)
      total += bytes.length
      if (total > maxBytes) {
        await reader.cancel()
        throw new Error(tooLargeMessage)
      }
      chunks.push(bytes)
    }
  } else {
    const bytes = Buffer.from(await response.arrayBuffer())
    total = bytes.length
    if (total > maxBytes) throw new Error(tooLargeMessage)
    chunks.push(bytes)
  }
  return Buffer.concat(chunks, total)
}

async function readPdfBytes(response) {
  const data = await readResponseBytes(response, MAX_PDF_BYTES, 'PDF 超过 150 MB，已取消下载')
  if (data.subarray(0, 5).toString() !== '%PDF-') throw new Error('下载地址返回的不是 PDF（可能是登录页或付费墙）')
  return data
}

function decodeHtml(value) {
  const named = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' }
  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (match, decimal, hex, name) => {
    if (name) return named[name.toLowerCase()] ?? match
    const code = Number(decimal || `0x${hex}`)
    return code <= 0x10ffff ? String.fromCodePoint(code) : match
  })
}

function htmlAttribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
  return match ? decodeHtml(match[1] ?? match[2] ?? match[3] ?? '') : ''
}

function pageRejectsDownload(html) {
  const text = decodeHtml(html
    .replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
  return /download\s+(?:is\s+)?not\s+supported|not\s+available\s+for\s+download|no\s+pdf\s+available|access\s+denied|purchase\s+(?:this\s+article|access)|rent\s+this\s+article|(?:sign|log)\s+in\s+to\s+download|不支持下载|无法下载|没有下载权限|购买后下载|登录后下载/i.test(text)
}

function pdfUrlFromHtml(html, baseUrl) {
  if (pageRejectsDownload(html)) throw new Error('出版方页面提示不支持下载，或需要登录/购买访问')
  const candidates = []
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const name = (htmlAttribute(match[0], 'name') || htmlAttribute(match[0], 'property')).toLowerCase()
    if (name === 'citation_pdf_url' || name === 'eprints.document_url') {
      candidates.push(htmlAttribute(match[0], 'content'))
    }
  }
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    if (htmlAttribute(match[0], 'type').toLowerCase() === 'application/pdf') {
      candidates.push(htmlAttribute(match[0], 'href'))
    }
  }
  for (const match of html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)) {
    const href = htmlAttribute(match[0], 'href')
    const label = decodeHtml(match[0].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    const explicitDownload = /(?:download|view|get)\s+(?:the\s+)?(?:full\s+)?pdf|pdf\s+download|下载\s*(?:pdf|全文)|pdf\s*下载/i.test(label)
    const directPdf = /\.pdf(?:$|[?#])/i.test(href) && /^(?:pdf\b|全文\s*pdf)/i.test(label)
    if (explicitDownload || directPdf) candidates.push(href)
  }
  for (const candidate of candidates) {
    if (!candidate) continue
    try { return publicPdfUrl(new URL(candidate, baseUrl).toString()).toString() } catch { /* 尝试下一个页面链接 */ }
  }
  return null
}

async function downloadPdf(value, fetchImpl = globalThis.fetch) {
  let url = publicPdfUrl(value)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
  try {
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const response = await fetchImpl(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: 'application/pdf,text/html;q=0.9,application/xhtml+xml;q=0.8,application/octet-stream;q=0.7,*/*;q=0.1' },
      })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location')
        if (!location || redirects === MAX_REDIRECTS) throw new Error('PDF 下载重定向次数过多或地址无效')
        url = publicPdfUrl(new URL(location, url).toString())
        continue
      }
      if (!response.ok) throw new Error(`PDF 下载失败（HTTP ${response.status}）`)
      const data = await readResponseBytes(response, MAX_PDF_BYTES, 'PDF 超过 150 MB，已取消下载')
      if (data.subarray(0, 5).toString() !== '%PDF-') {
        const contentType = response.headers.get('content-type') || ''
        const prefix = data.subarray(0, 512).toString('utf8').trimStart().toLowerCase()
        if (!/text\/html|application\/xhtml\+xml/i.test(contentType) && !prefix.startsWith('<!doctype html') && !prefix.startsWith('<html')) {
          throw new Error('下载地址返回的不是 PDF（可能是登录页或付费墙）')
        }
        const next = pdfUrlFromHtml(data.toString('utf8'), url)
        if (!next) throw new Error('出版方页面未找到明确的 PDF 下载入口')
        if (redirects === MAX_REDIRECTS) throw new Error('PDF 下载页面跳转次数过多')
        url = publicPdfUrl(next)
        continue
      }
      let name = 'paper.pdf'
      try {
        const segment = decodeURIComponent(url.pathname.split('/').pop() || '')
        if (segment) name = segment.toLowerCase().endsWith('.pdf') ? segment : `${segment}.pdf`
      } catch { /* 保留默认文件名 */ }
      return { data, name, url: url.toString() }
    }
    throw new Error('PDF 下载重定向次数过多')
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('PDF 下载超时')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

module.exports = { downloadPdf, publicPdfUrl, readPdfBytes, pdfUrlFromHtml, MAX_PDF_BYTES }
