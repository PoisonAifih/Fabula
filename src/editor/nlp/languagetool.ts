import type { EditorIssue, EditorIssueType } from '../../db/schema'
import { issueId, type Paragraph } from '../paragraphs'
import { dialogueRanges } from './dialogue'
import type { EnglishVariant } from './settings'

export const PUBLIC_LT_BASE = 'https://api.languagetool.org'
const LT_KEY = 'fabula.grammar.lt'
const MAX_BATCH_CHARS = 8_000
const MIN_GAP_MS = 3_500
const MAX_RETRIES = 5

export type LanguageToolConfig = {
  /** Server base URL (no /v2/check). Empty = disabled. */
  url: string
  /** User confirmed sending text to the public service (device-local). */
  publicConfirmed: boolean
}

function defaults(): LanguageToolConfig {
  return { url: '', publicConfirmed: false }
}

export function getLanguageToolConfig(): LanguageToolConfig {
  try {
    const raw = localStorage.getItem(LT_KEY)
    if (!raw) return defaults()
    const j = JSON.parse(raw) as Partial<LanguageToolConfig>
    return {
      url: typeof j.url === 'string' ? j.url.trim() : '',
      publicConfirmed: !!j.publicConfirmed,
    }
  } catch {
    return defaults()
  }
}

export function setLanguageToolConfig(next: LanguageToolConfig) {
  try {
    localStorage.setItem(LT_KEY, JSON.stringify({
      url: next.url.trim(),
      publicConfirmed: !!next.publicConfirmed,
    }))
  } catch { /* */ }
}

export function isPublicLanguageToolUrl(url: string): boolean {
  try {
    const u = new URL(url.trim())
    return u.hostname === 'api.languagetool.org' || u.hostname === 'languagetool.org'
  } catch {
    return /api\.languagetool\.org/i.test(url)
  }
}

export function normalizeLanguageToolBase(url: string): string {
  let u = url.trim().replace(/\/+$/, '')
  u = u.replace(/\/v2\/check$/i, '').replace(/\/v2$/i, '')
  return u
}

function checkUrl(base: string): string {
  return `${normalizeLanguageToolBase(base)}/v2/check`
}

function mapCategory(catId: string | undefined, ruleId: string | undefined): EditorIssueType {
  const c = (catId ?? '').toUpperCase()
  const r = (ruleId ?? '').toUpperCase()
  if (c === 'TYPOS' || r.includes('MORFOLOGIK') || r.includes('HUNSPELL')) return 'spelling'
  if (c === 'PUNCTUATION' || c === 'TYPOGRAPHY') return 'punctuation'
  if (c === 'STYLE' || c === 'REDUNDANCY' || c === 'CLARITY' || c === 'CREATIVE_WRITING') {
    return c === 'CLARITY' ? 'clarity' : 'style'
  }
  return 'grammar'
}

type LtMatch = {
  message?: string
  shortMessage?: string
  offset: number
  length: number
  replacements?: { value: string }[]
  rule?: { id?: string; category?: { id?: string; name?: string } }
}

type LtResponse = { matches?: LtMatch[] }

