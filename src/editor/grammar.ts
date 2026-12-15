import type { EditorIssue } from '../db/schema'
import { runNlpInWorker } from './nlp/client'
import { getGrammarSettings } from './nlp/settings'
import { paragraphsFromTipTapJson } from './paragraphs'

export async function checkGrammar(opts: {
  contentJson: string
  pastedPlain?: string
  knownWords?: string[]
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}): Promise<
  | { ok: true; issues: EditorIssue[] }
  | { ok: false; error: string; issues: EditorIssue[]; raw?: string }
> {
  let paras
  if (opts.pastedPlain != null) {
    paras = opts.pastedPlain.split(/\n\s*\n/).map((text, index) => ({ index, text }))
  } else {
    paras = paragraphsFromTipTapJson(opts.contentJson)
  }

  if (opts.signal?.aborted) {
    return { ok: false, error: 'Cancelled', issues: [] }
  }

  try {
    const issues = await runNlpInWorker({
      paragraphs: paras,
      knownWords: opts.knownWords ?? [],
      settings: getGrammarSettings(),
      signal: opts.signal,
      onProgress: opts.onProgress,
    })
    return { ok: true, issues }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      return { ok: false, error: 'Cancelled', issues: [] }
    }
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Grammar check failed',
      issues: [],
    }
  }
}
