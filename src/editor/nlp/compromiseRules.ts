import type { EditorIssue } from '../../db/schema'
import { issueId } from '../paragraphs'
import { dialogueRanges, maskDialogue, offsetInRanges } from './dialogue'
import type { GrammarSettings } from './settings'

/** Extra checks via compromise (high precision only). */
export async function compromiseChecks(
  p: number,
  text: string,
  settings: GrammarSettings,
): Promise<EditorIssue[]> {
  if (!settings.rules.simpleAgreement) return []
  const dialogue = dialogueRanges(text)
  const source = settings.checkDialogue ? text : maskDialogue(text, dialogue)
  const { default: nlp } = await import('compromise')
  const doc = nlp(source)
  const out: EditorIssue[] = []

  // Tense drift: mostly past narration with a stray present verb
  const verbs = doc.verbs()
  const json = verbs.json() as { text?: string; terms?: { offset?: { index?: number } }[]; tense?: string[] }[]
  let past = 0
  let present = 0
  const presentHits: { text: string; index: number }[] = []
  for (const v of json) {
    const word = (v.text ?? '').trim()
    if (!word) continue
    const idx = source.indexOf(word)
    if (idx < 0) continue
    if (!settings.checkDialogue && offsetInRanges(idx, dialogue)) continue
    const tenses = v.tense ?? []
    if (tenses.includes('Past') || tenses.includes('PastTense')) past++
    else if (tenses.includes('Present') || tenses.includes('PresentTense')) {
      present++
      presentHits.push({ text: word, index: idx })
    }
  }
  if (past >= 3 && present === 1 && presentHits[0]) {
    const hit = presentHits[0]
    const quote = text.slice(hit.index, hit.index + hit.text.length)
    if (quote && text.includes(quote)) {
      out.push({
        id: issueId(p, 'style', quote),
        p,
        quote: quote.slice(0, 120),
        replacement: quote,
        type: 'style',
        why: 'Possible tense shift in past-tense narration',
      })
    }
  }

  return out
}
