import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, Copy, Quote, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { PdfQuote } from '@/lib/attachments'
import { writePlainTextClipboard } from '@/lib/plainClipboard'

interface Props {
  quotes: PdfQuote[]
  open: boolean
  onToggle: () => void
  onDelete: (id: string) => void
}

export function PdfQuotePanel({ quotes, open, onToggle, onDelete }: Props) {
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const copy = async (id: string, text: string) => {
    try {
      await writePlainTextClipboard(text)
      setCopiedId(id)
      window.setTimeout(() => setCopiedId((current) => current === id ? null : current), 1200)
    } catch {
      toast.error('复制失败，请检查剪贴板权限')
    }
  }

  return (
    <section aria-label="PDF 引用区" className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-2">
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-1 text-xs" aria-label="切换引用区" aria-expanded={open} onClick={onToggle}>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <Quote className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="font-medium">引用区 {quotes.length}</span>
        </Button>
        {open && <span className="text-[11px] text-muted-foreground">划词自动记录</span>}
        {open && quotes.length > 0 && (
          <Button variant="ghost" size="sm" className="ml-auto h-7 gap-1 px-2 text-xs" aria-label="复制全部引用" onClick={() => void copy('all', quotes.map((item) => item.anchor.exact).join('\n\n'))}>
            {copiedId === 'all' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            复制全部
          </Button>
        )}
      </div>
      {open && (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {quotes.length === 0 ? (
            <p className="px-1 py-3 text-xs leading-5 text-muted-foreground">在 PDF 中划选文字，原文会自动保存在这里。可单独复制，再粘贴到下方笔记。</p>
          ) : (
            <div className="space-y-2">
              {quotes.map((item) => (
                <article key={item.id} data-testid="pdf-quote" className="group rounded-md border bg-muted/20 p-2">
                  <div className="mb-1 flex items-center gap-1">
                    <span className="text-[11px] font-medium text-muted-foreground">PDF 第 {item.page} 页</span>
                    <Button variant="ghost" size="icon" className="ml-auto h-6 w-6" title="复制这段原文" aria-label={`复制第 ${item.page} 页引用`} onClick={() => void copy(item.id, item.anchor.exact)}>
                      {copiedId === item.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-destructive" title="删除这条引用" aria-label="删除引用" onClick={() => onDelete(item.id)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-xs leading-5">{item.anchor.exact}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
