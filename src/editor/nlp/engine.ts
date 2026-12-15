import type { EditorIssue } from '../../db/schema'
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
}

function dedupe(issues: EditorIssue[]): EditorIssue[] {
  const seen = new Set<string>()
  const out: EditorIssue[] = []
  for (const iss of issues) {
    if (seen.has(iss.id)) continue
    // Prefer earlier (mechanical/precision) over overlapping later same quote+p
    const key = `${iss.p}|${iss.quote}`
    if (seen.has(key) && iss.type === 'style') continue
    seen.add(iss.id)
    seen.add(key)
    out.push(iss)
  }
  return out
}

/** Local grammar engine (safe to call from a worker or Node). */
export async function runLocalEngine(input: EngineInput): Promise<EditorIssue[]> {
  const { paragraphs, knownWords, settings, signal, onProgress } = input
  const all: EditorIssue[] = []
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
    all.push(...await retextChecks(para.index, para.text, settings))
    all.push(...await compromiseChecks(para.index, para.text, settings))

    onProgress?.(i + 1, total)
  }

  return dedupe(all)
}
