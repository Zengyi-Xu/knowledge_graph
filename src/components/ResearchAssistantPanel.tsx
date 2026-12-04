import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, FileText, Loader2, Save, Search, Send, Sparkles, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Note } from '@/types/note'
import { PROVIDER_LABEL, type AiProviderId } from '@/lib/aiChat'
import { appendResearchDraft, canContinueResearch, searchResearchNotes, RESEARCH_SOURCE_LABEL } from '@/lib/researchAssistant'
import { askResearchAssistant } from '@/lib/researchAssistantRuntime'
import { readResearchConversation, writeResearchConversation, type ResearchMessage } from '@/lib/researchAssistantStore'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Markdown } from '@/components/Markdown'
import { uid } from '@/types/note'

interface ProviderStatus {
  configured: boolean
  models?: string[]
  model?: string
  error?: string
}

interface SaveDraft {
  messageId: string
  targetId: string
  expectedUpdatedAt: number
  text: string
}

interface Props {
  open: boolean
  onClose: () => void
  notes: Note[]
  activeNote: Note | null
  readOnlyIds: Set<string>
  onOpenNote: (id: string) => void
  onAppend: (noteId: string, text: string, expectedUpdatedAt: number) => { ok: boolean; error?: string }
  elevated?: boolean
}

const PROVIDERS: AiProviderId[] = ['kimi', 'deepseek']

function citations(sources: { id: string; noteId: string; title: string; kind: keyof typeof RESEARCH_SOURCE_LABEL; locator: string }[]) {
  return sources.map(({ id, noteId, title, kind, locator }) => ({ id, noteId, title, kind, locator }))
}

