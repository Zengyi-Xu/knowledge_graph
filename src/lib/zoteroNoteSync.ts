import type { PdfAnnotation, ZoteroMarkupFile } from '@/lib/attachments'
import {
  pageForZoteroAnnotation,
  zoteroAnnotationId,
  type ZoteroNoteRecord,
} from '@/lib/zoteroMarkup'

export interface ZoteroNoteSyncState {
  key: string
  parentKey: string
  version: number
  /** 上次同步后双方各自的文本快照；用于判断是哪一边发生了变化 */
  localBase: string
  remoteBase: string
  syncedAt: number
}

export interface ZoteroPdfReference {
  attachmentKey: string
  page: number
  annotationKey?: string
}

export type ZoteroNoteSyncDirection = 'auto' | 'local' | 'remote'
export type ZoteroNoteSyncAction = 'unchanged' | 'create' | 'push' | 'pull' | 'conflict'

export interface ZoteroNoteSyncPlan {
  action: ZoteroNoteSyncAction
  remote: ZoteroNoteRecord | null
  html: string
  localContent: string
  missingReferences: string[]
  state: ZoteroNoteSyncState
  message: string
}

export function collectZoteroPdfReferences(
  localAnnotations: PdfAnnotation[],
  file: ZoteroMarkupFile | null,
): Record<string, ZoteroPdfReference> {
  const out: Record<string, ZoteroPdfReference> = {}
  for (const record of file?.annotations ?? []) {
    const page = pageForZoteroAnnotation(record)
    if (!page || !record.attachmentKey) continue
    out[zoteroAnnotationId(record.key)] = {
      attachmentKey: record.attachmentKey,
      page,
      annotationKey: record.key,
    }
  }
  const primary = file?.attachmentKey || file?.attachments.find((item) => item.primary)?.key || ''
  for (const annotation of localAnnotations) {
    const pushed = annotation.zotero
    const attachmentKey = pushed?.attachmentKey || primary
    if (!attachmentKey || !Number.isInteger(annotation.page) || annotation.page < 1) continue
    out[annotation.id] = {
      attachmentKey,
      page: annotation.page,
      annotationKey: pushed?.key || undefined,
    }
  }
  return out
}

export function zoteroOpenPdfHref(reference: ZoteroPdfReference): string {
  const page = Math.max(1, Math.floor(reference.page))
  const annotation = reference.annotationKey && /^[A-Za-z0-9]{8}$/.test(reference.annotationKey)
    ? `&annotation=${reference.annotationKey}`
    : ''
  return `zotero://open-pdf/library/items/${reference.attachmentKey}?page=${page}${annotation}`
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'",
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
}

function decodeHtml(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    const key = name.toLowerCase()
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return NAMED_ENTITIES[key] ?? whole
  })
}

function inlineMarkdownToHtml(
  text: string,
  references: Record<string, ZoteroPdfReference>,
  missing: string[],
): string {
  const token = /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]+\]\([^\s)]+\))/g
  let out = ''
  let cursor = 0
  for (const match of text.matchAll(token)) {
    const value = match[0]
    const index = match.index ?? 0
    out += escapeHtml(text.slice(cursor, index))
    if (value.startsWith('`')) out += `<code>${escapeHtml(value.slice(1, -1))}</code>`
    else if (value.startsWith('**')) out += `<strong>${escapeHtml(value.slice(2, -2))}</strong>`
    else if (value.startsWith('~~')) out += `<del>${escapeHtml(value.slice(2, -2))}</del>`
    else if (value.startsWith('*')) out += `<em>${escapeHtml(value.slice(1, -1))}</em>`
    else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(value)
      if (!link) {
        out += escapeHtml(value)
      } else {
        const [, label, href] = link
        const pdf = /^#pdfref-([A-Za-z0-9_-]+)$/.exec(href)
        if (pdf) {
          const reference = references[pdf[1]]
          if (reference) out += `<a href="${escapeHtml(zoteroOpenPdfHref(reference))}">${escapeHtml(label)}</a>`
          else {
            missing.push(pdf[1])
            out += escapeHtml(label)
          }
        } else if (/^(https?:\/\/|mailto:|zotero:\/\/)/i.test(href)) {
          out += `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`
        } else out += escapeHtml(label)
      }
    }
    cursor = index + value.length
  }
  return out + escapeHtml(text.slice(cursor))
}

