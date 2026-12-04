import type { Note } from '@/types/note'
import { emptyLiterature } from '@/types/note'
import {
  appendResearchDraft,
  canContinueResearch,
  composeResearchContext,
  noteExcerpt,
  researchQueryTerms,
  researchRequestMessages,
  searchResearchNotes,
  type ResearchSource,
} from '@/lib/researchAssistant'
import { gatherResearchEvidence, readNoteResearchEvidence } from '@/lib/researchAssistantSources'
import { askResearchAssistant } from '@/lib/researchAssistantRuntime'
import { parseResearchConversation } from '@/lib/researchAssistantStore'
import { selectResearchPdfPages } from '@/lib/researchAssistantPdf'

let passed = 0
let failed = 0
function check(name: string, condition: boolean, detail?: unknown) {
  if (condition) { passed++; console.log(`  ✓ ${name}`) }
  else { failed++; console.log(`  ✗ ${name}${detail === undefined ? '' : `\n    ${JSON.stringify(detail)}`}`) }
}
function note(id: string, title: string, content: string): Note {
  return { id, title, content, type: 'literature', grade: '', tags: ['硅光'], createdAt: 1, updatedAt: 10, literature: { ...emptyLiterature(), year: 2024, authors: ['Zhang, San'], venue: 'Nature Photonics', doi: '10.1000/test', localPdf: `D:/fake/${id}.pdf` } }
}
const a = note('a', 'Silicon photonic modulator', '引言。实验采用载流子耗尽结构。结论：带宽为 40 GHz。')
const b = note('b', 'Quantum photodetector', '量子效率为 80%，没有调制器实验。')
const c = note('c', 'Unrelated paper', '完全不相关的正文。')

console.log('检索与上下文预算')
check('中文问题能去掉任务话术并保留技术词', researchQueryTerms('帮我比较这些文献的调制器方法').includes('调制器'), researchQueryTerms('帮我比较这些文献的调制器方法'))
check('标题命中优先于正文命中', searchResearchNotes([b, a, c], 'modulator')[0]?.note.id === 'a')
check('元数据参与本地检索', searchResearchNotes([c, b], 'Quantum')[0]?.note.id === 'b')
check('没有命中时不偷偷附整库', searchResearchNotes([a, b], 'no-such-term').length === 0)
check('指代上一轮资料的追问可以沿用来源', canContinueResearch('它们有什么区别') && !canContinueResearch('比较硅光和量子点'))
const excerpt = noteExcerpt(note('long', 'Long', '引言。' + '背景。'.repeat(100) + '结论：带宽为 40 GHz。' + '补充。'.repeat(100)), '带宽', 80)
check('长正文节选包含开头和问题附近内容', excerpt.text.includes('引言') && excerpt.text.includes('带宽') && excerpt.truncated)
const longSource: ResearchSource = { id: 'note:long', noteId: 'long', title: '长标题'.repeat(60), kind: 'note', locator: '正文', text: 'x'.repeat(2000), truncated: false }
const context = composeResearchContext([longSource], 1000)
check('上下文硬上限包含标题与标记', context.text.length <= 1000, context.text.length)
check('截断有可见警告', context.truncated && context.warnings.length > 0)
const messages = researchRequestMessages(Array.from({ length: 20 }, (_, i) => ({ role: 'user' as const, content: `旧问题${i}` })), '新问题', '[note:a] 资料')
check('历史裁剪且当前证据附在最后', messages.length === 13 && messages.at(-1)?.content.includes('[note:a] 资料'))
check('提示词不把未选资料伪装成已读', messages.at(-1)?.content.includes('没有出现在这里的资料不能假装读过') === true)

