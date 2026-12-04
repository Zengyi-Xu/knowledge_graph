'use strict'

const fs = require('node:fs')
const path = require('node:path')

const SKIP_ITEM_TYPES = new Set(['attachment', 'annotation', 'note'])
const DRAWABLE_ANNOTATION_TYPES = new Set(['highlight', 'underline'])
const VENUE_FIELDS = {
  journalArticle: ['publicationTitle'],
  conferencePaper: ['proceedingsTitle', 'publicationTitle'],
  bookSection: ['bookTitle', 'publicationTitle'],
  book: ['publisher'],
  thesis: ['university'],
  webpage: ['websiteTitle'],
  computerProgram: ['company', 'seriesTitle'],
  preprint: ['repository', 'archive'],
  document: ['publisher', 'institution'],
  report: ['institution'],
}
const DEFAULT_VENUE_FIELDS = ['publicationTitle', 'proceedingsTitle', 'bookTitle', 'websiteTitle', 'publisher', 'institution']

function value(result) {
  if (!result || !result.ok) throw new Error(result?.error || '读取 Zotero 本机 API 失败')
  return result
}

function dataOf(item) {
  return item && item.data && typeof item.data === 'object' ? item.data : {}
}

function attachmentStoredPath(data) {
  if (typeof data.path === 'string' && data.path) return data.path
  if (typeof data.filename === 'string' && data.filename && /^imported_/.test(String(data.linkMode || ''))) {
    return `storage:${data.filename}`
  }
  return ''
}

function isPdf(data) {
  return data.itemType === 'attachment' && String(data.contentType || '').toLowerCase() === 'application/pdf'
}

function noteRecord(item, parentKey) {
  const data = dataOf(item)
  return {
    key: String(data.key || item.key || ''),
    parentKey,
    html: String(data.note || ''),
    dateAdded: String(data.dateAdded || ''),
    dateModified: String(data.dateModified || ''),
    version: Number(data.version || item.version) || 0,
  }
}

function parseAnnotationPosition(raw) {
  try {
    const position = JSON.parse(String(raw || ''))
    if (!position || typeof position !== 'object' || Array.isArray(position)) return null
    const pageIndex = Number.isInteger(position.pageIndex) && position.pageIndex >= 0 ? position.pageIndex : null
    const rects = Array.isArray(position.rects)
      ? position.rects.filter((rect) => Array.isArray(rect) && rect.length === 4 && rect.every((n) => Number.isFinite(n)))
      : []
    return { pageIndex, rects }
  } catch {
    return null
  }
}