/** Build LT data XML so dialogue spans are ignored when checkDialogue is off. */
export function buildLtDataXml(text: string, maskDialogue: boolean): string | null {
  if (!maskDialogue) return null
  const ranges = dialogueRanges(text)
  if (!ranges.length) return null
  let xml = '<?xml version="1.0"?><data>'
  let cursor = 0
  for (const r of ranges) {
    if (r.start > cursor) {
      xml += `<text>${escapeXml(text.slice(cursor, r.start))}</text>`
    }
    xml += `<markup>${escapeXml(text.slice(r.start, r.end))}</markup>`
    cursor = r.end
  }
  if (cursor < text.length) {
    xml += `<text>${escapeXml(text.slice(cursor))}</text>`
  }
  xml += '</data>'
  return xml
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'))
      return
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException('Cancelled', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function batchParagraphs(paragraphs: Paragraph[]): Paragraph[][] {
  const batches: Paragraph[][] = []
  let cur: Paragraph[] = []
  let size = 0
  for (const p of paragraphs) {
    const add = p.text.length + 2
    if (cur.length && size + add > MAX_BATCH_CHARS) {
      batches.push(cur)
      cur = []
      size = 0
    }
    cur.push(p)
    size += add
  }
  if (cur.length) batches.push(cur)
  return batches
}

function joinBatch(batch: Paragraph[]): { text: string; map: { p: number; start: number; end: number }[] } {
  const map: { p: number; start: number; end: number }[] = []
  const parts: string[] = []
  let offset = 0
  for (let i = 0; i < batch.length; i++) {
    const para = batch[i]!
    if (i > 0) {
      parts.push('\n\n')
      offset += 2
    }
    const start = offset
    parts.push(para.text)
    offset += para.text.length
    map.push({ p: para.index, start, end: offset })
  }
  return { text: parts.join(''), map }
}

function locateParagraph(
  map: { p: number; start: number; end: number }[],
  offset: number,
  length: number,
): { p: number; localOffset: number } | null {
  const end = offset + length
  for (const m of map) {
    if (offset >= m.start && end <= m.end) {
      return { p: m.p, localOffset: offset - m.start }
    }
  }
  return null
}

export function matchesToIssues(
  matches: LtMatch[],
  _text: string,
  map: { p: number; start: number; end: number }[],
  paraByIndex: Map<number, string>,
): EditorIssue[] {
  const out: EditorIssue[] = []
  for (const m of matches) {
    if (m.length <= 0) continue
    const located = locateParagraph(map, m.offset, m.length)
    if (!located) continue
    const paraText = paraByIndex.get(located.p) ?? ''
    const quote = paraText.slice(located.localOffset, located.localOffset + m.length)
    if (!quote || !paraText.includes(quote)) continue
    const replacement = m.replacements?.[0]?.value ?? quote
    const type = mapCategory(m.rule?.category?.id, m.rule?.id)
    const why = (m.shortMessage || m.message || 'LanguageTool').trim()
    out.push({
      id: issueId(located.p, type, quote),
      p: located.p,
      quote,
      replacement,
      type,
      why,
    })
  }
  return out
}

async function postCheck(opts: {
  base: string
  text: string
  language: string
  dataXml: string | null
  signal?: AbortSignal
  onStatus?: (msg: string) => void
}): Promise<LtMatch[]> {
  const body = new URLSearchParams()
  body.set('language', opts.language)
  if (opts.dataXml) {
    body.set('data', opts.dataXml)
  } else {
    body.set('text', opts.text)
  }

  let attempt = 0
  while (true) {
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const res = await fetch(checkUrl(opts.base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: opts.signal,
    })
    if (res.status === 429) {
      attempt++
      if (attempt > MAX_RETRIES) throw new Error('LanguageTool rate limited. Try again later.')
      const wait = Math.min(60_000, 2_000 * 2 ** (attempt - 1))
      opts.onStatus?.('rate limited, retrying')
      await sleep(wait, opts.signal)
      continue
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`LanguageTool ${res.status}${detail ? `: ${detail.slice(0, 120)}` : ''}`)
    }
    const json = (await res.json()) as LtResponse
    return json.matches ?? []
  }
}

export async function runLanguageTool(opts: {
  paragraphs: Paragraph[]
  variant: EnglishVariant
  checkDialogue: boolean
  baseUrl: string
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  onStatus?: (msg: string) => void
}): Promise<EditorIssue[]> {
  const base = normalizeLanguageToolBase(opts.baseUrl)
  if (!base) return []

  const batches = batchParagraphs(opts.paragraphs.filter((p) => p.text.trim()))
  const total = Math.max(1, batches.length)
  const all: EditorIssue[] = []
  const paraByIndex = new Map(opts.paragraphs.map((p) => [p.index, p.text]))
  const language = opts.variant === 'en-GB' ? 'en-GB' : 'en-US'
  let lastAt = 0

  for (let i = 0; i < batches.length; i++) {
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const elapsed = Date.now() - lastAt
    if (i > 0 && elapsed < MIN_GAP_MS) {
      await sleep(MIN_GAP_MS - elapsed, opts.signal)
    }
    const batch = batches[i]!
    const { text, map } = joinBatch(batch)
    const dataXml = buildLtDataXml(text, !opts.checkDialogue)
    lastAt = Date.now()
    const matches = await postCheck({
      base,
      text,
      language,
      dataXml,
      signal: opts.signal,
      onStatus: opts.onStatus,
    })
    all.push(...matchesToIssues(matches, text, map, paraByIndex))
    opts.onProgress?.(i + 1, total)
  }

  return all
}

/** Merge local + LanguageTool; overlapping quotes prefer LanguageTool. */
export function mergeWithLanguageTool(local: EditorIssue[], lt: EditorIssue[]): EditorIssue[] {
  const out: EditorIssue[] = []
  const usedLocal = new Set<string>()

  for (const iss of lt) {
    out.push(iss)
    for (const loc of local) {
      if (loc.p !== iss.p) continue
      if (loc.quote === iss.quote
        || iss.quote.includes(loc.quote)
        || loc.quote.includes(iss.quote)) {
        usedLocal.add(loc.id)
      }
    }
  }

  for (const loc of local) {
    if (usedLocal.has(loc.id)) continue
    if (out.some((i) => i.id === loc.id)) continue
    out.push(loc)
  }
  return out
}
