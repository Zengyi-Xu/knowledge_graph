import { rtfEscape, wrapRtfDocument } from '@/lib/rtfField'

function plainTextRtf(text: string): string {
  return wrapRtfDocument(text.split(/\r\n?|\n/).map(rtfEscape).join('\\par '))
}

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  textarea.setSelectionRange(0, text.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
    previous?.focus()
  }
}

export async function writePlainTextClipboard(text: string): Promise<void> {
  const desktop = typeof window === 'undefined' ? undefined : window.knowledgeGraphDesktop
  if (desktop?.writeClipboardRtf) {
    try {
      const result = await desktop.writeClipboardRtf(plainTextRtf(text), text)
      if (!result?.error) return
    } catch {
      // 原生通道不可用时继续尝试页面内复制。
    }
  }

  if (typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // 权限或焦点不足时继续尝试旧式复制。
    }
  }

  if (legacyCopy(text)) return
  throw new Error('原生、浏览器与旧式剪贴板通道均不可用')
}
