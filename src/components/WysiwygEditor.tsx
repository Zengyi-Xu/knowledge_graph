import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTheme } from 'next-themes'
import Vditor from 'vditor'
import { Bold, Code, Heading1, Heading2, Heading3, Italic, Link as LinkIcon, List, ListOrdered, Quote, Strikethrough } from 'lucide-react'
import type { Note } from '@/types/note'
import type { PreviewTheme } from '@/lib/previewTheme'
import { resolveNoteImages } from '@/lib/noteImages'
import { wikiTarget } from '@/lib/noteRelations'
import vditorStyles from 'vditor/dist/index.css?inline'
import liveStyles from './WysiwygEditor.css?inline'

// Vditor 官方样式 + 本组件覆写，全局只注入一次（编辑器按需加载，样式随之注入）
let stylesInjected = false
function ensureStyles() {
  if (stylesInjected) return
  stylesInjected = true
  const style = document.createElement('style')
  style.dataset.kgVditor = ''
  style.textContent = `${vditorStyles}\n${liveStyles}`
  document.head.appendChild(style)
}

interface Props {
  value: string
  noteId: string
  notes: Note[]
  onChange: (content: string) => void
  onOpenNote: (id: string) => void
  onCreateNote: (title: string) => void
  theme: PreviewTheme
  customCss: string
  /** true：编辑器随内容长高、滚动交给外层容器（单栏「笔记」视图的流式布局） */
  flow?: boolean
}

const WIKI_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 2.5 3 8l2.5 5.5M10.5 2.5 13 8l-2.5 5.5"/></svg>'

// Σ 借用 lucide 的 sigma 路径：行内公式脚下多一条基线，公式块上下各一条线（另起一行的示意）
const INLINE_MATH_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12.6 5.4v-1.2a1 1 0 0 0-1-1H5.2a.4.4 0 0 0-.3.64l3.6 4.56a1.4 1.4 0 0 1 0 1.8l-3.6 4.36a.4.4 0 0 0 .3.64h6.4a1 1 0 0 0 1-1v-1.2"/><path d="M2 13.6h12" opacity=".55"/></svg>'
const MATH_BLOCK_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12.6 5.4v-1.2a1 1 0 0 0-1-1H5.2a.4.4 0 0 0-.3.64l3.6 4.56a1.4 1.4 0 0 1 0 1.8l-3.6 4.36a.4.4 0 0 0 .3.64h6.4a1 1 0 0 0 1-1v-1.2"/><path d="M2 2.4h12M2 13.6h12" opacity=".55"/></svg>'

const SUBSCRIPT_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><text x="1" y="11" font-size="11">x</text><text x="9" y="15" font-size="8">2</text></svg>'
const SUPERSCRIPT_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor"><text x="1" y="13" font-size="11">x</text><text x="9" y="8" font-size="8">2</text></svg>'
const HIGHLIGHT_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4"><path d="m3 10 6-6 3 3-6 6H3v-3Z"/><path d="M2 15h12" stroke-width="3" stroke="currentColor" opacity=".45"/></svg>'

const TOOLBAR_BASE: Array<string | IMenuItem> = [
  // 标题按钮自带的 ⌘H 在浏览器里是「历史记录」，按了只会跳页；这里换成 Alt+1…6 并在提示里写清楚
  { name: 'headings', tip: '标题（Alt+1…6）', hotkey: '' },
  'bold', 'italic', 'strike', '|',
  'list', 'ordered-list', 'check', 'quote', '|',
  'code', 'inline-code', 'table', 'link',
  '|', 'undo', 'redo',
]

/** 选中文字后浮出的排版条（Word 的迷你工具栏）：按钮直接转发给 Vditor 工具栏的对应项，
 *  不另写一套格式化逻辑（选区、撤销栈、序列化都仍归 Vditor）。 */
const BUBBLE_BUTTONS: Array<{ label: string; selector: string; icon: ReactNode; divider?: boolean }> = [
  { label: '一级标题', selector: '.vditor-toolbar [data-tag="h1"]', icon: <Heading1 className="h-4 w-4" /> },
  { label: '二级标题', selector: '.vditor-toolbar [data-tag="h2"]', icon: <Heading2 className="h-4 w-4" /> },
  { label: '三级标题', selector: '.vditor-toolbar [data-tag="h3"]', icon: <Heading3 className="h-4 w-4" />, divider: true },
  { label: '加粗', selector: '.vditor-toolbar button[data-type="bold"]', icon: <Bold className="h-4 w-4" /> },
  { label: '斜体', selector: '.vditor-toolbar button[data-type="italic"]', icon: <Italic className="h-4 w-4" /> },
  { label: '删除线', selector: '.vditor-toolbar button[data-type="strike"]', icon: <Strikethrough className="h-4 w-4" />, divider: true },
  { label: '行内代码', selector: '.vditor-toolbar button[data-type="inline-code"]', icon: <Code className="h-4 w-4" /> },
  { label: '引用', selector: '.vditor-toolbar button[data-type="quote"]', icon: <Quote className="h-4 w-4" /> },
  { label: '无序列表', selector: '.vditor-toolbar button[data-type="list"]', icon: <List className="h-4 w-4" /> },
  { label: '有序列表', selector: '.vditor-toolbar button[data-type="ordered-list"]', icon: <ListOrdered className="h-4 w-4" />, divider: true },
  { label: '链接', selector: '.vditor-toolbar button[data-type="link"]', icon: <LinkIcon className="h-4 w-4" /> },
]