console.log('写入与对话存储')
const appended = appendResearchDraft(a, 'AI 回答', 10)
check('追加保留原文', appended.ok && appended.content.startsWith(a.content) && appended.content.endsWith('AI 回答\n'))
check('预览期间改动的版本被拒绝', !appendResearchDraft({ ...a, updatedAt: 11 }, 'AI 回答', 10).ok)
check('空草稿不会写入', !appendResearchDraft(a, ' ', 10).ok)
const stored = parseResearchConversation(JSON.stringify([{ id: 'm1', role: 'assistant', content: '回答', createdAt: 1, sources: [{ id: 'pdf:a', noteId: 'a', title: 'A', kind: 'pdf', locator: '第 1 页', text: '不应保存的原文' }] }]))
check('对话来源不保存 PDF 或笔记上下文副本', stored[0]?.sources?.[0]?.locator === '第 1 页' && !('text' in (stored[0]?.sources?.[0] ?? {})))
check('损坏的本机对话安全回退', parseResearchConversation('{bad').length === 0)

console.log('本地证据与模型运行时')
const storage = new Map<string, string>([['kg-vault-dir-v1', 'D:/fake/vault']])
const browserStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, value) },
  removeItem: (key: string) => { storage.delete(key) },
}
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: browserStorage })
Object.assign(globalThis, { window: { location: { search: '' }, localStorage: browserStorage } })
const calls: string[] = []
const files = new Map<string, unknown>([
  ['attachments/pdfref-a.annotations.json', { format: 'kaust-kg-pdf-annotations', version: 1, fileName: 'a.pdf', items: [{ id: 'local-1', page: 2, color: '#fff', anchor: { exact: '本地高亮', prefix: '', suffix: '' }, comment: '本地批注', createdAt: 1 }] }],
  ['attachments/pdfref-a.zotero.json', { format: 'kaust-kg-zotero-markup', version: 1, noteId: 'a', parentKeys: ['PARENT01'], attachmentKey: '', attachmentPath: '', attachments: [], annotations: [{ key: 'ANN00001', parentKey: 'PARENT01', attachmentKey: '', attachmentPath: '', type: 'highlight', text: 'Zotero 高亮', comment: '', color: '#ffd400', pageIndex: 4, pageLabel: '5', rects: [], status: 'ok', dateAdded: '', dateModified: '' }], notes: [{ key: 'NOTE0001', parentKey: 'PARENT01', html: '<p>子笔记</p><script>alert(1)</script>', dateAdded: '', dateModified: '' }], skipped: {}, syncedAt: 1 }],
])
Object.assign(window, {
  knowledgeGraphDesktop: {
    isElectron: true,
    readAttachment: async (_dir: string, rel: string) => {
      calls.push(`readAttachment:${rel}`)
      const value = files.get(rel)
      return value ? new TextEncoder().encode(JSON.stringify(value)) : null
    },
    writeAttachment: async () => { calls.push('writeAttachment'); throw new Error('测试不允许写盘') },
    readZoteroMarkup: async () => { calls.push('readZoteroMarkup'); throw new Error('不允许自动同步') },
    readZoteroPdf: async () => { calls.push('readZoteroPdf'); throw new Error('不允许下载 PDF') },
    downloadPdf: async () => { calls.push('downloadPdf'); throw new Error('不允许下载 PDF') },
  },
})
const evidence = await readNoteResearchEvidence(a, { includeMarkup: true, includePdf: false, query: '带宽' })
check('笔记包含书目字段', evidence.sources[0]?.text.includes('10.1000/test') && evidence.sources[0]?.text.includes('Zhang, San'))
check('同时读取本地标注和已同步 Zotero 副本', evidence.sources.some((source) => source.text.includes('本地高亮')) && evidence.sources.some((source) => source.text.includes('Zotero 高亮')), evidence)
check('Zotero HTML 转纯文本且去脚本', evidence.sources.some((source) => source.text.includes('子笔记')) && !evidence.sources.some((source) => source.text.includes('alert(1)')))
check('证据读取不会自动同步或下载', !calls.some((call) => ['readZoteroMarkup', 'readZoteroPdf', 'downloadPdf'].includes(call)), calls)
calls.length = 0
await readNoteResearchEvidence(a, { includeMarkup: false, includePdf: false, query: '带宽' })
check('关闭标注后完全不读 sidecar', calls.length === 0, calls)

