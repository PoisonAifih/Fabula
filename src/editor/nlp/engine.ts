import type { EngineIssue } from '../../db/schema'
import { offlineChecks } from '../offline'
import type { Paragraph } from '../paragraphs'
import { compromiseChecks } from './compromiseRules'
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

/** Local grammar engine (safe to call from a worker or Node). */
export async function runLocalEngine(input: EngineInput): Promise<EngineIssue[]> {
  const { paragraphs, knownWords, settings, signal, onProgress, live = false } = input
  const all: EngineIssue[] = []
  const total = Math.max(1, paragraphs.length)
  onProgress?.(0, total)

  for (let i = 0; i < paragraphs.length; i++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const para = paragraphs[i]!
    const mechanical = offlineChecks([para])
    all.push(...mechanical)

    if (settings.rules.spelling) {
      all.push(...await spellingChecks(para.index, para.text, knownWords, settings.variant))
    }

    all.push(...precisionChecks(para.index, para.text, settings))
    const rules = live ? { ...settings.rules, passive: false } : settings.rules
    all.push(...await retextChecks(para.index, para.text, { ...settings, rules }))
    // Tense hints are style advice, never a marked mistake.
    if (!live) all.push(...await compromiseChecks(para.index, para.text, settings))

    onProgress?.(i + 1, total)
  }

  return dedupe(all, live)
}