function isBlockStart(line: string): boolean {
  return /^(#{1,6})\s/.test(line) || /^```/.test(line) || /^>\s?/.test(line) || /^[-*+]\s+/.test(line) || /^\d+[.)]\s+/.test(line)
}

/** Markdown → Zotero note HTML。原始 HTML 不进入 Zotero，所有文本都先转义。 */
export function markdownToZoteroNoteHtml(input: {
  noteId: string
  title: string
  markdown: string
  references?: Record<string, ZoteroPdfReference>
}): { html: string; missingReferences: string[] } {
  const references = input.references ?? {}
  const missing: string[] = []
  const lines = input.markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: string[] = []
  const inline = (text: string) => inlineMarkdownToHtml(text, references, missing)
  for (let index = 0; index < lines.length;) {
    const line = lines[index]
    if (!line.trim() || /^<!--[\s\S]*-->$/.test(line.trim())) {
      index++
      continue
    }
    const fence = /^```([^`]*)$/.exec(line.trim())
    if (fence) {
      const code: string[] = []
      index++
      while (index < lines.length && !/^```\s*$/.test(lines[index].trim())) code.push(lines[index++])
      if (index < lines.length) index++
      blocks.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      blocks.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      index++
      continue
    }
    if (/^>\s?/.test(line)) {
      const quoted: string[] = []
      while (index < lines.length && (/^>\s?/.test(lines[index]) || !lines[index].trim())) {
        quoted.push(lines[index].replace(/^>\s?/, ''))
        index++
      }
      const paragraphs = quoted.join('\n').split(/\n{2,}/).map((part) => `<p>${part.split('\n').map(inline).join('<br/>')}</p>`).join('')
      blocks.push(`<blockquote>${paragraphs}</blockquote>`)
      continue
    }
    const unordered = /^[-*+]\s+/.test(line)
    const ordered = /^\d+[.)]\s+/.test(line)
    if (unordered || ordered) {
      const items: string[] = []
      const pattern = ordered ? /^\d+[.)]\s+(.*)$/ : /^[-*+]\s+(.*)$/
      while (index < lines.length) {
        const item = pattern.exec(lines[index])
        if (!item) break
        items.push(`<li>${inline(item[1])}</li>`)
        index++
      }
      blocks.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`)
      continue
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push('<hr/>')
      index++
      continue
    }
    const paragraph = [line]
    index++
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) paragraph.push(lines[index++])
    blocks.push(`<p>${paragraph.map(inline).join('<br/>')}</p>`)
  }
  const title = input.title.trim() || '文献笔记'
  const html = `<div class="zotero-note" data-knowledge-graph-note="${escapeHtml(input.noteId)}"><h1>${escapeHtml(title)}</h1>${blocks.join('')}</div>`
  return { html, missingReferences: [...new Set(missing)] }
}

function openPdfMarkdownHref(href: string): string {
  const match = /^zotero:\/\/open-pdf\/library\/items\/([A-Za-z0-9]{8})\?(.+)$/.exec(href)
  if (!match) return href
  const params = new URLSearchParams(match[2])
  const annotation = params.get('annotation') || ''
  return /^[A-Za-z0-9]{8}$/.test(annotation) ? `#pdfref-${zoteroAnnotationId(annotation)}` : href
}

function inlineHtmlToMarkdown(html: string): string {
  let text = html
  text = text.replace(/<a\b[^>]*href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_all, href: string, label: string) => {
    const clean = decodeHtml(label.replace(/<[^>]*>/g, ''))
    return `[${clean}](${openPdfMarkdownHref(decodeHtml(href))})`
  })
  text = text.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
  text = text.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
  text = text.replace(/<(del|s|strike)\b[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
  text = text.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
  text = text.replace(/<br\s*\/?>/gi, '  \n')
  return decodeHtml(text.replace(/<[^>]*>/g, ''))
}

function htmlBlocksToMarkdown(html: string): string {
  let text = html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '')
  const blocks: string[] = []
  const keep = (markdown: string) => {
    const marker = `\n\nKGBLOCK${blocks.length}END\n\n`
    blocks.push(markdown)
    return marker
  }
  text = text.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_all, body: string) => {
    const code = decodeHtml(body.replace(/^<code\b[^>]*>/i, '').replace(/<\/code>$/i, '').replace(/<[^>]*>/g, ''))
    return keep(`\`\`\`\n${code}\n\`\`\``)
  })
  text = text.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_all, level: string, body: string) => keep(`${'#'.repeat(Number(level))} ${inlineHtmlToMarkdown(body)}`))
  text = text.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_all, body: string) => {
    const quote = htmlBlocksToMarkdown(body).split('\n').map((line) => line ? `> ${line}` : '>').join('\n')
    return keep(quote)
  })
  text = text.replace(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_all, kind: string, body: string) => {
    let index = 0
    const items = [...body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((item) => {
      index++
      return `${kind.toLowerCase() === 'ol' ? `${index}.` : '-'} ${inlineHtmlToMarkdown(item[1])}`
    })
    return keep(items.join('\n'))
  })
  text = text.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (_all, body: string) => keep(inlineHtmlToMarkdown(body)))
  text = text.replace(/<hr\s*\/?>/gi, () => keep('---'))
  text = inlineHtmlToMarkdown(text)
  text = text.replace(/KGBLOCK(\d+)END/g, (_all, index: string) => `\n\n${blocks[Number(index)] ?? ''}\n\n`)
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Zotero note HTML → Markdown；open-pdf 标注链接还原为本软件的 #pdfref。 */
export function zoteroNoteHtmlToMarkdown(html: string, title = ''): string {
  let result = htmlBlocksToMarkdown(html)
  if (title.trim()) {
    const first = /^#\s+([^\n]+)(?:\n\n|$)/.exec(result)
    if (first && first[1].trim() === title.trim()) result = result.slice(first[0].length).trim()
  }
  return result
}

