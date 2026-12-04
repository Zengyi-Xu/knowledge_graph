import { useCallback, useState } from 'react'
import type { Note } from '@/types/note'
import {
  readAnnotations,
  saveZoteroMarkupFile,
  type ZoteroMarkupFile,
} from '@/lib/attachments'
import { refreshZoteroMarkup, zoteroKeysOf } from '@/hooks/useZoteroMarkup'
import type { ZoteroNoteRecord } from '@/lib/zoteroMarkup'
import {
  collectZoteroPdfReferences,
  planZoteroNoteSync,
  type ZoteroNoteSyncDirection,
  type ZoteroNoteSyncPlan,
} from '@/lib/zoteroNoteSync'
import type {
  ZoteroLocalApiAuthorize,
  ZoteroLocalApiReadNotes,
  ZoteroLocalApiStatus,
  ZoteroLocalApiWriteNote,
} from '@/lib/zoteroWriteback'

export interface ZoteroNoteSyncOutcome {
  action: ZoteroNoteSyncPlan['action']
  message: string
  missingReferences: string[]
  file: ZoteroMarkupFile | null
}

function bridge() {
  if (typeof window === 'undefined') return null
  return window.knowledgeGraphDesktop?.zoteroLocalApi ?? null
}

export function zoteroNoteSyncBlockReason(note: Note, storeId: string): string {
  if (!zoteroKeysOf(note).key) return '这篇笔记没有 Zotero 条目 key'
  if (!storeId) return '无法确定这篇文献的同步存储位置'
  if (!bridge()) return '双向同步笔记需要桌面版或本机网页端，以及 Zotero 10+'
  return ''
}

function syncedFile(input: {
  note: Note
  previous: ZoteroMarkupFile | null
  plan: ZoteroNoteSyncPlan
  remoteNotes: ZoteroNoteRecord[]
  key: string
  version: number
}): ZoteroMarkupFile {
  const { plan, previous } = input
  const now = Date.now()
  const writing = plan.action === 'create' || plan.action === 'push'
  const current: ZoteroNoteRecord = {
    key: input.key,
    parentKey: plan.state.parentKey,
    html: writing ? plan.html : plan.remote?.html ?? '',
    dateAdded: plan.remote?.dateAdded ?? new Date(now).toISOString(),
    dateModified: writing ? new Date(now).toISOString() : plan.remote?.dateModified ?? new Date(now).toISOString(),
    version: input.version,
  }
  const remoteNotes = plan.action === 'create'
    ? [current, ...input.remoteNotes]
    : input.remoteNotes.map((note) => note.key === input.key ? current : note)
  const otherNotes = (previous?.notes ?? []).filter((note) => note.parentKey !== plan.state.parentKey)
  return {
    format: 'kaust-kg-zotero-markup',
    version: 1,
    noteId: input.note.id,
    parentKeys: [...new Set([...(previous?.parentKeys ?? []), plan.state.parentKey])],
    attachmentKey: previous?.attachmentKey ?? '',
    attachmentPath: previous?.attachmentPath ?? '',
    attachments: previous?.attachments ?? [],
    annotations: previous?.annotations ?? [],
    notes: [...otherNotes, ...remoteNotes],
    skipped: previous?.skipped ?? { unsupportedType: 0, missingText: 0, invalidPosition: 0, otherAttachment: 0 },
    syncedAt: previous?.syncedAt ?? now,
    noteSync: { ...plan.state, key: input.key, version: input.version, syncedAt: now },
  }
}

export async function syncZoteroNote(input: {
  note: Note
  storeId: string
  file: ZoteroMarkupFile | null
  onChange: (patch: Partial<Note>) => void
  direction?: ZoteroNoteSyncDirection
}): Promise<ZoteroNoteSyncOutcome> {
  const reason = zoteroNoteSyncBlockReason(input.note, input.storeId)
  if (reason) throw new Error(reason)
  const api = bridge()!
  const previousSync = input.file?.noteSync
  const parentKey = previousSync?.parentKey || zoteroKeysOf(input.note).key
  const read = await api({ action: 'read-notes', parentKey }) as ZoteroLocalApiReadNotes
  if (!read.ok) throw new Error(read.error || '读取 Zotero 条目笔记失败')
  const annotations = await readAnnotations(input.storeId).catch(() => null)
  const plan = planZoteroNoteSync({
    noteId: input.note.id,
    title: input.note.title,
    parentKey,
    localContent: input.note.content,
    remoteNotes: read.notes,
    previous: previousSync,
    references: collectZoteroPdfReferences(annotations?.items ?? [], input.file),
    direction: input.direction,
  })
  if (plan.action === 'conflict') {
    return { action: plan.action, message: plan.message, missingReferences: plan.missingReferences, file: input.file }
  }

  let key = plan.remote?.key ?? ''
  let version = plan.remote?.version ?? 0
  if (plan.action === 'create' || plan.action === 'push') {
    const status = await api({ action: 'status' }) as ZoteroLocalApiStatus
    if (!status.available) throw new Error(status.error || 'Zotero 本地 API 不可用')
    if (!status.writeSupported) throw new Error(status.error || '双向同步笔记需要 Zotero 10+')
    const request = () => api({
      action: 'write-note',
      parentKey,
      noteKey: plan.action === 'push' ? key : '',
      version: plan.action === 'push' ? version : 0,
      html: plan.html,
    }) as Promise<ZoteroLocalApiWriteNote>
    let result = await request()
    if (result.code === 'unauthorized') {
      const auth = await api({ action: 'authorize' }) as ZoteroLocalApiAuthorize
      if (!auth.ok) throw new Error(auth.error || '没有获得 Zotero 写入授权')
      result = await request()
    }
    if (result.code) throw new Error(result.error || '同步 Zotero 笔记失败')
    const saved = result.saved[0]
    if (!saved) throw new Error(result.failed[0]?.message || 'Zotero 没有返回笔记保存结果')
    key = saved.key
    version = saved.version || 1
  }

  const file = syncedFile({ note: input.note, previous: input.file, plan, remoteNotes: read.notes, key, version })
  await saveZoteroMarkupFile(input.storeId, file)
  if (plan.action === 'pull') input.onChange({ content: plan.localContent })
  refreshZoteroMarkup(input.storeId)
  return { action: plan.action, message: plan.message, missingReferences: plan.missingReferences, file }
}

export interface ZoteroNoteSyncView {
  syncing: boolean
  error: string
  conflict: string
  canSync: boolean
  blockReason: string
  sync: (direction?: ZoteroNoteSyncDirection) => Promise<ZoteroNoteSyncOutcome>
}

export function useZoteroNoteSync(input: {
  note: Note
  storeId: string
  file: ZoteroMarkupFile | null
  onChange: (patch: Partial<Note>) => void
}): ZoteroNoteSyncView {
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState('')
  const { note, storeId, file, onChange } = input
  const blockReason = zoteroNoteSyncBlockReason(note, storeId)
  const sync = useCallback(async (direction: ZoteroNoteSyncDirection = 'auto') => {
    if (syncing) throw new Error('正在同步笔记，请稍候')
    setSyncing(true)
    setError('')
    setConflict('')
    try {
      const result = await syncZoteroNote({ note, storeId, file, onChange, direction })
      if (result.action === 'conflict') setConflict(result.message)
      return result
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '同步 Zotero 笔记失败'
      setError(message)
      throw cause instanceof Error ? cause : new Error(message)
    } finally {
      setSyncing(false)
    }
  }, [file, note, onChange, storeId, syncing])
  return { syncing, error, conflict, canSync: !blockReason && !syncing, blockReason, sync }
}
