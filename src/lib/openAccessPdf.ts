export interface OpenAccessPdfInput {
  title: string
  doi: string
  venue: string
  year?: number | ''
}

export interface DownloadedOpenAccessPdf {
  data: Uint8Array
  name: string
  sourceUrl: string
}

interface OpenAlexLocation {
  is_oa?: boolean
  pdf_url?: string | null
}

interface OpenAlexWork {
  display_name?: string
  publication_year?: number
  doi?: string | null
  best_oa_location?: OpenAlexLocation | null
  locations?: OpenAlexLocation[]
}

const MAX_PDF_BYTES = 150 * 1024 * 1024

function cleanDoi(value: string): string {
  return value.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '')
}

function arxivPdfUrl(venue: string): string | null {
  const id = venue.trim().match(/^arxiv:(.+)$/i)?.[1]?.trim()
  return id ? `https://arxiv.org/pdf/${encodeURI(id)}` : null
}

function normalizedTitle(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

function workPdfUrls(work: OpenAlexWork): string[] {
  return [...new Set([
    work.best_oa_location?.pdf_url,
    ...(work.locations ?? []).filter((location) => location.is_oa).map((location) => location.pdf_url),
  ].filter((url): url is string => typeof url === 'string' && /^https?:\/\//i.test(url)))]
}

async function findOpenAlexWork(item: OpenAccessPdfInput, fetchImpl: typeof fetch): Promise<OpenAlexWork | null> {
  const doi = cleanDoi(item.doi)
  try {
    if (doi) {
      const response = await fetchImpl(`https://api.openalex.org/works/${encodeURIComponent(`https://doi.org/${doi}`)}`)
      return response.ok ? await response.json() as OpenAlexWork : null
    }
    const wanted = normalizedTitle(item.title)
    if (wanted.length < 8) return null
    const response = await fetchImpl(`https://api.openalex.org/works?search=${encodeURIComponent(item.title.trim())}&per-page=5`)
    if (!response.ok) return null
    const data = await response.json() as { results?: OpenAlexWork[] }
    return (data.results ?? []).find((work) => {
      if (normalizedTitle(work.display_name ?? '') !== wanted) return false
      return typeof item.year !== 'number' || typeof work.publication_year !== 'number' || item.year === work.publication_year
    }) ?? null
  } catch {
    return null
  }
}

export async function openAccessPdfUrls(
  item: OpenAccessPdfInput,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const arxiv = arxivPdfUrl(item.venue)
  if (arxiv) return [arxiv]
  const work = await findOpenAlexWork(item, fetchImpl)
  return work ? workPdfUrls(work) : []
}

async function downloadInRenderer(url: string, fetchImpl: typeof fetch): Promise<DownloadedOpenAccessPdf> {
  const response = await fetchImpl(url, { headers: { Accept: 'application/pdf' } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const length = Number(response.headers.get('content-length') || 0)
  if (length > MAX_PDF_BYTES) throw new Error('PDF 超过 150 MB')
  const data = new Uint8Array(await response.arrayBuffer())
  if (data.length > MAX_PDF_BYTES) throw new Error('PDF 超过 150 MB')
  if (new TextDecoder().decode(data.subarray(0, 5)) !== '%PDF-') throw new Error('返回内容不是 PDF')
  const segment = decodeURIComponent(new URL(response.url || url).pathname.split('/').pop() || 'paper.pdf')
  return { data, name: segment.toLowerCase().endsWith('.pdf') ? segment : `${segment}.pdf`, sourceUrl: response.url || url }
}

export async function downloadOpenAccessPdf(
  item: OpenAccessPdfInput,
  fetchImpl: typeof fetch = fetch,
): Promise<DownloadedOpenAccessPdf | null> {
  const desktop = typeof window === 'undefined' ? undefined : window.knowledgeGraphDesktop
  const doi = cleanDoi(item.doi)
  if (desktop?.downloadPdf && doi) {
    try {
      const result = await desktop.downloadPdf(`https://doi.org/${doi}`)
      return { data: result.data, name: result.name, sourceUrl: result.url }
    } catch {
      // 出版方页面无权限或未暴露下载入口时，继续尝试开放获取镜像。
    }
  }

  const arxiv = arxivPdfUrl(item.venue)
  const work = arxiv ? null : await findOpenAlexWork(item, fetchImpl)
  const discoveredDoi = cleanDoi(work?.doi ?? '')
  if (desktop?.downloadPdf && !doi && discoveredDoi) {
    try {
      const result = await desktop.downloadPdf(`https://doi.org/${discoveredDoi}`)
      return { data: result.data, name: result.name, sourceUrl: result.url }
    } catch {
      // 题名检索补出 DOI 后，出版方不可访问时仍可使用该条目的 OA 地址。
    }
  }
  const urls = arxiv ? [arxiv] : work ? workPdfUrls(work) : []
  for (const sourceUrl of urls) {
    try {
      if (desktop?.downloadPdf) {
        const result = await desktop.downloadPdf(sourceUrl)
        return { data: result.data, name: result.name, sourceUrl: result.url }
      }
      return await downloadInRenderer(sourceUrl, fetchImpl)
    } catch {
      // 一个开放获取镜像失效时继续尝试下一个。
    }
  }
  return null
}