function newestNote(notes: ZoteroNoteRecord[]): ZoteroNoteRecord | null {
  return [...notes].sort((a, b) => Date.parse(b.dateModified || b.dateAdded) - Date.parse(a.dateModified || a.dateAdded))[0] ?? null
}

function nextState(input: {
  key: string
  parentKey: string
  version: number
  localBase: string
  remoteBase: string
  now: number
}): ZoteroNoteSyncState {
  return { ...input, syncedAt: input.now }
}

/** 纯三向决策：只有单边变化才自动传播；双边变化必须显式选择保留方向。 */
export function planZoteroNoteSync(input: {
  noteId: string
  title: string
  parentKey: string
  localContent: string
  remoteNotes: ZoteroNoteRecord[]
  previous?: ZoteroNoteSyncState
  references?: Record<string, ZoteroPdfReference>
  direction?: ZoteroNoteSyncDirection
  now?: number
}): ZoteroNoteSyncPlan {
  const direction = input.direction ?? 'auto'
  const now = input.now ?? Date.now()
  const previous = input.previous
  const marked = input.remoteNotes.find((note) => note.html.includes(`data-knowledge-graph-note="${input.noteId}"`))
  const remote = (previous ? input.remoteNotes.find((note) => note.key === previous.key) : null) ?? marked ?? (!previous ? newestNote(input.remoteNotes) : null)
  const parentKey = previous?.parentKey || input.parentKey
  const generated = markdownToZoteroNoteHtml({
    noteId: input.noteId,
    title: input.title,
    markdown: input.localContent,
    references: input.references,
  })
  const remoteMarkdown = remote ? zoteroNoteHtmlToMarkdown(remote.html, input.title) : ''
  const stateFor = (action: 'push' | 'create' | 'pull' | 'unchanged') => nextState({
    key: remote?.key ?? '',
    parentKey,
    version: remote?.version ?? 0,
    localBase: action === 'pull' ? remoteMarkdown : input.localContent,
    remoteBase: action === 'push' || action === 'create'
      ? zoteroNoteHtmlToMarkdown(generated.html, input.title)
      : remoteMarkdown,
    now,
  })
  const base: Omit<ZoteroNoteSyncPlan, 'action' | 'state' | 'message'> = {
    remote,
    html: generated.html,
    localContent: direction === 'remote' ? remoteMarkdown : input.localContent,
    missingReferences: generated.missingReferences,
  }
  if (!remote) {
    if (direction === 'remote') return { ...base, action: 'conflict', state: previous ?? stateFor('unchanged'), message: 'Zotero 里的关联笔记已不存在，不能用空内容覆盖本软件正文' }
    return { ...base, action: 'create', state: stateFor('create'), message: '将在 Zotero 条目下新建关联笔记' }
  }
  if (direction === 'local') {
    return input.localContent === remoteMarkdown
      ? { ...base, action: 'unchanged', state: stateFor('unchanged'), message: '两边内容已经一致' }
      : { ...base, action: 'push', state: stateFor('push'), message: '将用本软件正文更新 Zotero 笔记' }
  }
  if (direction === 'remote') {
    return input.localContent === remoteMarkdown
      ? { ...base, action: 'unchanged', state: stateFor('unchanged'), message: '两边内容已经一致' }
      : { ...base, action: 'pull', localContent: remoteMarkdown, state: stateFor('pull'), message: '将用 Zotero 笔记更新本软件正文' }
  }
  if (!previous) {
    if (input.localContent === remoteMarkdown) return { ...base, action: 'unchanged', state: stateFor('unchanged'), message: '已关联现有 Zotero 笔记' }
    if (!input.localContent.trim()) return { ...base, action: 'pull', localContent: remoteMarkdown, state: stateFor('pull'), message: '已读取现有 Zotero 笔记' }
    if (!remoteMarkdown.trim()) return { ...base, action: 'push', state: stateFor('push'), message: '已将本软件正文写入空白 Zotero 笔记' }
    return { ...base, action: 'conflict', state: stateFor('unchanged'), message: '首次关联时发现两边都有内容，请选择保留哪一边' }
  }
  const localChanged = input.localContent !== previous.localBase
  const remoteChanged = remoteMarkdown !== previous.remoteBase
  if (localChanged && remoteChanged && input.localContent !== remoteMarkdown) {
    return { ...base, action: 'conflict', state: previous, message: '本软件和 Zotero 自上次同步后都有修改，请选择保留哪一边' }
  }
  if (remoteChanged && input.localContent !== remoteMarkdown) {
    return { ...base, action: 'pull', localContent: remoteMarkdown, state: stateFor('pull'), message: 'Zotero 笔记已更新到本软件' }
  }
  if (localChanged && input.localContent !== remoteMarkdown) {
    return { ...base, action: 'push', state: stateFor('push'), message: '本软件正文已更新到 Zotero' }
  }
  return { ...base, action: 'unchanged', state: stateFor('unchanged'), message: '两边笔记已是最新' }
}
