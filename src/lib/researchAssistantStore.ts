import { readSetting, writeSetting } from '@/lib/env'
import type { ResearchSourceKind } from '@/lib/researchAssistant'

export interface ResearchCitation {
  id: string
  noteId: string
  title: string
  kind: ResearchSourceKind
  locator: string
}

export interface ResearchMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  sources?: ResearchCitation[]
  warnings?: string[]
  model?: string
  error?: boolean
}

const STORAGE_KEY = 'research-assistant-conversation-v1'
const MAX_MESSAGES = 30
const MAX_MESSAGE_CHARS = 30_000

export function parseResearchConversation(raw: string | null): ResearchMessage[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.filter((entry): entry is ResearchMessage => {
      if (!entry || typeof entry !== 'object') return false
      const item = entry as Partial<ResearchMessage>
      return typeof item.id === 'string' && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string' && typeof item.createdAt === 'number'
    }).slice(-MAX_MESSAGES).map((entry) => ({
      ...entry,
      content: entry.content.slice(0, MAX_MESSAGE_CHARS),
      model: typeof entry.model === 'string' ? entry.model : undefined,
      error: entry.error === true,
      sources: Array.isArray(entry.sources) ? entry.sources.filter((source) =>
        typeof source?.id === 'string' && typeof source.noteId === 'string' && typeof source.title === 'string' &&
        ['note', 'annotation', 'zotero', 'pdf'].includes(source.kind) && typeof source.locator === 'string',
      ).slice(0, 30).map((source) => ({ id: source.id, noteId: source.noteId, title: source.title, kind: source.kind, locator: source.locator })) : undefined,
      warnings: Array.isArray(entry.warnings) ? entry.warnings.filter((warning): warning is string => typeof warning === 'string').slice(0, 20) : undefined,
    }))
  } catch {
    return []
  }
}

export function readResearchConversation(): ResearchMessage[] {
  return parseResearchConversation(readSetting(STORAGE_KEY))
}

export function writeResearchConversation(messages: ResearchMessage[]): boolean {
  return writeSetting(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_MESSAGES)))
}
