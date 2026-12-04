import assert from 'node:assert/strict'
import { emptyLiterature, type Note } from '@/types/note'
import type { PdfAnnotation, ZoteroMarkupFile } from '@/lib/attachments'
import type { ZoteroNoteRecord } from '@/lib/zoteroMarkup'
import {
  collectZoteroPdfReferences,
  markdownToZoteroNoteHtml,
  planZoteroNoteSync,
  zoteroNoteHtmlToMarkdown,
  zoteroOpenPdfHref,
} from '@/lib/zoteroNoteSync'
import { syncZoteroNote } from '@/hooks/useZoteroNoteSync'

let checks = 0
function check(name: string, ok: boolean, detail = ''): void {
  assert.ok(ok, detail ? `${name} — ${detail}` : name)
  checks++
  console.log('✓ ' + name)
}

const noteId = 'lit-1'
const title = '测试文献'
const parentKey = 'PARENT01'
const reference = { 'zotero-ANNKEY01': { attachmentKey: 'ATTACH01', page: 12, annotationKey: 'ANNKEY01' } }
const remote = (html: string, patch: Partial<ZoteroNoteRecord> = {}): ZoteroNoteRecord => ({
  key: 'NOTEKEY1', parentKey, html, version: 7,
  dateAdded: '2026-01-01T00:00:00Z', dateModified: '2026-01-02T00:00:00Z', ...patch,
})
const input = (localContent: string, remoteNotes: ZoteroNoteRecord[] = []) => ({
  noteId, title, parentKey, localContent, remoteNotes, now: 1000,
})

// ---- Markdown / HTML 与 PDF 深链 ----
const markdown = '# 小节\n\n**重点**与 <raw>\n\n> 摘录\n>\n> [↗ PDF 第 12 页](#pdfref-zotero-ANNKEY01)\n\n- 一项'
const converted = markdownToZoteroNoteHtml({ noteId, title, markdown, references: reference })
check('PDF 引用变成 Zotero open-pdf 深链', converted.html.includes('zotero://open-pdf/library/items/ATTACH01?page=12&amp;annotation=ANNKEY01'))
check('链接带准确页码和标注 key', zoteroOpenPdfHref(reference['zotero-ANNKEY01']) === 'zotero://open-pdf/library/items/ATTACH01?page=12&annotation=ANNKEY01')
check('Markdown 标题、加粗、列表与引用进入笔记 HTML', converted.html.includes('<h1>小节</h1>') && converted.html.includes('<strong>重点</strong>') && converted.html.includes('<blockquote>') && converted.html.includes('<li>一项</li>'))
check('原始 HTML 与特殊字符被转义', converted.html.includes('&lt;raw&gt;') && !converted.html.includes('<raw>'))
check('笔记带稳定关联标记', converted.html.includes(`data-knowledge-graph-note="${noteId}"`))
const roundtrip = zoteroNoteHtmlToMarkdown(converted.html, title)
check('生成 HTML 可还原 Markdown 结构', roundtrip.includes('# 小节') && roundtrip.includes('**重点**与 <raw>') && roundtrip.includes('- 一项'), JSON.stringify(roundtrip))
check('Zotero 标注深链还原为应用内 pdfref', roundtrip.includes('[↗ PDF 第 12 页](#pdfref-zotero-ANNKEY01)'))
check('自动加上的文献标题不会重复进入正文', !roundtrip.startsWith(`# ${title}`))