export function ResearchAssistantPanel({ open, onClose, notes, activeNote, readOnlyIds, onOpenNote, onAppend, elevated = false }: Props) {
  const [messages, setMessages] = useState<ResearchMessage[]>(readResearchConversation)
  const [input, setInput] = useState('')
  const [scope, setScope] = useState<'note' | 'library'>('note')
  const [includeMarkup, setIncludeMarkup] = useState(true)
  const [includePdf, setIncludePdf] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState('')
  const [provider, setProvider] = useState<AiProviderId>('kimi')
  const [model, setModel] = useState('')
  const [statuses, setStatuses] = useState<Partial<Record<AiProviderId, ProviderStatus>>>({})
  const [statusReady, setStatusReady] = useState(false)
  const [lastLibraryIds, setLastLibraryIds] = useState<string[]>(() => {
    const latest = [...messages].reverse().find((message) => message.role === 'assistant' && !message.error && message.sources?.length)
    return [...new Set(latest?.sources?.map((source) => source.noteId) ?? [])]
  })
  const [clearArmed, setClearArmed] = useState(false)
  const [save, setSave] = useState<SaveDraft | null>(null)
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set())
  const endRef = useRef<HTMLDivElement>(null)
  const sequenceRef = useRef(0)
  const storageWarningRef = useRef(false)
  const desktop = window.knowledgeGraphDesktop
  const status = statuses[provider]
  const configured = status?.configured === true
  const models = status?.models?.length ? status.models : status?.model ? [status.model] : []
  const results = useMemo(() => scope === 'library' ? searchResearchNotes(notes, input, 6) : [], [notes, scope, input])
  const followup = scope === 'library' && !results.length && canContinueResearch(input) && lastLibraryIds.length > 0
  const saveTargets = useMemo(() => {
    const sourceMessage = messages.find((message) => message.id === save?.messageId)
    const ids = new Set(sourceMessage?.sources?.map((source) => source.noteId) ?? [])
    if (activeNote) ids.add(activeNote.id)
    return notes.filter((note) => ids.has(note.id))
  }, [messages, save?.messageId, notes, activeNote])

  useEffect(() => {
    if (!writeResearchConversation(messages) && messages.length && !storageWarningRef.current) {
      storageWarningRef.current = true
      toast.warning('本机存储不可用，对话只保留在本次打开期间。')
    }
  }, [messages])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setStatusReady(false)
    if (!desktop?.aiStatus) {
      setStatuses({ kimi: { configured: false, error: '当前环境没有本机 AI 网关，请使用桌面版或本机网页端。' } })
      setStatusReady(true)
      return
    }
    void Promise.all(PROVIDERS.map(async (id) => {
      try {
        return [id, await desktop.aiStatus!({ provider: id })] as const
      } catch (error) {
        return [id, { configured: false, error: error instanceof Error ? error.message : String(error) }] as const
      }
    })).then((entries) => {
      if (cancelled) return
      const next = Object.fromEntries(entries) as Partial<Record<AiProviderId, ProviderStatus>>
      setStatuses(next)
      const preferred = next.kimi?.configured ? 'kimi' : next.deepseek?.configured ? 'deepseek' : 'kimi'
      setProvider(preferred)
      setModel(next[preferred]?.models?.[0] ?? next[preferred]?.model ?? '')
      setStatusReady(true)
    })
    return () => { cancelled = true }
  }, [open, desktop])

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, busy, open])

  function chooseProvider(next: AiProviderId) {
    setProvider(next)
    setModel(statuses[next]?.models?.[0] ?? statuses[next]?.model ?? '')
  }

  async function send() {
    const question = input.trim()
    if (!question || busy || !configured || !desktop?.aiComplete) return
    const sequence = ++sequenceRef.current
    let selected: Note[] = []
    if (scope === 'note') {
      if (activeNote) selected = [activeNote]
    } else if (results.length) {
      selected = results.map((result) => result.note)
      setLastLibraryIds(selected.map((note) => note.id))
    } else if (followup) {
      selected = lastLibraryIds.map((id) => notes.find((note) => note.id === id)).filter((note): note is Note => Boolean(note))
    }
    if (!selected.length) {
      toast.error(scope === 'note' ? '请先打开一篇笔记' : '没有检索到相关笔记，请换关键词，或先打开一篇文献。')
      return
    }
    const user: ResearchMessage = { id: uid(), role: 'user', content: question, createdAt: Date.now() }
    const history = [...messages.filter((message) => !message.error).slice(-12), user]
    setMessages((previous) => [...previous, user])
    setInput('')
    setBusy(true)
    setStage(selected.length > 1 ? `已检索到 ${selected.length} 篇资料，正在读取…` : '正在读取选中的资料…')
    try {
      const result = await askResearchAssistant({
        notes: selected,
        question,
        history: history.slice(0, -1),
        includeMarkup,
        includePdf: includePdf && scope === 'note',
        provider,
        model,
        complete: desktop.aiComplete,
      })
      if (sequence !== sequenceRef.current) return
      setMessages((previous) => [...previous, {
        id: uid(), role: 'assistant', content: result.text, createdAt: Date.now(), model: result.model,
        sources: citations(result.context.sources), warnings: result.context.warnings,
      }])
      if (result.context.warnings.length) toast.warning('部分资料未完整读取，请查看回答下方的来源提示。')
    } catch (error) {
      if (sequence !== sequenceRef.current) return
      setMessages((previous) => [...previous, {
        id: uid(), role: 'assistant', content: error instanceof Error ? error.message : String(error), createdAt: Date.now(), error: true,
      }])
    } finally {
      if (sequence === sequenceRef.current) {
        setBusy(false)
        setStage('')
      }
    }
  }

  function openSave(message: ResearchMessage) {
    const target = activeNote ?? notes.find((note) => message.sources?.some((source) => source.noteId === note.id))
    if (!target) {
      toast.error('没有可保存的笔记')
      return
    }
    setSave({ messageId: message.id, targetId: target.id, expectedUpdatedAt: target.updatedAt, text: message.content })
  }

  function confirmSave() {
    if (!save) return
    const target = notes.find((note) => note.id === save.targetId)
    if (!target || readOnlyIds.has(target.id)) {
      toast.error('这篇笔记当前只读，未修改任何内容。')
      return
    }
    const appended = appendResearchDraft(target, save.text, save.expectedUpdatedAt)
    if (!appended.ok) {
      toast.error(appended.error)
      return
    }
    const result = onAppend(target.id, save.text, save.expectedUpdatedAt)
    if (!result.ok) {
      toast.error(result.error || '保存失败')
      return
    }
    setSavedIds((previous) => new Set(previous).add(save.messageId))
    setSave(null)
    toast.success(`已追加到「${target.title}」，由笔记的自动保存链写盘。`)
  }

  return (
    <>
      {open && elevated && <div aria-hidden className="fixed inset-0 bg-black/50" style={{ zIndex: 85 }} onClick={onClose} />}
      <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
        <DialogContent className="flex h-[86vh] max-w-[calc(100vw-24px)] flex-col gap-3 overflow-hidden sm:max-w-3xl" style={{ zIndex: elevated ? 90 : undefined }} data-testid="research-assistant">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-primary" />研究助手</DialogTitle>
            <DialogDescription>检索已同步的笔记与文献，按需读取标注和本地 PDF；回答有来源，写入有预览。</DialogDescription>
          </DialogHeader>

          <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-2 text-xs">
            {PROVIDERS.map((id) => (
              <Button key={id} type="button" size="sm" variant={provider === id ? 'default' : 'outline'} className="h-7 px-2"
                disabled={!statuses[id]?.configured} title={statuses[id]?.configured ? `使用本机已配置的 ${PROVIDER_LABEL[id]}` : statuses[id]?.error}
                onClick={() => chooseProvider(id)}>{PROVIDER_LABEL[id]}</Button>
            ))}
            {models.length > 1 ? (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger className="h-7 w-[190px] text-xs" aria-label="AI 模型"><SelectValue placeholder="选择模型" /></SelectTrigger>
                <SelectContent>{models.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
              </Select>
            ) : <span className="text-muted-foreground">{!statusReady ? '检查模型配置…' : model || status?.error || '未配置模型'}</span>}
            <Button variant="ghost" size="sm" className="ml-auto h-7 px-2 text-muted-foreground" disabled={!messages.length || busy}
              onClick={() => {
                if (clearArmed) {
                  sequenceRef.current++
                  setMessages([])
                  setLastLibraryIds([])
                  setSavedIds(new Set())
                  setClearArmed(false)
                } else setClearArmed(true)
              }} title={clearArmed ? '再次点击确认清空本机对话；不影响笔记' : '清空本机对话，不影响笔记'}>
              <Trash2 className="mr-1 h-3.5 w-3.5" />{clearArmed ? '确认清空' : '清空'}
            </Button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-md border bg-muted/10 p-3" data-testid="assistant-messages">
            {!messages.length && (
              <div className="flex h-full min-h-36 flex-col items-center justify-center gap-2 text-center">
                <BookOpen className="h-7 w-7 text-muted-foreground" />
                <p className="text-sm font-medium">从一篇文献开始，或检索整个笔记库</p>
                <p className="max-w-md text-xs leading-5 text-muted-foreground">可以问“这篇采用了什么方法”“比较这些文献的实验结论”。<br />回答只依据你允许发送的资料；没有原文时会明确说明。</p>
              </div>
            )}
            {messages.map((message) => (
              <article key={message.id} className={message.role === 'user' ? 'ml-8 rounded-md bg-muted px-3 py-2' : 'rounded-md border bg-card px-3 py-2'}>
                <div className="whitespace-pre-wrap text-sm">
                  {message.role === 'user' ? message.content : message.error ? <span className="text-destructive">{message.content}</span> : <Markdown content={message.content} notes={notes} onOpenNote={onOpenNote} />}
                </div>
                {message.sources && message.sources.length > 0 && (
                  <div className="mt-2 border-t pt-2">
                    <div className="mb-1 text-[11px] text-muted-foreground">本次发送的资料</div>
                    <div className="flex flex-wrap gap-1">
                      {message.sources.map((source) => (
                        <Button key={source.id} variant="outline" size="sm" className="h-auto max-w-full justify-start px-2 py-1 text-left text-[11px] font-normal"
                          title={`${RESEARCH_SOURCE_LABEL[source.kind]}${source.locator ? ` · ${source.locator}` : ''}`} onClick={() => onOpenNote(source.noteId)}>
                          {source.kind === 'pdf' ? <FileText className="mr-1 h-3 w-3 shrink-0" /> : <BookOpen className="mr-1 h-3 w-3 shrink-0" />}
                          <span className="truncate">{source.title} · {RESEARCH_SOURCE_LABEL[source.kind]}{source.locator ? ` · ${source.locator}` : ''}</span>
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                {message.warnings && message.warnings.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-[11px] text-amber-700 dark:text-amber-400">{message.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
                )}
                {message.role === 'assistant' && !message.error && (
                  <div className="mt-2 flex items-center gap-2 border-t pt-2">
                    <span className="truncate text-[10px] text-muted-foreground">{message.model}</span>
                    <Button variant="ghost" size="sm" className="ml-auto h-7 px-2 text-xs" onClick={() => openSave(message)}>
                      <Save className="mr-1 h-3.5 w-3.5" />{savedIds.has(message.id) ? '再次追加' : '保存到笔记'}
                    </Button>
                  </div>
                )}
              </article>
            ))}
            {busy && <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />{stage} 正在等待模型回答…</div>}
            <div ref={endRef} />
          </div>

          <div className="shrink-0 space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <Select value={scope} onValueChange={(value: 'note' | 'library') => { setScope(value); if (value === 'library') setIncludePdf(false) }}>
                <SelectTrigger className="h-8 w-[160px]" aria-label="研究范围"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="note" disabled={!activeNote}>当前笔记</SelectItem>
                  <SelectItem value="library">检索整个笔记库</SelectItem>
                </SelectContent>
              </Select>
              <label className="flex items-center gap-1.5" title="读取已保存的本地标注和 Zotero 同步副本，不访问或修改 Zotero">
                <Switch checked={includeMarkup} onCheckedChange={setIncludeMarkup} aria-label="包含已同步标注" />已同步标注
              </label>
              <label className={`flex items-center gap-1.5 ${scope === 'library' ? 'opacity-50' : ''}`} title="只读当前文献已关联的本地 PDF，不下载 PDF；按问题提取相关页，扫描件需要先 OCR">
                <Switch checked={includePdf} onCheckedChange={setIncludePdf} disabled={scope === 'library'} aria-label="读取本地 PDF" />本地 PDF
              </label>
            </div>
            <div className="rounded border bg-muted/20 px-2 py-1 text-[11px] text-muted-foreground">
              {scope === 'note' ? <span className="line-clamp-1">当前：{activeNote?.title ?? '尚未打开笔记'} · {includePdf ? '将按需读取 PDF 相关页' : '不读取 PDF 原文'}</span> : (
                <span className="flex items-start gap-1"><Search className="mt-0.5 h-3 w-3 shrink-0" /><span className="line-clamp-2">
                  {followup ? `追问将沿用上一轮的 ${lastLibraryIds.length} 篇资料。` : results.length ? `检索预览（最多 6 篇）：${results.map((result) => result.note.title).join('、')}` : '输入关键词后显示检索预览；检索范围是已同步到本应用的笔记，不是在线语义搜索。'}
                </span></span>
              )}
            </div>
            <div className="flex items-end gap-2">
              <Textarea value={input} onChange={(event) => setInput(event.target.value)} rows={2} className="min-h-12 resize-none text-sm"
                placeholder={scope === 'note' ? '问当前笔记；需要原文时打开“本地 PDF”…' : '输入主题、标题或关键词，检索后回答…'}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    void send()
                  }
                }} disabled={busy} aria-label="向研究助手提问" />
              <Button onClick={() => void send()} disabled={busy || !configured || !input.trim()} className="h-12 w-12 shrink-0" title={configured ? '发送' : status?.error || '模型不可用'} aria-label="发送研究问题">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
            <p className="text-[10px] leading-4 text-muted-foreground">选中的资料会发送给所选模型；对话仅存本机，不保存 PDF 或笔记上下文副本。助手不自动同步 Zotero、不下载 PDF、不修改笔记。</p>
          </div>
        </DialogContent>
      </Dialog>

      {save && elevated && <div aria-hidden className="fixed inset-0 bg-black/50" style={{ zIndex: 105 }} onClick={() => setSave(null)} />}
      <Dialog open={Boolean(save)} onOpenChange={(value) => !value && setSave(null)}>
        <DialogContent className="max-h-[88vh] max-w-[calc(100vw-24px)] overflow-y-auto sm:max-w-4xl" style={{ zIndex: elevated ? 110 : undefined }} data-testid="assistant-save-preview">
          <DialogHeader>
            <DialogTitle>预览后追加到笔记</DialogTitle>
            <DialogDescription>只在文末追加，不替换原文。可以先修改内容；预览期间笔记发生变化时会拒绝写入。</DialogDescription>
          </DialogHeader>
          {save && (
            <div className="space-y-3">
              <Select value={save.targetId} onValueChange={(id) => {
                const target = notes.find((note) => note.id === id)
                if (target) setSave({ ...save, targetId: id, expectedUpdatedAt: target.updatedAt })
              }}>
                <SelectTrigger aria-label="保存到目标笔记"><SelectValue /></SelectTrigger>
                <SelectContent>{saveTargets.map((note) => <SelectItem key={note.id} value={note.id}>{note.title}{readOnlyIds.has(note.id) ? '（只读）' : ''}</SelectItem>)}</SelectContent>
              </Select>
              {readOnlyIds.has(save.targetId) && <p className="text-sm text-destructive">目标笔记只读，不能追加。</p>}
              <div className="grid gap-3 md:grid-cols-2">
                <Textarea value={save.text} onChange={(event) => setSave({ ...save, text: event.target.value })} className="h-[42vh] resize-none font-mono text-xs" aria-label="待保存 Markdown" />
                <div className="h-[42vh] overflow-y-auto rounded-md border p-3 text-sm"><Markdown content={save.text} notes={notes} onOpenNote={onOpenNote} /></div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSave(null)}>取消</Button>
            <Button disabled={!save?.text.trim() || readOnlyIds.has(save.targetId)} onClick={confirmSave}><Save className="mr-1 h-4 w-4" />确认追加</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