let modelPayload: { messages: { role: string; content: string }[] } | null = null
const answer = await askResearchAssistant({
  notes: [a], question: '带宽多少', history: [{ role: 'user', content: '前文' }, { role: 'assistant', content: '前答' }],
  includeMarkup: true, includePdf: true, provider: 'kimi',
  readPdf: async () => ({ text: '【PDF 第 6 页】40 GHz', locator: '第 6 页 / 共 11 页', truncated: true }),
  complete: async (payload) => { modelPayload = payload; return { ok: true, text: '依据 [[Silicon photonic modulator]]，带宽为 40 GHz。', model: 'synthetic-model' } },
})
check('真实运行时把 PDF 证据送入模型', modelPayload?.messages.at(-1)?.content.includes('40 GHz') === true)
check('运行时保留多轮对话', modelPayload?.messages[0]?.content === '前文' && modelPayload?.messages[1]?.content === '前答')
check('回答附实际来源与页码', answer.context.sources.some((source) => source.kind === 'pdf' && source.locator.includes('第 6 页')))
check('回答附模型名', answer.model === 'synthetic-model')
const multi = await gatherResearchEvidence([a, b], { includeMarkup: false, includePdf: true, query: '比较', readPdf: async () => { throw new Error('不应读多份 PDF') } })
check('多篇比较不擅自读多份 PDF', multi.warnings.filter((warning) => warning.includes('一次只读取一篇')).length === 1)
let called = false
const failedRead = await askResearchAssistant({ notes: [a], question: '问题', history: [], includeMarkup: false, includePdf: true, provider: 'kimi', readPdf: async () => { throw new Error('模拟扫描件') }, complete: async () => { called = true; return { ok: true, text: '只用笔记回答' } } })
check('PDF 失败时明确降级而不是中断笔记问答', called && failedRead.context.warnings.some((warning) => warning.includes('模拟扫描件')))
let blocked = true
await askResearchAssistant({ notes: [], question: '问题', history: [], includeMarkup: false, includePdf: false, provider: 'kimi', complete: async () => { blocked = false; return { ok: true, text: '' } } }).catch(() => {})
check('没有选中资料时不调用模型', blocked)
await checkAsync('模型错误原样上抛', async () => {
  try {
    await askResearchAssistant({ notes: [a], question: '问题', history: [], includeMarkup: false, includePdf: false, provider: 'kimi', complete: async () => ({ ok: false, error: '模拟网关失败' }) })
    return false
  } catch (error) { return error instanceof Error && error.message === '模拟网关失败' }
})
async function checkAsync(name: string, run: () => Promise<boolean>) { check(name, await run()) }

console.log('PDF 相关页选择')
const pages = [{ page: 1, text: 'Abstract and introduction' }, { page: 2, text: 'Experimental setup' }, { page: 5, text: 'Quantum efficiency reaches 80 percent' }, { page: 8, text: 'Conclusion' }]
const selected = selectResearchPdfPages(pages, 11, 'quantum efficiency')
check('按问题命中相关 PDF 页', selected.text.includes('80 percent') && selected.locator.includes('第 1、2、5'))
check('没有声称读了完整 PDF', selected.truncated && selected.locator.includes('共 11 页'))
check('显式页码会强制包含该页', selectResearchPdfPages(pages, 11, '第 8 页讲了什么').text.includes('Conclusion'))
check('PDF 文字预算受控', selectResearchPdfPages([{ page: 1, text: 'x'.repeat(2000) }], 1, 'x', 500).text.length <= 500)

console.log(`\n研究助手：${passed}/${passed + failed} 通过`)
if (failed) process.exitCode = 1
