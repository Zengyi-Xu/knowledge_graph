import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PdfReadingWorkspace } from '@/components/PdfReadingWorkspace'
import { emptyLiterature, type Note } from '@/types/note'

function makePdf(text: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((object, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(pdf)
}

const sourceText = 'Quantum efficiency reaches eighty percent'
const pdf = makePdf(sourceText)
const files = new Map<string, Uint8Array>()
const writes: { rel: string; at: number; json?: { items?: { anchor?: { exact?: string }; color?: string }[] } }[] = []
const noteChanges: string[] = []
let clipboard = ''
let nativeClipboardWrites = 0
let browserClipboardWrites = 0
let clipboardRtf = ''
Object.assign(window, { __kgSystemClipboardDescriptor: Object.getOwnPropertyDescriptor(navigator, 'clipboard') })
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: { writeText: async (text: string) => { clipboard = text; browserClipboardWrites++ } },
})
window.knowledgeGraphDesktop = {
  isElectron: true,
  writeClipboardRtf: async (rtf: string, text: string) => { clipboardRtf = rtf; clipboard = text; nativeClipboardWrites++; return { error: null } },
  readExternalPdf: async () => ({ data: new Uint8Array(pdf), name: 'synthetic.pdf', path: 'D:/fake/synthetic.pdf' }),
  readAttachment: async (_dir: string, rel: string) => {
    const data = files.get(rel)
    return data ? new Uint8Array(data) : null
  },
  writeAttachment: async (_dir: string, rel: string, data: Uint8Array) => {
    files.set(rel, new Uint8Array(data))
    let json: { items?: { anchor?: { exact?: string }; color?: string }[] } | undefined
    if (rel.endsWith('.json')) {
      try { json = JSON.parse(new TextDecoder().decode(data)) } catch { /* 非 JSON 测试数据 */ }
    }
    writes.push({ rel, at: Date.now(), json })
    return { name: rel }
  },
  readZoteroMarkup: async () => null,
  listAttachments: async () => [],
} as unknown as NonNullable<typeof window.knowledgeGraphDesktop>
localStorage.setItem('kg-vault-dir-v1', 'D:/fake/vault')

const initialNote: Note = {
  id: 'paper', title: 'Synthetic paper', type: 'literature', grade: '', tags: [], content: '原始笔记',
  createdAt: 1, updatedAt: 1, literature: { ...emptyLiterature(), localPdf: 'D:/fake/synthetic.pdf' },
}

function Fixture() {
  const [open, setOpen] = useState(true)
  const [note, setNote] = useState(initialNote)
  if (!open) return <button id="reopen" onClick={() => setOpen(true)}>重新打开</button>
  return <PdfReadingWorkspace note={note} notes={[note]} onChange={(patch) => {
    if (patch.content !== undefined) noteChanges.push(patch.content)
    setNote((current) => ({ ...current, ...patch }))
  }} onClose={() => setOpen(false)} onOpenNote={() => {}} onCreateNote={() => {}} />
}
createRoot(document.getElementById('root')!).render(<Fixture />)

const lines: string[] = []
const check = (name: string, condition: boolean, detail: unknown = '') => lines.push(`${condition ? 'PASS' : 'FAIL'} ${name}${condition || !detail ? '' : ` — ${JSON.stringify(detail)}`}`)
const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)
const qa = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)]
const click = (element: Element | null | undefined) => { if (!element) throw new Error('要点击的元素不存在'); (element as HTMLElement).click() }
async function until(test: () => boolean) {
  for (let index = 0; index < 160; index++) { if (test()) return true; await tick() }
  return test()
}
function latestJson(relPart: string) {
  return [...writes].reverse().find((entry) => entry.rel.includes(relPart))?.json
}
function selectText(target: string) {
  const span = qa<HTMLSpanElement>('.textLayer span').find((element) => element.textContent?.includes(target))
  const node = span?.firstChild
  if (!span || !node) throw new Error(`找不到 PDF 文本：${target}; ${qa('.textLayer').map((x) => x.textContent).join('')}`)
  const offset = span.textContent!.indexOf(target)
  const range = document.createRange()
  range.setStart(node, offset)
  range.setEnd(node, offset + target.length)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
  span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
}