const missing = markdownToZoteroNoteHtml({ noteId, title, markdown: '[PDF](#pdfref-unknown)', references: {} })
check('无法映射的 PDF 引用不输出坏链接且明确计数', !missing.html.includes('#pdfref') && missing.missingReferences.join(',') === 'unknown')
const unsafe = markdownToZoteroNoteHtml({ noteId, title, markdown: '<script>alert(1)</script>\n\n[x](javascript:alert(1))' })
check('脚本和 javascript 链接不会写进 Zotero', !unsafe.html.includes('<script>') && !unsafe.html.includes('javascript:'))
const citation = zoteroNoteHtmlToMarkdown('<div class="zotero-note"><p>(<span class="citation-item"><a href="zotero://open-pdf/library/items/ATTACH01?page=3&amp;annotation=ANNKEY02">p. 3</a></span>)</p></div>')
check('Zotero 原生 citation-item 里的链接也可回跳', citation.includes('[p. 3](#pdfref-zotero-ANNKEY02)'))
const pageOnly = zoteroNoteHtmlToMarkdown('<p><a href="zotero://open-pdf/library/items/ATTACH01?page=4">第 4 页</a></p>')
check('只有页码的 Zotero 链接保持原链接', pageOnly.includes('zotero://open-pdf/library/items/ATTACH01?page=4'))

const localAnnotations: PdfAnnotation[] = [
  { id: 'local-pushed', page: 5, color: '#ffd400', anchor: { exact: 'a', prefix: '', suffix: '' }, comment: '', createdAt: 1, zotero: { key: 'ANNKEY03', attachmentKey: 'ATTACH02', syncedAt: 1 } },
  { id: 'local-page', page: 6, color: '#ffd400', anchor: { exact: 'b', prefix: '', suffix: '' }, comment: '', createdAt: 1 },
]
const markup = {
  attachmentKey: 'ATTACH01', attachments: [],
  annotations: [{ key: 'ANNKEY01', parentKey, attachmentKey: 'ATTACH01', attachmentPath: '', type: 'highlight' as const, text: 'x', comment: '', color: '', pageIndex: 11, pageLabel: '12', rects: [], status: 'ok' as const, dateAdded: '', dateModified: '' }],
} as ZoteroMarkupFile
const references = collectZoteroPdfReferences(localAnnotations, markup)
check('本地已回写标注精确链接到 Zotero 标注', references['local-pushed'].annotationKey === 'ANNKEY03' && references['local-pushed'].attachmentKey === 'ATTACH02')
check('未回写标注至少链接到对应 PDF 页', references['local-page'].attachmentKey === 'ATTACH01' && references['local-page'].page === 6 && !references['local-page'].annotationKey)
check('Zotero 只读标注也能生成精确链接', references['zotero-ANNKEY01'].page === 12)

// ---- 首次关联与三向同步 ----
const remoteText = remote('<div class="zotero-note"><p>Zotero 内容</p></div>')
check('本软件为空时拉取现有条目笔记', planZoteroNoteSync(input('', [remoteText])).action === 'pull')
check('Zotero 笔记为空时推送本软件正文', planZoteroNoteSync(input('本地内容', [remote('')])).action === 'push')
const firstConflict = planZoteroNoteSync(input('本地内容', [remoteText]))
check('首次两边都有内容时不自动覆盖', firstConflict.action === 'conflict')
check('首次冲突可显式保留本软件', planZoteroNoteSync({ ...input('本地内容', [remoteText]), direction: 'local' }).action === 'push')
const firstPull = planZoteroNoteSync({ ...input('本地内容', [remoteText]), direction: 'remote' })
check('首次冲突可显式保留 Zotero', firstPull.action === 'pull' && firstPull.localContent === 'Zotero 内容')
check('没有条目笔记时创建关联笔记', planZoteroNoteSync(input('本地内容')).action === 'create')
check('多条现有笔记选择最近修改的一条', planZoteroNoteSync(input('', [remoteText, remote('<p>新笔记</p>', { key: 'NOTEKEY2', dateModified: '2026-02-01T00:00:00Z' })])).remote?.key === 'NOTEKEY2')