/** 浮动排版条距选区边缘的间距、离窗口上沿多近就改到选区下方 */
const BUBBLE_GAP = 8
const BUBBLE_FLIP_TOP = 64
const BUBBLE_HALF_WIDTH = 190


/** 阅读主题 → Vditor 内容主题（public/vditor/dist/css/content-theme/ 下的文件）。
 *  每个主题都有真实对应的内容主题；「默认」跟随应用暗黑模式，其余按选择恒定的深浅 */
function contentThemeFor(theme: PreviewTheme, dark: boolean): string {
  switch (theme) {
    case 'default': return dark ? 'dark' : 'light'
    case 'paper': return 'paper'
    case 'night': return 'dark'
    case 'vue-light': return 'vue-light'
    case 'vue-night': return 'vue-night'
    case 'custom': return 'light'
  }
}

/** 给一段 CSS 的所有选择器加作用域前缀（@media 内选择器同样加；@keyframes 内部不动） */
function scopeCss(css: string, scope: string): string {
  let out = ''
  let depth = 0
  let buf = ''
  const stack: string[] = []
  for (const ch of css) {
    if (ch === '{') {
      const head = buf.trim()
      buf = ''
      const isAt = head.startsWith('@')
      const kind = isAt ? (head.startsWith('@keyframes') ? 'kf' : 'at') : 'sel'
      stack.push(kind)
      const needScope = !isAt && (depth === 0 || stack[stack.length - 2] !== 'kf')
      if (needScope) {
        out += head.split(',').map((s) => `${scope} ${s.trim()}`).join(', ') + ' '
      } else {
        out += head + ' '
      }
      depth += 1
      out += '{'
    } else if (ch === '}') {
      out += buf + '}'
      buf = ''
      depth -= 1
      stack.pop()
    } else {
      buf += ch
    }
  }
  return out + buf
}

