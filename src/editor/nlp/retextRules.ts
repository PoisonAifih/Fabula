import type { EditorIssue, EngineIssue } from '../../db/schema'
import { issueId } from '../paragraphs'
import { dialogueRanges, maskDialogue, offsetInRanges } from './dialogue'
import type { GrammarSettings } from './settings'

type VFileLike = {
  messages: {
    reason?: string
    ruleId?: string
    source?: string
    place?: {
      start?: { offset?: number }
      end?: { offset?: number }
    }
    actual?: string
    expected?: string[]
  }[]
}

export async function retextChecks(
  p: number,
  text: string,
  settings: GrammarSettings,
): Promise<EngineIssue[]> {
  const dialogue = dialogueRanges(text)
  const source = settings.checkDialogue ? text : maskDialogue(text, dialogue)

  const plugins: { id: keyof GrammarSettings['rules']; load: () => Promise<unknown>; type: EditorIssue['type'] }[] = []
  if (settings.rules.repeatedWords) {
    plugins.push({
      id: 'repeatedWords',
      type: 'grammar',
      load: () => import('retext-repeated-words').then((m) => m.default),
    })
  }
  if (settings.rules.indefiniteArticle) {
    plugins.push({
      id: 'indefiniteArticle',
      type: 'grammar',
      load: () => import('retext-indefinite-article').then((m) => m.default),
    })
  }
  if (settings.rules.contractions) {
    plugins.push({
      id: 'contractions',
      type: 'grammar',
      load: () => import('retext-contractions').then((m) => m.default),
    })
  }
  if (settings.rules.sentenceSpacing) {
    plugins.push({
      id: 'sentenceSpacing',
      type: 'punctuation',
      load: () => import('retext-sentence-spacing').then((m) => m.default),
    })
  }
  if (settings.rules.passive) {
    plugins.push({
      id: 'passive',
      type: 'style',
      load: () => import('retext-passive').then((m) => m.default),
    })
  }
  if (!plugins.length) return []

  const [
    { unified },
    { default: retextEnglish },
    { default: retextStringify },
    loaded,
  ] = await Promise.all([
    import('unified'),
    import('retext-english'),
    import('retext-stringify'),
    Promise.all(plugins.map(async (p) => ({ ...p, plugin: await p.load() }))),
  ])

  const u = unified as unknown as () => {
    use: (p: unknown) => unknown
    process: (t: string) => Promise<VFileLike>
  }
  let processor = u().use(retextEnglish) as ReturnType<typeof u>
  for (const row of loaded) {
    processor = processor.use(row.plugin) as ReturnType<typeof u>
  }
  processor = processor.use(retextStringify) as ReturnType<typeof u>

  const file = await processor.process(source) as VFileLike
  const out: EngineIssue[] = []

  for (const msg of file.messages ?? []) {
    const start = msg.place?.start?.offset
    const end = msg.place?.end?.offset
    if (start == null || end == null || end <= start) continue
    if (!settings.checkDialogue && offsetInRanges(start, dialogue)) continue
    // Passive / style never on dialogue
    const isPassive = (msg.source ?? '').includes('passive') || (msg.ruleId ?? '').includes('passive')
    if (isPassive && offsetInRanges(start, dialogue)) continue

    let quote = text.slice(start, end)
    let at = start
    if (!quote || !text.includes(quote)) {
      quote = msg.actual ?? ''
      if (!quote || !text.includes(quote)) continue
      at = text.indexOf(quote)
    }
    const replacement = msg.expected?.[0] ?? quote
    const type: EditorIssue['type'] = isPassive
      ? 'style'
      : (msg.source ?? '').includes('spacing')
        ? 'punctuation'
        : 'grammar'
    const why = (msg.reason ?? 'Usage').replace(/\s+/g, ' ').trim()
    out.push({
      id: issueId(p, type, quote),
      p,
      quote: quote.slice(0, 120),
      replacement,
      type,
      why,
      start: at,
      fixes: (msg.expected ?? []).slice(0, 3),
    })
  }
  return out
}
