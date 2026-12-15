import type { EditorIssue } from '../db/schema'
import { offlineChecks } from './offline'
import { paragraphsFromTipTapJson } from './paragraphs'

export async function checkGrammar(opts: {
  contentJson: string
  pastedPlain?: string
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

  opts.onProgress?.(1, 1)
  if (opts.signal?.aborted) {
    return { ok: false, error: 'Cancelled', issues: [] }
  }

  const mechanical = offlineChecks(paras)
  return { ok: true, issues: mechanical }
}
