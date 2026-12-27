import type { EngineIssue } from '../../db/schema'
import { offlineChecks } from '../offline'
import { issueId, type Paragraph } from '../paragraphs'
import { compromiseChecks } from './compromiseRules'
import { modelChecks } from './model/model'
import { findNames } from './names'
import { precisionChecks } from './precision'
import { retextChecks } from './retextRules'
import type { GrammarSettings } from './settings'
import { spellingChecks } from './spelling'

export type EngineInput = {
  paragraphs: Paragraph[]
  knownWords: string[]
  settings: GrammarSettings
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  /** Marks while writing: mistakes only, every occurrence, with offsets. */
  live?: boolean
}

function dedupe(issues: EngineIssue[], live: boolean): EngineIssue[] {
  const seen = new Set<string>()
  const out: EngineIssue[] = []
  for (const iss of issues) {
    if (live) {
      const at = `${iss.id}|${iss.start}`
      if (!seen.has(at)) out.push(iss)
      seen.add(at)
      continue
    }
    if (seen.has(iss.id)) continue
    // Prefer earlier (mechanical/precision) over overlapping later same quote+p
    const key = `${iss.p}|${iss.quote}`
    if (seen.has(key) && iss.type === 'style') continue
    seen.add(iss.id)
    seen.add(key)
    const { start: _start, fixes: _fixes, ...plain } = iss
    out.push(plain)
  }
  return out
}

function apostropheMix(paragraphs: Paragraph[]): EngineIssue[] {
  const count = (re: RegExp) => paragraphs.reduce((n, x) => n + (x.text.match(re)?.length ?? 0), 0)
  const straight = count(/(?<=\p{L})'(?=\p{L})/gu)
  const curly = count(/(?<=\p{L})\u2019(?=\p{L})/gu)
  if (!straight || !curly) return []
  const [odd, usual] = straight <= curly ? ["'", '\u2019'] : ['\u2019', "'"]
  const out: EngineIssue[] = []
  for (const { index: p, text } of paragraphs) {
    for (const m of text.matchAll(new RegExp(`\\p{L}+${odd}\\p{L}+`, 'gu'))) {
      const quote = m[0]
      const replacement = quote.replaceAll(odd, usual)
      out.push({
        id: issueId(p, 'mechanical', quote), p, quote, replacement, type: 'mechanical',
        why: `This chapter mostly uses ${usual === "'" ? 'straight' : 'curly'} apostrophes.`, start: m.index,
      })
    }
  }
  return out
}

/** Local grammar engine (safe to call from a worker or Node). */
export async function runLocalEngine(input: EngineInput): Promise<EngineIssue[]> {
  const { paragraphs, knownWords, settings, signal, onProgress, live = false } = input
  const all: EngineIssue[] = []
  const total = Math.max(1, paragraphs.length)
  onProgress?.(0, total)
  const known = new Set(knownWords)
  const names = findNames(paragraphs.map((x) => x.text))

  for (let i = 0; i < paragraphs.length; i++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const para = paragraphs[i]!
    all.push(...offlineChecks([para], settings.rules.sentenceSpacing))

    if (settings.rules.spelling) {
      all.push(...await spellingChecks(para.index, para.text, known, settings.variant, para.italic, names))
    }

    all.push(...precisionChecks(para.index, para.text, settings))
    all.push(...await modelChecks(para.index, para.text, settings))
    const rules = live ? { ...settings.rules, passive: false } : settings.rules
    all.push(...await retextChecks(para.index, para.text, { ...settings, rules }))
    // Tense hints are style advice, never a marked mistake.
    if (!live) all.push(...await compromiseChecks(para.index, para.text, settings))

    onProgress?.(i + 1, total)
  }

  // A chapter that mixes straight and curly apostrophes: list the odd ones out.
  // This is tidiness, not grammar, so it is never marked while writing.
  if (!live && settings.rules.contractions) all.push(...apostropheMix(paragraphs))

  return dedupe(all, live)
}