/** Vditor 的 sub/sup 扩展只认简写；旧 HTML 在编辑表面转换为等价语法，代码片段除外。 */
function legacySubSupToMarkdown(value: string): string {
  let fence: { mark: string; length: number } | null = null
  return value.split('\n').map((line) => {
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (opening?.[0] === fence.mark && opening.length >= fence.length) fence = null
      return line
    }
    if (opening) {
      fence = { mark: opening[0], length: opening.length }
      return line
    }
    return line.replace(/(`+)(.*?)\1|<sub>([^<>~\n]+)<\/sub>|<sup>([^<>^\n]+)<\/sup>/gi,
      (match, ticks: string | undefined, _code: string | undefined, sub: string | undefined, sup: string | undefined) => {
        if (ticks) return match
        return sub !== undefined ? `~${sub}~` : `^${sup}^`
      })
  }).join('\n')
}

const WIKI_RE = /\[\[([^[\]]+)\]\]/

/** 正在输入的「半条双链」：光标前最近的一段 `[[查询词`（与经典模式的补全触发规则一致） */
const WIKI_OPEN_RE = /\[\[([^[\]]*)$/

const clampNum = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

// ---- 内置 KaTeX 的运行时缓存（katex 本体必须留在懒加载 chunk，见 docs/BUNDLE_BUDGET.md）----
let katexRuntime: typeof import('@/lib/katexRuntime') | null = null
let katexRuntimeLoading: Promise<void> | null = null
const ensureKatexRuntime = () => {
  if (!katexRuntimeLoading) {
    katexRuntimeLoading = import('@/lib/katexRuntime').then((m) => {
      katexRuntime = m
    })
  }
  return katexRuntimeLoading
}

/** 把 Vditor 预览层补回 KaTeX 渲染。已加载时同步执行：MutationObserver 回调是微任务、
 *  先于绘制，同帧写回就不会闪过一帧原始 LaTeX（行高突变就是「在行内公式附近打字抖动」的来源）；
 *  首次加载（懒加载 chunk 还没到）才退化为异步。 */
const hydrateMathNow = (root: HTMLElement) => {
  if (katexRuntime) {
    katexRuntime.hydrateVditorMath(root)
  } else {
    void ensureKatexRuntime().then(() => hydrateMathNow(root))
  }
}

/** 光标后面的第一段文本：先看同级兄弟，再往元素内部找（Vditor 的 <wbr> 会把一个文本节点拆成两段） */
function nextTextNode(from: Node): Text | null {
  let node: Node | null = from.nextSibling
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) return node as Text
    if (node.nodeType === Node.ELEMENT_NODE) {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      const found = walker.nextNode()
      if (found) return found as Text
    }
    node = node.nextSibling
  }
  return null
}

/**
 * 把正文里的 [[双链]] 文本包成样式化 span，与经典预览的视觉一致：
 * 隐藏 `[[ ]]` 括号、按笔记是否存在决定配色、不存在的补一个「?」。
 * 跳过代码块（`.vditor-wysiwyg__pre` / `[data-type=code-block]` 是 Vditor 保存的源码）与预览块；
 * 注意不能连普通 `<pre>` 一起排除：Vditor 的渲染块整体就装在 `pre.vditor-reset` 里。
 * 只包纯文本节点，不改动任何 Markdown 语义（括号仍是 DOM 文本，序列化不受影响）。 */
function decorateWikilinks(root: HTMLElement, notes: Note[]) {
  const titles = new Set(notes.map((n) => n.title.toLowerCase()))
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const targets: Text[] = []
  let node = walker.nextNode()
  while (node) {
    const text = node as Text
    const el = text.parentElement
    const value = text.nodeValue ?? ''
    if (
      el && !el.closest('code, .vditor-wysiwyg__pre, [data-type=code-block], .vditor-wysiwyg__preview') &&
      !el.closest('.kg-wiki') &&
      value.includes('[[') && WIKI_RE.test(value)
    ) {
      targets.push(text)
    }
    node = walker.nextNode()
  }
  for (const text of targets) {
    const value = text.nodeValue ?? ''
    const frag = document.createDocumentFragment()
    let rest = value
    for (;;) {
      const m = rest.match(WIKI_RE)
      if (!m || m.index === undefined) break
      if (m.index > 0) frag.appendChild(document.createTextNode(rest.slice(0, m.index)))
      const raw = m[1]
      const title = wikiTarget(raw)
      const found = titles.has(title.toLowerCase())
      const span = document.createElement('span')
      span.className = 'kg-wiki'
      span.dataset.title = title
      span.dataset.found = String(found)
      span.title = found ? '打开笔记' : '点击创建这篇笔记'
      const open = document.createElement('span')
      open.className = 'kg-wiki-bracket'
      open.textContent = '[['
      const label = document.createTextNode(raw.includes('|') ? raw.slice(raw.indexOf('|') + 1) : raw)
      const close = document.createElement('span')
      close.className = 'kg-wiki-bracket'
      close.textContent = ']]'
      span.append(open, label, close)
      if (!found) {
        const missing = document.createElement('span')
        missing.className = 'kg-wiki-missing'
        missing.textContent = '?'
        span.appendChild(missing)
      }
      frag.appendChild(span)
      rest = rest.slice(m.index + m[0].length)
    }
    if (rest) frag.appendChild(document.createTextNode(rest))
    text.parentNode?.replaceChild(frag, text)
  }
}

/** Word/OneNote 式所见即所得：正文始终可直接输入，格式随打随排版。
 * Markdown 字符串进 / 字符串出，不经 DOM 反序列化；与经典模式共用同一存储管道。 */
export default function WysiwygEditor({ value, onChange, onOpenNote, onCreateNote, noteId, notes, theme, customCss, flow = false }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const vditorRef = useRef<Vditor | null>(null)
  const [ready, setReady] = useState(false)
  const lastEmittedRef = useRef(value)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const navRef = useRef({ onOpenNote, onCreateNote, noteId, notes })
  navRef.current = { onOpenNote, onCreateNote, noteId, notes }
  const { resolvedTheme } = useTheme()

  // ---- [[ 双链补全：输入 [[ 后按标题过滤，下拉选择（与经典模式同一套规则） ----
  const rootRef = useRef<HTMLDivElement>(null)
  const [suggest, setSuggest] = useState<{ query: string; x: number; y: number } | null>(null)
  const [suggestIndex, setSuggestIndex] = useState(0)
  /** 选中文字后浮出的排版条（Word 迷你工具栏），坐标是视口坐标 */
  const [bubble, setBubble] = useState<{ left: number; top: number; below: boolean } | null>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const suggestCandidates = useMemo(() => {
    if (!suggest) return []
    const q = suggest.query.toLowerCase()
    return notes.filter((n) => n.id !== noteId && n.title.toLowerCase().includes(q)).slice(0, 6)
  }, [suggest, notes, noteId])

  /** 读当前光标：前面是不是一段没闭合的 `[[查询词`；是就按光标坐标展开下拉 */
  const refreshSuggest = () => {
    const host = hostRef.current
    const root = rootRef.current
    const sel = window.getSelection()
    if (!host || !root || !sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      setSuggest(null)
      return
    }
    const range = sel.getRangeAt(0)
    const node = range.startContainer
    if (node.nodeType !== Node.TEXT_NODE || !host.contains(node)) {
      setSuggest(null)
      return
    }
    // 代码块里不补全
    const el = (node as Text).parentElement
    if (el?.closest('code, .vditor-wysiwyg__pre, [data-type=code-block]')) {
      setSuggest(null)
      return
    }
    const upto = (node.nodeValue ?? '').slice(0, range.startOffset)
    const m = upto.match(WIKI_OPEN_RE)
    if (!m) {
      setSuggest(null)
      return
    }
    const probe = range.cloneRange()
    probe.collapse(true)
    let rect = probe.getBoundingClientRect()
    if (!rect || (rect.x === 0 && rect.y === 0)) rect = el?.getBoundingClientRect() ?? rect
    const rootRect = root.getBoundingClientRect()
    const x = clampNum(rect.left - rootRect.left, 4, Math.max(4, rootRect.width - 268))
    const y = rect.bottom - rootRect.top + 4
    setSuggest((prev) => {
      if (prev && prev.query === m[1] && Math.abs(prev.x - x) < 2 && Math.abs(prev.y - y) < 2) return prev
      if (!prev || prev.query !== m[1]) setSuggestIndex(0)
      return { query: m[1], x, y }
    })
  }

  /** 采纳候选：把光标前的 `[[查询词` 整段换成 `[[标题]]`，再让 Vditor 感知这次 DOM 改动 */
  const pickSuggestion = (title: string) => {
    const host = hostRef.current
    const sel = window.getSelection()
    setSuggest(null)
    if (!host || !sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    const node = range.startContainer
    if (node.nodeType !== Node.TEXT_NODE || !host.contains(node)) return
    const value = node.nodeValue ?? ''
    const upto = value.slice(0, range.startOffset)
    const m = upto.match(WIKI_OPEN_RE)
    if (!m) return
    // 工具栏插入的是成对的空括号：光标后面紧跟的 `]]` 要一起吃进替换范围，
    // 否则选完候选会变成 `[[标题]]]]`（多出一对右括号）。Vditor 的 <wbr> 会把
    // `[[查询]]` 拆成 `[[查询` + `]]` 两个文本节点，所以要继续往后找一段。
    const trailing = value.slice(range.startOffset).startsWith(']]') ? 2 : 0
    let endNode: Node = node
    let endOffset = range.startOffset + trailing
    if (!trailing) {
      const after = nextTextNode(node)
      if (after && after.data.startsWith(']]')) {
        endNode = after
        endOffset = 2
      }
    }
    const r = document.createRange()
    r.setStart(node, range.startOffset - m[0].length)
    r.setEnd(endNode, endOffset)
    r.deleteContents()
    const tn = document.createTextNode(`[[${title}]]`)
    r.insertNode(tn)
    const after = document.createRange()
    after.setStartAfter(tn)
    after.collapse(true)
    sel.removeAllRanges()
    sel.addRange(after)
    // 通知 Vditor 重新序列化（它监听的是 contenteditable 上的 input 事件）
    host.querySelector('.vditor-reset')?.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /** 工具栏「双链」：只插入一对空括号，光标落在中间，标题交给用户输入或从补全里选。
   *  以前直接插 `[[笔记标题]]`：它立刻被装饰成「缺失笔记」的芯片，点一下（哪怕只是想放光标）
   *  就会按这个占位标题新建一篇笔记 —— 用户要的只是一对中括号。 */
  const insertWikiPair = () => {
    const vditor = vditorRef.current
    if (!vditor) return
    setSuggest(null)
    vditor.insertValue('[[]]')
    vditor.focus()
    // 光标从 `]]` 之后退回到左右括号中间。Vditor 用 <wbr> 保存/恢复光标，插入后光标可能
    // 落在文本节点里、也可能落在 <p> 的元素偏移上；统一按「编辑区拼接文本」算出位置再定位。
    const caretBetween = () => {
      const sel = window.getSelection()
      const editor = hostRef.current?.querySelector<HTMLElement>('.vditor-reset')
      if (!sel || sel.rangeCount === 0 || !editor) return false
      const range = sel.getRangeAt(0)
      if (!editor.contains(range.startContainer)) return false
      const before = range.cloneRange()
      before.setStart(editor, 0)
      const text = before.toString()
      if (!text.endsWith(']]')) return false
      const target = text.length - 2
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
      let acc = 0
      let node = walker.nextNode()
      while (node) {
        const len = (node as Text).data.length
        if (target <= acc + len) {
          const between = document.createRange()
          between.setStart(node, target - acc)
          between.collapse(true)
          sel.removeAllRanges()
          sel.addRange(between)
          return true
        }
        acc += len
        node = walker.nextNode()
      }
      return false
    }
    // Vditor 只在处理 input 时才用 <wbr> 记住光标；手动挪完光标后补一次 input，
    // 让「光标停在 [[ 与 ]] 中间」进入它自己的渲染/还原流程，之后异步重排不会把光标推回 ]] 之后。
    const applyCaret = () => {
      if (!caretBetween()) return false
      hostRef.current?.querySelector('.vditor-reset')?.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    }
    // Vditor 的渲染是分阶段的：第一次没找到文本节点就等下一帧再试一次
    if (!applyCaret()) requestAnimationFrame(applyCaret)
  }

  /** 在「编辑区拼接文本」的坐标系里，把刚插入文本的 [start, end) 区间设为选区。
   *  依据是光标前文本必须以 inserted 结尾（插入恰好落在光标前）；Vditor 的 <wbr> 会拆文本节点，
   *  所以要按拼接文本的绝对偏移走一遍文本节点。重排是分阶段的，第一次没找齐就下一帧再试。 */
  const selectInsertedRange = (inserted: string, start: number, end: number) => {
    const apply = () => {
      const sel = window.getSelection()
      const editor = hostRef.current?.querySelector<HTMLElement>('.vditor-reset')
      if (!sel || sel.rangeCount === 0 || !editor) return false
      const caret = sel.getRangeAt(0)
      if (!editor.contains(caret.startContainer)) return false
      const uptoCaret = document.createRange()
      uptoCaret.setStart(editor, 0)
      uptoCaret.setEnd(caret.startContainer, caret.startOffset)
      const text = uptoCaret.toString()
      if (!text.endsWith(inserted)) return false
      const from = text.length - inserted.length
      const anchorOffset = from + start
      const focusOffset = from + end
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
      let acc = 0
      let anchor: { node: Text; offset: number } | null = null
      let focus: { node: Text; offset: number } | null = null
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        const len = node.data.length
        if (!anchor && anchorOffset <= acc + len) anchor = { node, offset: anchorOffset - acc }
        if (!focus && focusOffset <= acc + len) {
          focus = { node, offset: focusOffset - acc }
          break
        }
        acc += len
      }
      if (!anchor || !focus) return false
      const range = document.createRange()
      range.setStart(anchor.node, anchor.offset)
      range.setEnd(focus.node, focus.offset)
      sel.removeAllRanges()
      sel.addRange(range)
      return true
    }
    if (!apply()) requestAnimationFrame(apply)
  }

  const insertInlineMarker = (marker: '~' | '^' | '==') => {
    const vditor = vditorRef.current
    if (!vditor) return
    const sel = window.getSelection()
    const range = sel?.rangeCount ? sel.getRangeAt(0) : null
    const selected = range && hostRef.current?.contains(range.commonAncestorContainer) ? sel?.toString() ?? '' : ''
    const start = range?.startContainer
    const startElement = start instanceof Element ? start : start?.parentElement
    const tag = marker === '~' ? 'sub' : marker === '^' ? 'sup' : 'mark'
    const formatted = startElement?.closest(tag)
    if (range && formatted?.getAttribute('data-marker') === marker && (!selected || selected === formatted.textContent)) {
      range.selectNode(formatted)
      range.deleteContents()
      vditor.insertValue(formatted.textContent ?? '')
      vditor.focus()
      return
    }
    const inserted = `${marker}${selected || ' '}${marker}`
    if (selected && range) range.deleteContents()
    vditor.insertValue(inserted)
    vditor.focus()
    if (!selected) selectInsertedRange(inserted, marker.length, marker.length + 1)
  }

  /** 工具栏「行内公式」：插入 `$ $` 并选中中间的空格，打字直接替换成公式，得到干净的 `$x$`。
   *  （`$ $` 因开括号后是空格不会被当成公式，选中态替换成 `$x$` 才会解析；若只挪开光标，
   *  留下的 `$ $` 是普通文本，无害。） */
  const insertInlineMath = () => {
    const vditor = vditorRef.current
    if (!vditor) return
    vditor.insertValue('$ $')
    vditor.focus()
    selectInsertedRange('$ $', 1, 2)
  }

  /** 工具栏「公式块」：在当前块之后另起一行插入空公式块（Md2VditorDOM 产出真正的 math-block，
   *  光标落进隐藏源码，Vditor 会自动弹出公式编辑浮层），用户直接输入 LaTeX。 */
  const insertMathBlock = () => {
    const vditor = vditorRef.current
    if (!vditor) return
    vditor.insertMD('$$\n\n$$')
    vditor.focus()
  }

  const decorate = () => {
    const root = hostRef.current?.querySelector('.vditor-wysiwyg')
    if (!root) return
    decorateWikilinks(root as HTMLElement, navRef.current.notes)
    // vault 插图（./attachments/img-…）：把编辑器渲染出的相对路径换成 blob URL
    resolveNoteImages(root as HTMLElement)
    if (root.querySelector('.vditor-wysiwyg__block[data-type^="math-"]')) {
      hydrateMathNow(root as HTMLElement)
    }
  }

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    ensureStyles()
    let disposed = false
    const wikiItem: IMenuItem = {
      name: 'wiki', tip: '双链', icon: WIKI_ICON,
      click: insertWikiPair,
    }
    const inlineMathItem: IMenuItem = {
      name: 'math-inline', tip: '行内公式', icon: INLINE_MATH_ICON,
      click: insertInlineMath,
    }
    const mathBlockItem: IMenuItem = {
      name: 'math-block', tip: '公式块（另起一行）', icon: MATH_BLOCK_ICON,
      click: insertMathBlock,
    }
    const markerItems: IMenuItem[] = [
      { name: 'subscript', tip: '下标（Ctrl+=）', icon: SUBSCRIPT_ICON, click: () => insertInlineMarker('~') },
      { name: 'superscript', tip: '上标（Ctrl+Shift+=）', icon: SUPERSCRIPT_ICON, click: () => insertInlineMarker('^') },
      { name: 'highlight', tip: '高亮（Ctrl+Shift+H）', icon: HIGHLIGHT_ICON, click: () => insertInlineMarker('==') },
    ]
    const vditor = new Vditor(el, {
      mode: 'wysiwyg',
      value: legacySubSupToMarkdown(value),
      cdn: 'vditor',
      lang: 'zh_CN',
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'classic',
      cache: { enable: false },
      // 关掉 Vditor 自带的「内容列居中」排版（它会把工具栏推到中间），改由 CSS 做 Word 式左对齐
      preview: {
        maxWidth: 10000,
        markdown: { mark: true, sup: true, sub: true },
        // inlineDigit 允许 `$10\\log…$` 这类以数字开头的行内公式。渲染由本应用内置的 KaTeX
        // 完成（MutationObserver → hydrateVditorMath）；给 Vditor 一个它认不得的引擎名让它
        // 跳过自带 CDN 加载 —— 本部署没有 dist/js/katex，那个脚本必然 404，而且每次输入
        // 重建块都会重复往 <head> 挂一条必然失败的 <script>。
        math: { engine: 'none', inlineDigit: true } as unknown as IMath,
      },
      toolbar: [...TOOLBAR_BASE.slice(0, 12), inlineMathItem, mathBlockItem, wikiItem, ...markerItems, ...TOOLBAR_BASE.slice(12)],
      link: {
        // 外部链接交给系统浏览器；编辑区内不做应用内跳转
        click: (bom) => {
          const href = bom.getAttribute('href')
          if (href && /^https?:\/\//.test(href)) window.open(href, '_blank', 'noopener')
        },
      },
      upload: {
        // 粘贴/拖入的图片自定义落盘：存进 vault 的 attachments/（短文件名），正文只写短路径。
        // 不接这个 handler，Vditor 会把图片内嵌成 base64 data: URL，一张截图就把正文撑爆。
        handler: (async (files: File[]) => {
          const images = files.filter((f) => f.type.startsWith('image/'))
          if (images.length === 0) return '只支持插入图片文件'
          try {
            const { saveNoteImage } = await import('@/lib/noteImages')
            for (const f of images) {
              const rel = await saveNoteImage(f)
              vditorRef.current?.insertValue(`![图片](${rel})\n`)
            }
            return null
          } catch (e) {
            return e instanceof Error ? e.message : '插图保存失败'
          }
          // Vditor 的声明是 Promise<string> | Promise<null> 的联合而不是 Promise<string|null>
        }) as (files: File[]) => Promise<null>,
      },
      input: (v) => {
        lastEmittedRef.current = v
        onChangeRef.current(v)
      },
      after: () => {
        if (disposed) return
        setReady(true)
      },
    })
    vditorRef.current = vditor
    return () => {
      disposed = true
      setReady(false)
      vditorRef.current = null
      vditor.destroy()
    }
    // 组件以 key={note.id} 按笔记重挂载，这里只初始化一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 外部写入（同步等）才回写编辑器，避免打字中被自己的 onChange 回写打断光标
  useEffect(() => {
    if (!ready) return
    if (value === lastEmittedRef.current) return
    lastEmittedRef.current = value
    vditorRef.current?.setValue(legacySubSupToMarkdown(value))
  }, [value, ready])

  // Vditor 的渲染/重排全是异步多阶段的（输入、代码高亮、setValue 都会改写 DOM）。
  // 用 MutationObserver 在任意改写后补装饰；装饰本身幂等，不会死循环。
  // 公式必须同步补回（微任务先于绘制）：等 rAF 的话中间会闪过一帧未渲染的 LaTeX 源码，
  // 含公式的行高先塌后涨 —— 这就是在行内公式附近打字时看到的抖动。
  useEffect(() => {
    if (!ready) return
    const root = hostRef.current?.querySelector('.vditor-wysiwyg')
    if (!root) return
    let scheduled = false
    const observer = new MutationObserver(() => {
      if (root.querySelector('.vditor-wysiwyg__block[data-type^="math-"]')) {
        hydrateMathNow(root as HTMLElement)
      }
      if (scheduled) return
      scheduled = true
      requestAnimationFrame(() => {
        scheduled = false
        decorate()
      })
    })
    observer.observe(root, { childList: true, subtree: true })
    decorate()
    return () => observer.disconnect()
  }, [ready])

  // 阅读主题 → Vditor 内容主题；夜读类主题或应用暗黑模式下整个编辑器（外壳+内容）转深色
  useEffect(() => {
    if (!ready) return
    const dark = resolvedTheme === 'dark' || theme === 'night' || theme === 'vue-night'
    vditorRef.current?.setTheme(dark ? 'dark' : 'classic', contentThemeFor(theme, resolvedTheme === 'dark'))
  }, [theme, resolvedTheme, ready])

  // 自定义 Typora CSS：选择器加作用域前缀后注入，仅影响编辑器内容区
  useEffect(() => {
    if (theme !== 'custom' || !customCss.trim()) return
    const style = document.createElement('style')
    style.dataset.kgVditorCustom = ''
    style.textContent = scopeCss(customCss, '.kg-vditor .vditor-wysiwyg .vditor-reset')
    document.head.appendChild(style)
    return () => style.remove()
  }, [theme, customCss])

  // [[ 补全：输入/点击/按键后重查光标；滚动时直接收起（位置会漂）
  useEffect(() => {
    if (!ready) return
    const el = hostRef.current
    if (!el) return
    let scheduled = false
    const onEditEvent = () => {
      if (scheduled) return
      scheduled = true
      requestAnimationFrame(() => {
        scheduled = false
        refreshSuggest()
      })
    }
    const onScroll = () => setSuggest(null)
    el.addEventListener('input', onEditEvent)
    el.addEventListener('keyup', onEditEvent)
    el.addEventListener('click', onEditEvent)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      el.removeEventListener('input', onEditEvent)
      el.removeEventListener('keyup', onEditEvent)
      el.removeEventListener('click', onEditEvent)
      window.removeEventListener('scroll', onScroll, true)
    }
    // refreshSuggest 只读 ref/state setter，闭包稳定
  }, [ready])

  // 下拉展开时的键盘导航：↑↓ 选、Enter/Tab 采纳、Esc 收起（捕获阶段拦截，别让 Vditor 当成换行）
  useEffect(() => {
    if (!ready || !suggest || suggestCandidates.length === 0) return
    const el = hostRef.current
    if (!el) return
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        setSuggestIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : suggestCandidates.length - 1)) % suggestCandidates.length)
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        pickSuggestion((suggestCandidates[suggestIndex] ?? suggestCandidates[0]).title)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setSuggest(null)
      }
    }
    el.addEventListener('keydown', onKeydown, true)
    return () => el.removeEventListener('keydown', onKeydown, true)
    // pickSuggestion 只读 ref，闭包稳定
  }, [ready, suggest, suggestCandidates, suggestIndex])

  // 标题、行内格式和表格边界快捷键都转发给 Vditor 自己的命令，存储与撤销仍由它处理。
  useEffect(() => {
    if (!ready) return
    const el = hostRef.current
    if (!el) return
    let disposed = false
    const onKeydown = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return
      const editor = el.querySelector('.vditor-reset')
      if (!editor) return
      const node = sel.anchorNode
      const cell = (node instanceof Element ? node : node?.parentElement)?.closest('td, th') as HTMLTableCellElement | null

      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && cell) {
        const row = cell.parentElement as HTMLTableRowElement
        const table = row.closest('table') as HTMLTableElement
        if (table.rows[table.rows.length - 1] !== row || row.cells[row.cells.length - 1] !== cell) return
        e.preventDefault()
        e.stopPropagation()
        const tableIndex = [...editor.querySelectorAll('table')].indexOf(table)
        const rowCount = table.rows.length
        editor.dispatchEvent(new KeyboardEvent('keydown', {
          key: '=', code: 'Equal', ctrlKey: true, bubbles: true, cancelable: true,
        }))
        const focusNewRow = () => {
          if (disposed) return
          const current = editor.querySelectorAll('table')[tableIndex]
          if (current && current.rows.length > rowCount) {
            const next = current.rows[current.rows.length - 1].cells[cell.cellIndex]
            const range = document.createRange()
            range.selectNodeContents(next)
            range.collapse(false)
            sel.removeAllRanges()
            sel.addRange(range)
            return
          }
          requestAnimationFrame(focusNewRow)
        }
        requestAnimationFrame(focusNewRow)
        return
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !cell) {
        const marker = e.code === 'Equal' ? (e.shiftKey ? 'superscript' : 'subscript')
          : e.shiftKey && e.key.toLowerCase() === 'h' ? 'highlight' : null
        if (marker) {
          e.preventDefault()
          e.stopPropagation()
          el.querySelector<HTMLElement>(`.vditor-toolbar button[data-type="${marker}"]`)?.click()
        }
        return
      }

      // Vditor 只实现了 Ctrl+Alt+1…6；Ctrl+1…8 留给浏览器切标签页。
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const m = /^(?:Digit|Numpad)([1-6])$/.exec(e.code)
      if (!m) return
      e.preventDefault()
      e.stopPropagation()
      editor.dispatchEvent(new KeyboardEvent('keydown', {
        key: m[1], code: `Digit${m[1]}`, ctrlKey: true, altKey: true, bubbles: true, cancelable: true,
      }))
    }
    el.addEventListener('keydown', onKeydown, true)
    return () => {
      disposed = true
      el.removeEventListener('keydown', onKeydown, true)
    }
  }, [ready])

  // ---- 选中文字浮出排版条（Word 的迷你工具栏）----
  // 只在桌面宽度、选区落在正文里且不在代码块时出现；按下鼠标到松开之间不显示（拖动选区时不该闪）。
  // 滚动/改窗口大小直接收起：坐标是视口坐标，位置会漂。
  useEffect(() => {
    if (!ready) return
    const host = hostRef.current
    if (!host) return
    let dragging = false
    let frame = 0

    const measure = () => {
      if (window.innerWidth < 768) return null
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
      const range = sel.getRangeAt(0)
      if (!host.contains(range.commonAncestorContainer)) return null
      const start = range.startContainer
      const el = start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement
      if (el?.closest('code, .vditor-wysiwyg__pre, [data-type=code-block]')) return null
      const rects = range.getClientRects()
      const rect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect()
      if (!rect || (!rect.width && !rect.height)) return null
      const left = clampNum(
        rect.left + rect.width / 2,
        BUBBLE_HALF_WIDTH + 8,
        Math.max(BUBBLE_HALF_WIDTH + 8, window.innerWidth - BUBBLE_HALF_WIDTH - 8),
      )
      const below = rect.top < BUBBLE_FLIP_TOP
      return { left, top: below ? rect.bottom + BUBBLE_GAP : rect.top - BUBBLE_GAP, below }
    }

    const refresh = () => {
      if (dragging) { setBubble(null); return }
      setBubble(measure())
    }
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; refresh() })
    }
    const hide = () => setBubble(null)
    const onSelectionChange = () => { if (!dragging) schedule() }
    const onMouseDown = (e: MouseEvent) => {
      if (bubbleRef.current?.contains(e.target as Node)) return
      dragging = true
      hide()
    }
    const onMouseUp = (e: MouseEvent) => {
      if (bubbleRef.current?.contains(e.target as Node)) return
      dragging = false
      schedule()
    }
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('mouseup', onMouseUp, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('mouseup', onMouseUp, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [ready])

  // 双链点击 = 应用内跳转（与经典预览一致）：已有笔记直接打开（含自身，等于无操作），否则按标题新建
  const handleHostClick = (e: React.MouseEvent) => {
    const span = (e.target as HTMLElement).closest?.('.kg-wiki') as HTMLElement | null
    if (!span) return
    e.preventDefault()
    const title = span.dataset.title ?? (span.textContent ?? '').replace(/^\[\[|\]\]\??$/g, '')
    if (!title) return
    const { onOpenNote: open, onCreateNote: create, notes: all } = navRef.current
    const target = wikiTarget(title).toLowerCase()
    const found = all.find((n) => n.title.trim().toLowerCase() === target)
    if (found) open(found.id)
    else if (target) create(title)
  }

  return (
    <div ref={rootRef} className={flow ? 'relative flex flex-col' : 'relative flex min-h-0 flex-1 flex-col'} data-testid="wysiwyg-editor">
      <div ref={hostRef} className={flow ? 'kg-vditor kg-vditor-flow' : 'kg-vditor min-h-0 flex-1'} onClick={handleHostClick} />
      {suggest && suggestCandidates.length > 0 && (
        <div
          className="absolute z-20 max-h-60 w-64 overflow-y-auto rounded-md border bg-popover shadow-md"
          style={{ left: suggest.x, top: suggest.y }}
          role="listbox"
          aria-label="匹配笔记"
        >
          {suggestCandidates.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={i === suggestIndex}
              // mousedown 拦住默认行为：保住编辑器里的光标/选区，pickSuggestion 才能找到 `[[查询词`
              onMouseDown={(e) => {
                e.preventDefault()
                pickSuggestion(c.title)
              }}
              onMouseEnter={() => setSuggestIndex(i)}
              className={`block w-full truncate px-3 py-1.5 text-left text-sm hover:bg-accent ${
                i === suggestIndex ? 'bg-accent' : ''
              }`}
            >
              {c.title}
            </button>
          ))}
        </div>
      )}
      {bubble && (
        <div
          ref={bubbleRef}
          data-testid="wysiwyg-bubble"
          role="toolbar"
          aria-label="选中文字排版"
          className="fixed z-40 hidden items-center gap-0.5 rounded-lg border bg-popover p-1 shadow-lg md:flex"
          style={{
            left: bubble.left,
            top: bubble.top,
            transform: bubble.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
          }}
          // 拦住默认行为：点按钮时不把焦点/选区从正文里抢走，Vditor 才能对当前选区生效
          onMouseDown={(e) => e.preventDefault()}
        >
          {BUBBLE_BUTTONS.map((item) => (
            <span key={item.label} className="flex items-center">
              <button
                type="button"
                title={item.label}
                aria-label={item.label}
                className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => {
                  // 直接点 Vditor 工具栏上的同名按钮：格式化、撤销栈、序列化都仍由它负责。
                  // Vditor 只在 click/keyup 时刷新按钮的可用状态（拖选文本不会触发），可能残留
                  // 「在代码块里时被禁用」的 class；这里按「正文里有选区」的事实先解禁再点。
                  const target = hostRef.current?.querySelector<HTMLElement>(item.selector)
                  if (target) {
                    target.classList.remove('vditor-menu--disabled')
                    target.click()
                  }
                  setBubble(null)
                }}
              >
                {item.icon}
              </button>
              {item.divider && <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
