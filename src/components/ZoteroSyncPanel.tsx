import { useState } from 'react'
import { toast } from 'sonner'
import type { Note } from '@/types/note'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { planZoteroImport, type ZoteroImportPlan } from '@/lib/zoteroImport'
import { readSetting, writeSetting } from '@/lib/env'

const DOWNLOAD_PDFS_KEY = 'zotero-download-pdfs-v1'

interface ZoteroSyncProps {
  notes: Note[]
  dbPath: string
  onDbPathChange: (value: string) => void
  onApply: (plan: ZoteroImportPlan, downloadPdfs: boolean) => void | Promise<void>
  onCancel?: () => void
}

export function ZoteroSyncPanel({ notes, dbPath, onDbPathChange, onApply, onCancel }: ZoteroSyncProps) {
  const [busy, setBusy] = useState(false)
  const [applying, setApplying] = useState(false)
  const [downloadPdfs, setDownloadPdfs] = useState(() => readSetting(DOWNLOAD_PDFS_KEY) !== '0')
  const [plan, setPlan] = useState<ZoteroImportPlan | null>(null)
  const desktop = typeof window !== 'undefined' ? window.knowledgeGraphDesktop : undefined
  const fixedByServer = Boolean(desktop?.isLocalWeb)

  const run = async () => {
    if (!desktop || busy) return
    setBusy(true)
    setPlan(null)
    try {
      const data = await desktop.readZotero(dbPath.trim())
      setPlan(planZoteroImport(data.items, notes))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '读取 Zotero 失败')
    } finally {
      setBusy(false)
    }
  }

  const apply = async () => {
    if (!plan || applying) return
    setApplying(true)
    try {
      await onApply(plan, downloadPdfs)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '应用 Zotero 同步失败')
    } finally {
      setApplying(false)
    }
  }

  const previewIds = plan ? [...plan.createdIds, ...plan.updatedIds] : []
  const pdfCandidates = plan?.notes.filter((note) => {
    const lit = note.literature
    return note.type === 'literature' && lit && !lit.localPdf && lit.attachments.length === 0 &&
      !(lit.zoteroAvailablePdfCount && lit.zoteroAvailablePdfCount > 0) && (lit.doi || /^arxiv:/i.test(lit.venue))
  }).length ?? 0

  return (
    <div className="space-y-3">
      {!desktop ? (
        <p className="text-sm text-muted-foreground">仅桌面版或本地网页端可用。</p>
      ) : !plan ? (
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>这里同步书目信息与分类，PDF 下载可在预览后关闭；不会批量同步 Zotero 标注。<strong className="text-foreground">只想阅读 PDF 或同步某一篇标注时，无需进行这里的全库同步</strong>：直接点该文献的 PDF 徽标，或在文献详情展开「Zotero 标注」点「同步本篇标注」。两者均无需退出 Zotero；数据库被占用时会自动改用本机只读 API，请在 Zotero「设置 → 高级」允许本机其它应用通信。Zotero 已退出时也能直接只读。</p>
          {fixedByServer ? (
            <p className="rounded border bg-muted/40 p-2 font-mono text-xs break-all">{dbPath || '（未配置）'}</p>
          ) : (
            <Input value={dbPath} onChange={(e) => onDbPathChange(e.target.value)} placeholder="Zotero 数据库（zotero.sqlite）的完整路径" className="font-mono text-xs" />
          )}
        </div>
      ) : (
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>读取到 {plan.stats.zoteroItems} 条 Zotero 书目：将新建 {plan.createdIds.length} 篇，更新 {plan.updatedIds.length} 篇；本机已有 PDF 的 {plan.stats.withAvailablePdf} 篇会直接沿用，不重复复制。此处不批量同步 Zotero 标注。</p>
          {previewIds.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-auto rounded border p-2 text-xs">
              {previewIds.slice(0, 50).map((id) => {
                const note = plan.notes.find((item) => item.id === id)
                const created = plan.createdIds.includes(id)
                return <li key={id}><span className="font-medium text-foreground">{created ? '＋新建' : '更新'} · {note?.title ?? id}</span></li>
              })}
              {previewIds.length > 50 && <li>…… 共 {previewIds.length} 条，其余从略</li>}
            </ul>
          )}
          <label className="flex items-start gap-2 rounded border p-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={downloadPdfs}
              onChange={(e) => {
                const checked = e.target.checked
                setDownloadPdfs(checked)
                writeSetting(DOWNLOAD_PDFS_KEY, checked ? '1' : '0')
              }}
            />
            <span>
              <strong className="font-medium text-foreground">同时下载可访问 PDF（可选，本次可尝试 {pdfCandidates} 篇）</strong>
              <span className="mt-1 block text-xs">关闭后只同步书目信息与分类，不下载文件，记住本次选择。单篇标注与子笔记请在文献详情的「Zotero 标注」区同步，无需下载 PDF。</span>
            </span>
          </label>
        </div>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && <Button variant="outline" onClick={onCancel} disabled={applying}>取消</Button>}
        {!plan ? (
          <Button onClick={() => void run()} disabled={busy || !dbPath.trim()}>{busy ? '读取中…' : '读取并预览'}</Button>
        ) : (
          <Button onClick={() => void apply()} disabled={applying || (!previewIds.length && !downloadPdfs)}>
            {applying ? '应用中…' : `应用同步${previewIds.length ? `（${previewIds.length} 篇）` : ''}`}
          </Button>
        )}
      </div>
    </div>
  )
}

export function ZoteroSyncDialog({ open, onClose, ...props }: ZoteroSyncProps & { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>同步 Zotero 文献</DialogTitle></DialogHeader>
        <ZoteroSyncPanel {...props} onCancel={onClose} />
      </DialogContent>
    </Dialog>
  )
}