const initial = planZoteroNoteSync(input('原始内容'))
const linkedRemote = remote(initial.html, { key: 'NOTEKEY9', version: 8 })
const linkedState = { ...initial.state, key: 'NOTEKEY9', version: 8 }
check('建立关联后重复同步不变', planZoteroNoteSync({ ...input('原始内容', [linkedRemote]), previous: linkedState }).action === 'unchanged')
check('只有本软件变化时推送', planZoteroNoteSync({ ...input('本地修改', [linkedRemote]), previous: linkedState }).action === 'push')
const remoteChanged = remote('<h1>测试文献</h1><p>Zotero 修改</p>', { key: 'NOTEKEY9', version: 9 })
const pulled = planZoteroNoteSync({ ...input('原始内容', [remoteChanged]), previous: linkedState })
check('只有 Zotero 变化时拉取', pulled.action === 'pull' && pulled.localContent === 'Zotero 修改')
check('两边同时变化时冲突而不是覆盖', planZoteroNoteSync({ ...input('本地修改', [remoteChanged]), previous: linkedState }).action === 'conflict')
check('Zotero 关联笔记被删时可重新创建，不用空内容覆盖本地', planZoteroNoteSync({ ...input('本地修改', []), previous: linkedState }).action === 'create')
check('按关联标记找回已有笔记', planZoteroNoteSync(input('', [remote(initial.html, { key: 'NOTEKEY8' })])).remote?.key === 'NOTEKEY8')

// ---- 核心编排：假本地 API + 假附件存储，不触真实 Zotero/vault ----
void (async () => {
  const saved = new Map<string, Uint8Array>()
  const settings = new Map([['kg-vault-dir-v1', 'D:/fake/vault']])
  let remoteNotes = [remoteText]
  let writeCount = 0
  let patched: Partial<Note> | null = null
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => settings.get(key) ?? null, setItem: (key: string, value: string) => settings.set(key, String(value)) },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { search: '' },
      knowledgeGraphDesktop: {
        isElectron: true,
        readAttachment: async (_dir: string, rel: string) => saved.get(rel) ?? null,
        writeAttachment: async (_dir: string, rel: string, data: Uint8Array) => { saved.set(rel, new Uint8Array(data)) },
        zoteroLocalApi: async (request: { action: string; noteKey?: string; html?: string }) => {
          if (request.action === 'read-notes') return { action: 'read-notes', ok: true, parentKey, notes: remoteNotes }
          if (request.action === 'status') return { action: 'status', available: true, writeSupported: true, serverId: 'S', version: '3', error: '' }
          if (request.action === 'write-note') {
            writeCount++
            remoteNotes = [remote(request.html ?? '', { key: request.noteKey || 'NOTEKEY1', version: 8 })]
            return { action: 'write-note', ok: true, saved: [{ index: 0, id: '', key: request.noteKey || 'NOTEKEY1', version: 8 }], failed: [] }
          }
          throw new Error(`unexpected ${request.action}`)
        },
      },
    },
  })
  const literature: Note = {
    id: noteId, title, type: 'literature', grade: '', tags: [], content: '', createdAt: 1, updatedAt: 1,
    literature: { ...emptyLiterature(), zoteroKey: parentKey, zoteroKeys: [parentKey] },
  }
  const pulledOutcome = await syncZoteroNote({ note: literature, storeId: 'store-1', file: null, onChange: (patch) => { patched = patch } })
  check('端到端首次同步把 Zotero 笔记写回当前正文', pulledOutcome.action === 'pull' && patched?.content === 'Zotero 内容')
  check('拉取只写 sidecar，不调用 Zotero 写接口', writeCount === 0 && saved.has('attachments/store-1.zotero.json'))
  const localEdit = { ...literature, content: '本地新增内容' }
  const pushedOutcome = await syncZoteroNote({ note: localEdit, storeId: 'store-1', file: pulledOutcome.file, onChange: (patch) => { patched = patch } })
  check('后续本地修改通过同一关联 key 更新 Zotero', pushedOutcome.action === 'push' && writeCount === 1 && remoteNotes[0].html.includes('本地新增内容'))
  check('推送后保存双向快照与对象版本', pushedOutcome.file?.noteSync?.key === 'NOTEKEY1' && pushedOutcome.file.noteSync.version === 8)

  console.log(`\nZotero 笔记双向同步：${checks}/${checks} 通过`)
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
