import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ResearchAssistantPanel } from '@/components/ResearchAssistantPanel'
import { appendResearchDraft } from '@/lib/researchAssistant'
import { emptyLiterature, type Note } from '@/types/note'

function makePdf(pageTexts: string[]): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageTexts.map((_, index) => `${4 + index} 0 R`).join(' ')}] /Count ${pageTexts.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pageTexts.flatMap((text, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${4 + pageTexts.length + index} 0 R >>`,
    ]),
    ...pageTexts.map((text) => {
      const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`
      return `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    }),
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(pdf)
}

const initial: Note[] = [
  { id: 'a', title: 'Synthetic silicon paper', type: 'literature', grade: '', tags: [], content: '原始笔记：实验结构。', createdAt: 1, updatedAt: 10, literature: { ...emptyLiterature(), localPdf: 'D:/fake/synthetic.pdf' } },
  { id: 'b', title: 'Quantum detector comparison', type: 'literature', grade: '', tags: [], content: '检索命中的量子探测正文。', createdAt: 1, updatedAt: 10, literature: emptyLiterature() },
]
const pdf = makePdf(['Silicon photonic modulator abstract', 'Quantum efficiency reaches 80 percent'])
const requests: { messages: { role: string; content: string }[] }[] = []
const calls: string[] = []
const applied: { id: string; text: string; expected: number }[] = []
window.knowledgeGraphDesktop = {
  isElectron: true,
  aiStatus: async () => ({ configured: true, baseUrl: 'http://fake.invalid', model: 'synthetic-reasoner', keyPreview: 'fake' }),
  aiComplete: async (payload) => {
    requests.push(payload)
    return { ok: true, text: '根据 [[Synthetic silicon paper]]，量子效率为 80%。', model: 'synthetic-reasoner', usage: null }
  },
  readExternalPdf: async () => { calls.push('readExternalPdf'); return { data: new Uint8Array(pdf), name: 'synthetic.pdf', path: 'D:/fake/synthetic.pdf' } },
  readAttachment: async () => null,
  writeAttachment: async () => { calls.push('writeAttachment'); throw new Error('不允许写入') },
  readZoteroMarkup: async () => { calls.push('readZoteroMarkup'); throw new Error('不允许自动同步') },
  readZoteroPdf: async () => { calls.push('readZoteroPdf'); throw new Error('不允许下载') },
  downloadPdf: async () => { calls.push('downloadPdf'); throw new Error('不允许下载') },
} as unknown as NonNullable<typeof window.knowledgeGraphDesktop>
localStorage.setItem('kg-vault-dir-v1', 'D:/fake/vault')

function Fixture() {
  const [notes, setNotes] = useState(initial)
  return <><div className="fixed inset-0" style={{ zIndex: 80 }} data-testid="fake-pdf-overlay" /><ResearchAssistantPanel open elevated onClose={() => {}} notes={notes} activeNote={notes[0]} readOnlyIds={new Set()} onOpenNote={() => {}}
    onAppend={(id, text, expected) => {
      const target = notes.find((note) => note.id === id)
      if (!target) return { ok: false, error: '不存在' }
      const result = appendResearchDraft(target, text, expected)
      if (!result.ok) return result
      applied.push({ id, text: result.content, expected })
      setNotes(notes.map((note) => note.id === id ? { ...note, content: result.content, updatedAt: note.updatedAt + 1, aiGenerated: true } : note))
      return { ok: true }
    }} /></>
}
createRoot(document.getElementById('root')!).render(<Fixture />)

const lines: string[] = []
const check = (name: string, condition: boolean, detail: unknown = '') => lines.push(`${condition ? 'PASS' : 'FAIL'} ${name}${condition || !detail ? '' : ` — ${JSON.stringify(detail)}`}`)
const tick = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)
const qa = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)]
const byText = (selector: string, text: string) => qa(selector).find((element) => element.textContent?.includes(text))
const click = (element: Element | null | undefined) => { if (!element) throw new Error('要点击的元素不存在'); (element as HTMLElement).click() }
async function until(test: () => boolean) {
  for (let index = 0; index < 160; index++) { if (test()) return true; await tick() }
  return test()
}
function typeInto(element: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

async function probe() {
  await tick(500)
  check('模型状态与空对话就绪', Boolean(q('[data-testid="research-assistant"]')) && Boolean(byText('button', 'Kimi')))
  check('助手层级高于 PDF 全屏工作台', Number(getComputedStyle(q('[data-testid="research-assistant"]')!).zIndex) > Number(getComputedStyle(q('[data-testid="fake-pdf-overlay"]')!).zIndex))
  typeInto(q<HTMLTextAreaElement>('textarea[aria-label="向研究助手提问"]')!, 'quantum efficiency')
  click(q('[aria-label="读取本地 PDF"]'))
  await tick()
  check('PDF 开关在发送前生效', q('[aria-label="读取本地 PDF"]')?.getAttribute('aria-checked') === 'true', q('[aria-label="读取本地 PDF"]')?.outerHTML)
  click(q('[aria-label="发送研究问题"]'))
  check('真实 PDF.js 完成读取和问答', await until(() => requests.length === 1), document.body.textContent)
  const prompt = requests[0]?.messages.at(-1)?.content ?? ''
  check('实际提取 PDF 相关页与页码', prompt.includes('Quantum efficiency reaches 80 percent') && prompt.includes('PDF 第 2 页'), prompt.slice(-1800))
  check('未选资料没有进入模型上下文', !prompt.includes('检索命中的量子探测正文'))
  check('只读本地 PDF，不同步不下载不写附件', calls.filter((call) => call !== 'readExternalPdf').length === 0, calls)
  check('来源在回答中可见', Boolean(byText('[data-testid="assistant-messages"]', 'PDF 原文')))
  check('对话不持久化 PDF 原文副本', !Object.values(localStorage).join('').includes('Quantum efficiency reaches 80 percent'))

  click(byText('button', '保存到笔记'))
  await tick()
  check('保存先显示可编辑预览', Boolean(q('[data-testid="assistant-save-preview"] textarea')) && applied.length === 0)
  check('保存预览层级高于助手', Number(getComputedStyle(q('[data-testid="assistant-save-preview"]')!).zIndex) > Number(getComputedStyle(q('[data-testid="research-assistant"]')!).zIndex))
  click(byText('button', '确认追加'))
  await tick()
  check('确认后追加且保留原始笔记', applied.length === 1 && applied[0]?.text.startsWith('原始笔记：实验结构。') && applied[0]?.text.includes('量子效率为 80%'), applied)
  check('写入使用预览时的版本号', applied[0]?.expected === 10)

  click(q('[aria-label="研究范围"]'))
  await tick()
  click(byText('[role="option"]', '检索整个笔记库'))
  await tick()
  check('全库模式不批量读 PDF', q<HTMLButtonElement>('[aria-label="读取本地 PDF"]')?.disabled === true)
  typeInto(q<HTMLTextAreaElement>('textarea[aria-label="向研究助手提问"]')!, 'quantum')
  check('发送前可见检索预览', Boolean(byText('[data-testid="research-assistant"]', '检索预览')))
  click(q('[aria-label="发送研究问题"]'))
  check('全库检索问答完成', await until(() => requests.length === 2))
  const libraryPrompt = requests[1]?.messages.at(-1)?.content ?? ''
  check('只发送命中的文献', libraryPrompt.includes('Quantum detector comparison') && !libraryPrompt.includes('原始笔记：实验结构'), libraryPrompt)
  typeInto(q<HTMLTextAreaElement>('textarea[aria-label="向研究助手提问"]')!, '它们有什么区别')
  check('简短追问沿用上一轮资料', Boolean(byText('[data-testid="research-assistant"]', '沿用上一轮')))
  click(q('[aria-label="发送研究问题"]'))
  check('追问完成', await until(() => requests.length === 3))
  check('追问仍使用命中的资料', requests[2]?.messages.at(-1)?.content.includes('检索命中的量子探测正文') === true)
}

void probe().catch((error) => check('探针执行异常', false, error instanceof Error ? error.stack : String(error))).finally(() => {
  const report = document.createElement('pre')
  report.id = 'report'
  report.textContent = [...lines, `PROBE_TOTAL=${lines.length} PROBE_FAIL=${lines.filter((line) => line.startsWith('FAIL')).length}`].join('\n')
  document.body.appendChild(report)
})
