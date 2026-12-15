import type { EditorIssue } from '../db/schema'
import { runNlpInWorker } from './nlp/client'
import {
  getLanguageToolConfig,
  isPublicLanguageToolUrl,
  mergeWithLanguageTool,
  runLanguageTool,
} from './nlp/languagetool'
import { getGrammarSettings } from './nlp/settings'
import { paragraphsFromTipTapJson } from './paragraphs'

export async function checkGrammar(opts: {
  contentJson: string
  pastedPlain?: string
  knownWords?: string[]
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  onStatus?: (msg: string) => void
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

  let local: EditorIssue[] = []
  try {
    const settings = getGrammarSettings()
    local = await runNlpInWorker({
      paragraphs: paras,
      knownWords: opts.knownWords ?? [],
      settings,
      signal: opts.signal,
      onProgress: opts.onProgress,
    })

    const lt = getLanguageToolConfig()
    const base = lt.url.trim()
    if (!base) {
      return { ok: true, issues: local }
    }
    if (isPublicLanguageToolUrl(base) && !lt.publicConfirmed) {
      return {
        ok: false,
        error: 'Public LanguageTool requires confirmation in Settings → Grammar → Advanced.',
        issues: local,
      }
    }

    opts.onStatus?.('LanguageTool…')
    const remote = await runLanguageTool({
      paragraphs: paras,
      variant: settings.variant,
      checkDialogue: settings.checkDialogue,
      baseUrl: base,
      signal: opts.signal,
      onProgress: opts.onProgress,
      onStatus: opts.onStatus,
    })
    return { ok: true, issues: mergeWithLanguageTool(local, remote) }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      return { ok: false, error: 'Cancelled', issues: local }
    }
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Grammar check failed',
      issues: local,
    }
  }
}
