import '@/lib/mapUpsert'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import type { Note } from '@/types/note'
import { loadPdfSourceCached, pdfSourceKey, preferredPdfSource } from '@/lib/pdfSource'
import { researchQueryTerms } from '@/lib/researchAssistant'

GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfPageText {
  page: number
  text: string
}

interface PdfTextCache {
  pages: PdfPageText[]
  totalPages: number
  fullyRead: boolean
}

const textCache = new Map<string, PdfTextCache>()
const MAX_SCAN_PAGES = 160

export function selectResearchPdfPages(pages: PdfPageText[], totalPages: number, query: string, maxChars = 40_000): { text: string; locator: string; truncated: boolean } {
  if (!pages.length) throw new Error('PDF 没有可提取的文本页')
  const terms = researchQueryTerms(query)
  const ranked = pages.map((page) => {
    const text = page.text.toLowerCase()
    const score = terms.reduce((sum, term) => sum + (text.includes(term) ? Math.min(term.length, 12) : 0), 0)
    return { ...page, score }
  }).sort((a, b) => b.score - a.score || a.page - b.page)
  const chosen = new Map<number, PdfPageText>()
  for (const page of pages.slice(0, 2)) chosen.set(page.page, page)
  const explicitPage = Number(query.match(/第\s*(\d+)\s*页/)?.[1])
  const requested = pages.find((page) => page.page === explicitPage)
  if (requested) chosen.set(requested.page, requested)
  for (const page of ranked) {
    if (chosen.size >= 8) break
    if (page.score > 0 || chosen.size < 6) chosen.set(page.page, page)
  }
  const ordered = [...chosen.values()].sort((a, b) => a.page - b.page)
  const selected: PdfPageText[] = []
  let used = 0
  let clipped = false
  for (const page of ordered) {
    const block = `【PDF 第 ${page.page} 页】\n${page.text}`
    const available = maxChars - used - 40
    if (available <= 200) {
      clipped = true
      break
    }
    selected.push({ page: page.page, text: page.text.slice(0, available) })
    if (block.length > available) clipped = true
    used += Math.min(block.length, available) + 2
    if (used >= maxChars) break
  }
  const locator = `第 ${selected.map((page) => page.page).join('、')} 页 / 共 ${totalPages} 页`
  return {
    text: selected.map((page) => `【PDF 第 ${page.page} 页】\n${page.text}`).join('\n\n'),
    locator,
    truncated: clipped || selected.length < totalPages,
  }
}

async function readPdfText(note: Note): Promise<PdfTextCache> {
  const source = preferredPdfSource(note)
  if (!source) throw new Error('没有已关联的本地 PDF')
  const key = pdfSourceKey(source)
  const cached = textCache.get(key)
  if (cached) return cached
  const loaded = await loadPdfSourceCached(source)
  const task = getDocument({ data: new Uint8Array(loaded.data) })
  try {
    const pdf = await task.promise
    const pages: PdfPageText[] = []
    for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, MAX_SCAN_PAGES); pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        const entry = item as TextItem
        text += entry.str
        if (entry.hasEOL) text += '\n'
      }
      if (text.trim()) pages.push({ page: pageNumber, text: text.trim() })
      page.cleanup()
    }
    const result = { pages, totalPages: pdf.numPages, fullyRead: pdf.numPages <= MAX_SCAN_PAGES }
    textCache.clear()
    textCache.set(key, result)
    return result
  } finally {
    await task.destroy()
  }
}

export async function readResearchPdf(note: Note, query: string): Promise<{ text: string; locator: string; truncated: boolean }> {
  const cached = await readPdfText(note)
  if (!cached.pages.length) throw new Error('PDF 没有文字层，可能是扫描件；请先 OCR，或只使用笔记与标注')
  const result = selectResearchPdfPages(cached.pages, cached.totalPages, query)
  return { ...result, truncated: result.truncated || !cached.fullyRead }
}
