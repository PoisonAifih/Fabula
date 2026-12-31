import type { EditorIssue, EngineIssue } from '../../db/schema'
import { issueId } from '../paragraphs'
import { dialogueRanges, offsetInRanges } from './dialogue'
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
  // The rules read the whole paragraph; results inside speech are dropped afterwards.
  const dialogue = dialogueRanges(text)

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

  const file = await processor.process(text) as VFileLike
  const out: EngineIssue[] = []

  for (const msg of file.messages ?? []) {
    const start = msg.place?.start?.offset
    const end = msg.place?.end?.offset
    if (start == null || end == null || end <= start) continue
    if (!settings.checkDialogue && offsetInRanges(start, dialogue)) continue
    // Passive / style never on dialogue
    const isPassive = (msg.source ?? '').includes('passive') || (msg.ruleId ?? '').includes('passive')
    if (isPassive && offsetInRanges(start, dialogue)) continue

    const quote = text.slice(start, end)
    if (!quote) continue
    // Keep the writer's own kind of apostrophe.
    const expected = (msg.expected ?? []).map((x) => (text.includes('\u2019') ? x : x.replace(/\u2019/g, "'")))
    // Which kind of apostrophe is used is judged for the whole chapter, not here.
    const straight = (x: string) => x.replace(/[\u2019\u2018\u02bc\u2032]/g, "'")
    if (expected.length && straight(expected[0]!) === straight(quote)) continue
    const replacement = expected[0] ?? quote
    const type: EditorIssue['type'] = isPassive ? 'style' : 'grammar'
    const rule = msg.source ?? ''
    const why = isPassive
      ? 'Passive voice. Saying who did it often reads more directly.'
      : rule.includes('repeated')
        ? 'The same word is written twice.'
        : rule.includes('indefinite')
          ? `Use “${replacement}” here: “an” goes before a vowel sound, “a” before other sounds.`
          : rule.includes('contractions')
            ? `This looks like it is missing an apostrophe: “${replacement}”.`
            : (msg.reason ?? 'Check this.').replace(/`/g, '').replace(/\s+/g, ' ').trim()
    out.push({
      id: issueId(p, type, quote),
      p,
      quote: quote.slice(0, 120),
      replacement,
      type,
      why,
      start,
      fixes: expected.slice(0, 3),
    })
  }
  return out
}