async function readLibrary(dbPath, api, resolveAttachmentPath) {
  const [itemResult, collectionResult] = await Promise.all([
    api.readAll('users/0/items'),
    api.readAll('users/0/collections'),
  ])
  const rows = value(itemResult).items
  const collections = value(collectionResult).items
  const byKey = new Map(collections.map((item) => {
    const data = dataOf(item)
    return [String(data.key || item.key || ''), data]
  }))
  const pathOf = (key, seen = new Set()) => {
    if (seen.has(key)) return ''
    seen.add(key)
    const data = byKey.get(key)
    if (!data) return ''
    const name = String(data.name || '')
    const parent = typeof data.parentCollection === 'string' ? pathOf(data.parentCollection, seen) : ''
    return parent ? `${parent}/${name}` : name
  }
  const attachmentsByParent = new Map()
  for (const item of rows) {
    const data = dataOf(item)
    if (!isPdf(data) || typeof data.parentItem !== 'string') continue
    const attachments = attachmentsByParent.get(data.parentItem) || []
    attachments.push(data)
    attachmentsByParent.set(data.parentItem, attachments)
  }
  for (const attachments of attachmentsByParent.values()) {
    attachments.sort((a, b) => String(a.dateAdded || '').localeCompare(String(b.dateAdded || '')) || String(a.key).localeCompare(String(b.key)))
  }
  const items = []
  for (const item of rows) {
    const data = dataOf(item)
    const zoteroKey = String(data.key || item.key || '')
    const title = String(data.title || '')
    if (SKIP_ITEM_TYPES.has(data.itemType) || !zoteroKey || !title) continue
    const pdfs = attachmentsByParent.get(zoteroKey) || []
    const availablePdfCount = pdfs.reduce((count, pdf) => {
      const filename = resolveAttachmentPath(dbPath, { path: attachmentStoredPath(pdf), attachmentKey: String(pdf.key || '') })
      return count + (filename && fs.existsSync(filename) ? 1 : 0)
    }, 0)
    const date = String(data.date || '')
    const year = date.match(/(\d{4})/)
    const venueFields = VENUE_FIELDS[data.itemType] || DEFAULT_VENUE_FIELDS
    items.push({
      zoteroKey,
      itemType: String(data.itemType || ''),
      title,
      doi: String(data.DOI || '').trim().toLowerCase(),
      year: year ? Number(year[1]) : null,
      venue: venueFields.map((field) => String(data[field] || '')).find((entry) => entry.trim()) || '',
      authors: (Array.isArray(data.creators) ? data.creators : []).map((creator) =>
        creator.lastName && creator.firstName
          ? `${creator.lastName}, ${creator.firstName}`
          : creator.lastName || creator.firstName || creator.name || '',
      ).filter(Boolean),
      collectionPaths: (Array.isArray(data.collections) ? data.collections : []).map((key) => pathOf(key)).filter(Boolean).sort(),
      pdfCount: pdfs.length,
      availablePdfCount,
    })
  }
  return {
    collections: collections.map((item) => pathOf(String(dataOf(item).key || item.key || ''))).filter(Boolean).sort(),
    items,
  }
}

async function resolvePdf(dbPath, zoteroKey, extraKeys, api, resolveAttachmentPath) {
  const keys = [zoteroKey, ...(Array.isArray(extraKeys) ? extraKeys : [])]
    .filter((key, index, all) => typeof key === 'string' && key && all.indexOf(key) === index)
  if (!keys.length || keys.some((key) => !/^[A-Z0-9]{8}$/i.test(key))) throw new Error('无效的 Zotero 条目 key')
  let found = false
  for (const key of keys) {
    const parent = await api.readJson(`users/0/items/${key}`)
    if (!parent.ok && parent.code === 'not-found') continue
    value(parent)
    found = true
    const children = value(await api.readAll(`users/0/items/${key}/children`)).items
    for (const child of children) {
      const data = dataOf(child)
      if (data.parentItem !== key || !isPdf(data)) continue
      const filename = resolveAttachmentPath(dbPath, {
        path: attachmentStoredPath(data),
        attachmentKey: String(data.key || child.key || ''),
      })
      if (filename && fs.existsSync(filename)) return filename
    }
  }
  if (!found) throw new Error('Zotero 中找不到这篇文献')
  throw new Error('这篇文献没有可访问的本地 PDF')
}

