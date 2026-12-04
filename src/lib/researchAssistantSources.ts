import type { Note } from '@/types/note'
import { readAnnotations, readZoteroMarkupFile } from '@/lib/attachments'
import { annotationStoreId, preferredPdfSource } from '@/lib/pdfSource'
import { zoteroMarkupStoreId } from '@/hooks/useZoteroMarkup'
import { plainTextFromZoteroNote } from '@/lib/zoteroMarkup'
import { noteExcerpt, type ResearchSource } from '@/lib/researchAssistant'

export interface ReadResearchOptions {
  includeMarkup: boolean
  includePdf: boolean
  query: string
  maxNoteChars?: number
  readPdf?: (note: Note, query: string) => Promise<{ text: string; locator: string; truncated: boolean }>
}

export interface NoteResearchEvidence {
  sources: ResearchSource[]
  warnings: string[]
}

function annotationSource(note: Note, text: string, locator: string, kind: 'annotation' | 'zotero'): ResearchSource | null {
  if (!text.trim()) return null
  return {
    id: `${kind}:${note.id}`,
    noteId: note.id,
    title: note.title,
    kind,
    locator,
    text,
    truncated: false,
  }
}

export async function readZoteroEvidence(note: Note): Promise<ResearchSource | null> {
  const source = preferredPdfSource(note)
  const storeId = zoteroMarkupStoreId(note.id, source)
  const fallback = source ? zoteroMarkupStoreId(note.id, null) : ''
  const file = await readZoteroMarkupFile(storeId, fallback)
  if (!file) return null
  const highlights = file.annotations.filter((item) => item.text.trim() || item.comment.trim()).map((item) => {
    const page = item.pageIndex === null ? item.pageLabel : String(item.pageIndex + 1)
    return `第 ${page || '?'} 页 · ${item.text}${item.comment ? `\n批注：${item.comment}` : ''}`
  })
  const notes = file.notes.map((item) => plainTextFromZoteroNote(item.html)).filter(Boolean)
  return annotationSource(note, [...highlights, ...notes].join('\n\n'), `已同步副本 · ${new Date(file.syncedAt).toLocaleString()}`, 'zotero')
}

async function readLocalEvidence(note: Note): Promise<ResearchSource | null> {
  const source = preferredPdfSource(note)
  if (!source) return null
  const file = await readAnnotations(annotationStoreId(note.id, source))
  if (!file) return null
  return annotationSource(note, file.items.filter((item) => !item.origin).map((item) =>
    `第 ${item.page} 页 · ${item.anchor.exact}${item.comment ? `\n批注：${item.comment}` : ''}`,
  ).join('\n\n'), '本机 PDF 标注', 'annotation')
}

export async function readNoteResearchEvidence(note: Note, options: ReadResearchOptions): Promise<NoteResearchEvidence> {
  const sources: ResearchSource[] = []
  const warnings: string[] = []
  const excerpt = noteExcerpt(note, options.query, options.maxNoteChars ?? 14_000)
  const lit = note.literature
  const metadata = [
    lit?.authors.length ? `作者：${lit.authors.join('；')}` : '',
    lit?.year ? `年份：${lit.year}` : '',
    lit?.venue ? `期刊/会议：${lit.venue}` : '',
    lit?.doi ? `DOI：${lit.doi}` : '',
    lit?.collections.length ? `Zotero 分类：${lit.collections.join('；')}` : '',
    note.tags.length ? `标签：${note.tags.join('、')}` : '',
  ].filter(Boolean).join('\n')
  sources.push({
    id: `note:${note.id}`, noteId: note.id, title: note.title, kind: 'note',
    locator: note.type === 'literature' ? '书目与笔记正文' : '笔记正文',
    text: `${metadata}${metadata && excerpt.text ? '\n\n' : ''}${excerpt.text}`, truncated: excerpt.truncated,
  })
  if (options.includeMarkup) {
    const [zotero, local] = await Promise.all([
      readZoteroEvidence(note).catch((error: unknown) => {
        warnings.push(`「${note.title}」的 Zotero 标注读取失败：${error instanceof Error ? error.message : String(error)}`)
        return null
      }),
      readLocalEvidence(note).catch((error: unknown) => {
        warnings.push(`「${note.title}」的本地标注读取失败：${error instanceof Error ? error.message : String(error)}`)
        return null
      }),
    ])
    if (zotero) sources.push(zotero)
    if (local) sources.push(local)
  }
  if (options.includePdf) {
    if (!preferredPdfSource(note)) {
      warnings.push(`「${note.title}」没有已关联的本地 PDF，未下载或联网查找。`)
    } else {
      try {
        const readPdf = options.readPdf ?? (await import('@/lib/researchAssistantPdf')).readResearchPdf
        const pdf = await readPdf(note, options.query)
        sources.push({ id: `pdf:${note.id}`, noteId: note.id, title: note.title, kind: 'pdf', ...pdf })
      } catch (error) {
        warnings.push(`「${note.title}」的 PDF 未发送：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  return { sources, warnings }
}

export async function gatherResearchEvidence(notes: Note[], options: ReadResearchOptions): Promise<NoteResearchEvidence> {
  const sources: ResearchSource[] = []
  const warnings: string[] = []
  for (const note of notes) {
    const result = await readNoteResearchEvidence(note, { ...options, includePdf: options.includePdf && notes.length === 1 })
    sources.push(...result.sources)
    warnings.push(...result.warnings)
  }
  if (options.includePdf && notes.length > 1) warnings.push('一次只读取一篇 PDF；本次未读取 PDF，仅使用选中笔记与已同步标注。')
  return { sources, warnings }
}
