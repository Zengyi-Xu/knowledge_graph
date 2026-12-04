import type { Note } from '@/types/note'
import type { DownloadedOpenAccessPdf } from '@/lib/openAccessPdf'
import { hasReadablePdf } from '@/components/literature/pdfCell'

export type LiteraturePdfDownloadStatus = 'downloaded' | 'already-available' | 'no-source' | 'not-found' | 'failed'

export interface LiteraturePdfDownloadItem {
  noteId: string
  title: string
  status: LiteraturePdfDownloadStatus
  error?: string
}

export interface LiteraturePdfDownloadReport {
  selected: number
  attempted: number
  downloaded: number
  alreadyAvailable: number
  noSource: number
  notFound: number
  failed: number
  items: LiteraturePdfDownloadItem[]
}

interface DownloadLiteraturePdfsOptions {
  download: (note: Note) => Promise<DownloadedOpenAccessPdf | null>
  save: (note: Note, pdf: DownloadedOpenAccessPdf) => Promise<void>
  onProgress?: (completed: number, total: number) => void
  concurrency?: number
}

function initialStatus(note: Note): LiteraturePdfDownloadStatus | null {
  const lit = note.literature
  if (note.type !== 'literature' || !lit) return 'no-source'
  if (hasReadablePdf(note) || lit.attachments.length > 0) return 'already-available'
  return note.title.trim() || lit.doi.trim() || /^arxiv:/i.test(lit.venue.trim()) ? null : 'no-source'
}

export async function downloadLiteraturePdfs(
  candidates: Note[],
  options: DownloadLiteraturePdfsOptions,
): Promise<LiteraturePdfDownloadReport> {
  const unique = [...new Map(candidates.map((note) => [note.id, note])).values()]
  const items: LiteraturePdfDownloadItem[] = []
  const pending: Note[] = []
  let alreadyAvailable = 0
  let noSource = 0

  for (const note of unique) {
    const status = initialStatus(note)
    if (!status) {
      pending.push(note)
      continue
    }
    items.push({ noteId: note.id, title: note.title, status })
    if (status === 'already-available') alreadyAvailable++
    else noSource++
  }

  let cursor = 0
  let completed = 0
  const worker = async () => {
    while (cursor < pending.length) {
      const note = pending[cursor++]
      let item: LiteraturePdfDownloadItem
      try {
        const pdf = await options.download(note)
        if (!pdf) item = { noteId: note.id, title: note.title, status: 'not-found' }
        else {
          await options.save(note, pdf)
          item = { noteId: note.id, title: note.title, status: 'downloaded' }
        }
      } catch (error) {
        item = {
          noteId: note.id,
          title: note.title,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }
      }
      items.push(item)
      completed++
      options.onProgress?.(completed, pending.length)
    }
  }

  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 3))
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker))
  return {
    selected: unique.length,
    attempted: pending.length,
    downloaded: items.filter((item) => item.status === 'downloaded').length,
    alreadyAvailable,
    noSource,
    notFound: items.filter((item) => item.status === 'not-found').length,
    failed: items.filter((item) => item.status === 'failed').length,
    items,
  }
}
