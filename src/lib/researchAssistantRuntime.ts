import type { Note } from '@/types/note'
import type { AiProviderId } from '@/lib/aiChat'
import {
  RESEARCH_ASSISTANT_SYSTEM,
  composeResearchContext,
  researchRequestMessages,
  type ResearchContext,
  type ResearchHistoryEntry,
} from '@/lib/researchAssistant'
import { gatherResearchEvidence } from '@/lib/researchAssistantSources'

export interface ResearchCompletion {
  ok: boolean
  text?: string
  model?: string
  error?: string
}

export async function askResearchAssistant(input: {
  notes: Note[]
  question: string
  history: ResearchHistoryEntry[]
  includeMarkup: boolean
  includePdf: boolean
  provider: AiProviderId
  model?: string
  readPdf?: (note: Note, query: string) => Promise<{ text: string; locator: string; truncated: boolean }>
  complete: (payload: {
    provider: AiProviderId
    model?: string
    system: string
    messages: ResearchHistoryEntry[]
    maxTokens: number
  }) => Promise<ResearchCompletion>
}): Promise<{ text: string; context: ResearchContext; model: string }> {
  if (!input.notes.length) throw new Error('没有可读取的笔记，请先选择当前笔记或调整检索关键词。')
  const evidence = await gatherResearchEvidence(input.notes, {
    includeMarkup: input.includeMarkup,
    includePdf: input.includePdf,
    query: input.question,
    maxNoteChars: input.notes.length === 1 ? 36_000 : 10_000,
    readPdf: input.readPdf,
  })
  const context = composeResearchContext(evidence.sources)
  const warnings = [...evidence.warnings, ...context.warnings]
  if (context.truncated) warnings.push('部分笔记或 PDF 已按问题节选，未发送完整原文。')
  if (!context.sources.some((source) => source.text.trim())) throw new Error('选中的资料没有可发送的文字。请补充笔记、同步标注或读取带文字层的 PDF。')
  const result = await input.complete({
    provider: input.provider,
    model: input.model || undefined,
    system: RESEARCH_ASSISTANT_SYSTEM,
    messages: researchRequestMessages(input.history, input.question, context.text),
    maxTokens: 8192,
  })
  if (!result.ok) throw new Error(result.error || '模型没有返回回答')
  if (!result.text?.trim()) throw new Error('模型返回了空回答，请重试。')
  return { text: result.text.trim(), context: { ...context, warnings }, model: result.model || input.model || input.provider }
}