async function readMarkup(dbPath, zoteroKey, extraKeys, api, resolveAttachmentPath) {
  const keys = [zoteroKey, ...(Array.isArray(extraKeys) ? extraKeys : [])]
    .filter((key, index, all) => typeof key === 'string' && key && all.indexOf(key) === index)
  if (!keys.length || keys.some((key) => !/^[A-Z0-9]{8}$/i.test(key))) throw new Error('无效的 Zotero 条目 key')
  const parents = []
  const attachments = []
  const notes = []
  const seenNotes = new Set()
  for (const key of keys) {
    const found = await api.readJson(`users/0/items/${key}`)
    if (!found.ok && found.code === 'not-found') continue
    const parent = dataOf(value(found).body)
    parents.push({ key: String(parent.key || key) })
    const children = value(await api.readAll(`users/0/items/${key}/children`)).items
    for (const child of children) {
      const data = dataOf(child)
      if (data.parentItem !== key) continue
      if (isPdf(data)) {
        const attachmentKey = String(data.key || child.key || '')
        const resolved = resolveAttachmentPath(dbPath, { path: attachmentStoredPath(data), attachmentKey })
        attachments.push({
          key: attachmentKey,
          parentKey: key,
          path: resolved || '',
          fileName: resolved ? path.basename(resolved) : '',
          exists: Boolean(resolved && fs.existsSync(resolved)),
          primary: false,
        })
      } else if (data.itemType === 'note') {
        const note = noteRecord(child, key)
        if (!seenNotes.has(note.key)) {
          seenNotes.add(note.key)
          notes.push(note)
        }
      }
    }
  }
  if (!parents.length) throw new Error('Zotero 中找不到这篇文献')
  const primary = attachments.find((attachment) => attachment.exists) || null
  if (primary) primary.primary = true
  const annotations = []
  const seenAnnotations = new Set()
  const skipped = { unsupportedType: 0, missingText: 0, invalidPosition: 0, otherAttachment: 0 }
  // 本机 children 不含 annotation，parentItem 过滤也无效；必须完整分页后按附件 key 归组。
  const annotationRows = attachments.length ? value(await api.readAll('users/0/items?itemType=annotation')).items : []
  const annotationsByAttachment = new Map()
  for (const item of annotationRows) {
    const data = dataOf(item)
    if (data.itemType !== 'annotation' || typeof data.parentItem !== 'string') continue
    const rows = annotationsByAttachment.get(data.parentItem) || []
    rows.push(item)
    annotationsByAttachment.set(data.parentItem, rows)
  }
  for (const attachment of attachments) {
    const children = value(await api.readAll(`users/0/items/${attachment.key}/children`)).items
    const records = [...children, ...(annotationsByAttachment.get(attachment.key) || [])]
    for (const child of records) {
      const data = dataOf(child)
      if (data.parentItem !== attachment.key) continue
      if (data.itemType === 'note') {
        const note = noteRecord(child, attachment.key)
        if (!seenNotes.has(note.key)) {
          seenNotes.add(note.key)
          notes.push(note)
        }
        continue
      }
      if (data.itemType !== 'annotation') continue
      const key = String(data.key || child.key || '')
      if (seenAnnotations.has(key)) continue
      seenAnnotations.add(key)
      const type = String(data.annotationType || 'unknown')
      const position = parseAnnotationPosition(data.annotationPosition)
      const text = String(data.annotationText || '')
      let status = 'ok'
      if (!DRAWABLE_ANNOTATION_TYPES.has(type)) status = 'unsupported-type'
      else if (!position || position.pageIndex === null) status = 'invalid-position'
      else if (!text.trim()) status = 'missing-text'
      if (status === 'unsupported-type') skipped.unsupportedType++
      else if (status === 'invalid-position') skipped.invalidPosition++
      else if (status === 'missing-text') skipped.missingText++
      if (primary && attachment.key !== primary.key) skipped.otherAttachment++
      annotations.push({
        key,
        parentKey: attachment.parentKey,
        attachmentKey: attachment.key,
        attachmentPath: attachment.path,
        type,
        text,
        comment: String(data.annotationComment || ''),
        color: String(data.annotationColor || ''),
        pageIndex: position ? position.pageIndex : null,
        pageLabel: String(data.annotationPageLabel || ''),
        rects: position ? position.rects : [],
        status,
        dateAdded: String(data.dateAdded || ''),
        dateModified: String(data.dateModified || ''),
      })
    }
  }
  return {
    parentKeys: parents.map((parent) => parent.key),
    attachment: primary ? { ...primary } : null,
    attachments: attachments.map((attachment) => ({ ...attachment })),
    annotations,
    notes,
    skipped,
  }
}

module.exports = { readLibrary, readMarkup, resolvePdf, parseAnnotationPosition }