async function probe() {
  check('PDF 与引用区加载完成', await until(() => q('.textLayer')?.textContent?.includes(sourceText) === true && Boolean(q('[aria-label="PDF 引用区"]'))), document.body.innerText.slice(-1000))
  check('工作台不显示 AI 助手', !document.body.innerText.includes('研究助手') && !document.body.innerText.includes('AI 统筹'))
  check('引用区默认折叠', q('[aria-label="切换引用区"]')?.getAttribute('aria-expanded') === 'false' && qa('[data-testid="pdf-quote"]').length === 0)
  click(q('[aria-label="切换引用区"]'))
  check('引用区可手动展开', await until(() => q('[aria-label="切换引用区"]')?.getAttribute('aria-expanded') === 'true'))
  check('每次打开默认关闭划词高亮', q('[aria-label="划词高亮"]')?.getAttribute('aria-pressed') === 'false')
  click(q('[aria-label="划词高亮"]'))
  check('可从工具栏手动开启高亮', await until(() => q('[aria-label="划词高亮"]')?.getAttribute('aria-pressed') === 'true'))
  click(q('[aria-label="蓝色高亮"]'))
  check('工具栏选择蓝色', await until(() => q('[aria-label="蓝色高亮"]')?.getAttribute('aria-pressed') === 'true'))
  selectText('Quantum efficiency')
  check('选中后立即进入引用区', await until(() => qa('[data-testid="pdf-quote"]').length === 1), document.body.innerText.slice(-800))
  check('选中后立即生成蓝色高亮', await until(() => Boolean(q('svg path[fill="#90caf9"]'))))
  check('不再弹选区色板', !document.body.innerText.includes('链接到笔记'))
  await until(() => latestJson('.annotations.json')?.items?.length === 1)
  const annotation = latestJson('.annotations.json')?.items?.[0]
  check('高亮保存颜色、原文与页码', annotation?.color === '#90caf9' && annotation?.anchor?.exact === 'Quantum efficiency', annotation)
  check('划词不会自动改写笔记正文', noteChanges.length === 0, noteChanges)

  click(q('[aria-label="复制第 1 页引用"]'))
  check('单条引用可复制', await until(() => clipboard === 'Quantum efficiency'), clipboard)
  check('桌面与本机网页端优先使用原生剪贴板', nativeClipboardWrites === 1 && browserClipboardWrites === 0 && clipboardRtf.includes('Quantum efficiency'), { nativeClipboardWrites, browserClipboardWrites, clipboardRtf })
  const editor = q<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
  if (!editor) throw new Error('没有笔记正文输入框')
  const nativeInput = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  nativeInput.call(editor, `${editor.value}\n\n${clipboard}`)
  editor.dispatchEvent(new Event('input', { bubbles: true }))
  check('引用可粘贴到笔记区', await until(() => noteChanges.at(-1)?.includes('Quantum efficiency') === true), noteChanges)

  click(q('[aria-label="划词高亮"]'))
  check('高亮模式可关闭', await until(() => q('[aria-label="划词高亮"]')?.getAttribute('aria-pressed') === 'false'))
  selectText('eighty percent')
  check('关闭高亮后仍记录引用', await until(() => qa('[data-testid="pdf-quote"]').length === 2), document.body.innerText.slice(-800))
  check('普通划选保留系统选区', window.getSelection()?.toString() === 'eighty percent', window.getSelection()?.toString())
  await tick(450)
  check('关闭高亮不会新增标注', latestJson('.annotations.json')?.items?.length === 1, latestJson('.annotations.json'))
  check('两条引用都保留', qa('[data-testid="pdf-quote"]').some((item) => item.textContent?.includes('Quantum efficiency')) && qa('[data-testid="pdf-quote"]').some((item) => item.textContent?.includes('eighty percent')))
  window.knowledgeGraphDesktop!.writeClipboardRtf = async () => { nativeClipboardWrites++; return { error: '模拟原生通道不可用' } }
  click(q('[aria-label="复制全部引用"]'))
  check('复制全部包含两条原文', await until(() => clipboard.includes('eighty percent') && clipboard.includes('Quantum efficiency')), clipboard)
  check('原生失败时回退浏览器剪贴板', browserClipboardWrites === 1 && nativeClipboardWrites === 2, { nativeClipboardWrites, browserClipboardWrites })

  click(q('[aria-label="切换引用区"]'))
  check('引用区可再次折叠', await until(() => q('[aria-label="切换引用区"]')?.getAttribute('aria-expanded') === 'false'))
  selectText('reaches')
  check('引用区折叠时划选仍保存并更新计数', await until(() => q('[aria-label="切换引用区"]')?.textContent?.includes('引用区 3') === true))
  click(q('[aria-label="划词高亮"]'))
  check('可以再次手动开启高亮', await until(() => q('[aria-label="划词高亮"]')?.getAttribute('aria-pressed') === 'true'))
  await tick(30)
  const writesBeforeClose = writes.filter((entry) => entry.rel.includes('.quotes.json')).length
  const closedAt = Date.now()
  click(q('[title="返回（Esc）"]'))
  check('关闭时冲刷未落盘引用', await until(() => writes.filter((entry) => entry.rel.includes('.quotes.json')).length > writesBeforeClose && latestJson('.quotes.json')?.items?.length === 3), writes)
  const closeWrite = writes.filter((entry) => entry.rel.includes('.quotes.json'))[writesBeforeClose]
  check('关闭保存不等待防抖', closeWrite?.at >= closedAt && closeWrite.at - closedAt < 300, closeWrite)
  check('引用与高亮分文件保存', files.has('attachments/pdfref-paper.quotes.json') && files.has('attachments/pdfref-paper.annotations.json'), [...files.keys()])

  click(q('#reopen'))
  check('重开后引用区仍默认折叠且计数保留', await until(() => q('[aria-label="切换引用区"]')?.getAttribute('aria-expanded') === 'false' && q('[aria-label="切换引用区"]')?.textContent?.includes('引用区 3') === true))
  click(q('[aria-label="切换引用区"]'))
  check('展开后恢复全部引用', await until(() => qa('[data-testid="pdf-quote"]').length === 3), document.body.innerText.slice(-800))
  check('重开后高亮仍关闭、颜色保留', q('[aria-label="划词高亮"]')?.getAttribute('aria-pressed') === 'false' && q('[aria-label="蓝色高亮"]')?.getAttribute('aria-pressed') === 'true')
  check('重开后恢复已有高亮', await until(() => Boolean(q('svg path[fill="#90caf9"]'))))

  let legacyCopied = ''
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('模拟浏览器拒绝') } } })
  const execDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand')
  Object.defineProperty(document, 'execCommand', { configurable: true, value: () => {
    legacyCopied = document.activeElement instanceof HTMLTextAreaElement ? document.activeElement.value : ''
    return true
  } })
  click(q('[aria-label="复制第 1 页引用"]'))
  check('原生与浏览器均失败时使用旧式文本复制', await until(() => legacyCopied === 'reaches'), legacyCopied)
  if (execDescriptor) Object.defineProperty(document, 'execCommand', execDescriptor)
  else Reflect.deleteProperty(document, 'execCommand')
}

void probe().catch((error) => lines.push(`FAIL 未捕获异常 — ${error?.stack ?? error}`)).finally(() => {
  const report = document.createElement('pre')
  report.id = 'report'
  report.textContent = `${lines.join('\n')}\nPROBE_TOTAL=${lines.length} PROBE_FAIL=${lines.filter((line) => line.startsWith('FAIL')).length}`
  document.body.appendChild(report)
})
