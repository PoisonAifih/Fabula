import type { EditorIssue, EngineIssue } from '../../db/schema'
import { issueId } from '../paragraphs'
import { dialogueRanges, maskDialogue, offsetInRanges } from './dialogue'
import type { GrammarSettings } from './settings'

function push(
  out: EngineIssue[],
  p: number,
  text: string,
  start: number,
  quote: string,
  replacement: string,
  type: EditorIssue['type'],
  why: string,
  dialogue: ReturnType<typeof dialogueRanges>,
  allowInDialogue: boolean,
) {
  if (!quote || !text.includes(quote)) return
  if (!allowInDialogue && offsetInRanges(start, dialogue)) return
  out.push({
    id: issueId(p, type, quote),
    p,
    quote: quote.slice(0, 120),
    replacement,
    type,
    why,
    start,
  })
}

/** High-precision pattern rules (no heavy NLP). */
export function precisionChecks(
  p: number,
  text: string,
  settings: GrammarSettings,
): EngineIssue[] {
  const out: EngineIssue[] = []
  const dialogue = dialogueRanges(text)
  const source = settings.checkDialogue ? text : maskDialogue(text, dialogue)
  const allowDlg = settings.checkDialogue

  if (settings.rules.shouldOf) {
    const re = /\b(should|would|could)\s+of\b/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(source))) {
      const quote = text.slice(m.index, m.index + m[0].length)
      if (!quote) continue
      const replacement = `${m[1]} have`
      push(out, p, text, m.index, quote, replacement, 'grammar', 'of → have after modal', dialogue, allowDlg)
    }
  }

  if (settings.rules.itsIts) {
    // "its a/an/the" → it's
    const itsA = /\bits\s+(a|an|the|not|been|going|time)\b/gi
    let m: RegExpExecArray | null
    while ((m = itsA.exec(source))) {
      const quote = text.slice(m.index, m.index + m[0].length)
      const replacement = `it's ${m[1]}`
      push(out, p, text, m.index, quote, replacement, 'grammar', 'Possessive its → it’s', dialogue, allowDlg)
    }
    // "it's own/way/place" possessive
    const itsOwn = /\bit's\s+(own|way|place|name|head|body|edge|side)\b/gi
    while ((m = itsOwn.exec(source))) {
      const quote = text.slice(m.index, m.index + m[0].length)
      const replacement = `its ${m[1]}`
      push(out, p, text, m.index, quote, replacement, 'grammar', 'it’s → possessive its', dialogue, allowDlg)
    }
  }

  if (settings.rules.yourYoure) {
    const yourWelcome = /\byour\s+(welcome|right|going|gonna|sure)\b/gi
    let m: RegExpExecArray | null
    while ((m = yourWelcome.exec(source))) {
      const quote = text.slice(m.index, m.index + m[0].length)
      const replacement = `you're ${m[1]}`
      push(out, p, text, m.index, quote, replacement, 'grammar', 'your → you’re', dialogue, allowDlg)
    }
  }

  if (settings.rules.thenThan) {
    const re = /\b(more|less|better|worse|bigger|smaller|older|younger|rather)\b([^.]{0,40}?)\bthen\b/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(source))) {
      const thenAt = m.index + m[0].toLowerCase().lastIndexOf('then')
      const quote = text.slice(thenAt, thenAt + 4)
      if (quote.toLowerCase() !== 'then') continue
      push(out, p, text, thenAt, quote, 'than', 'grammar', 'Comparative takes than', dialogue, allowDlg)
    }
  }

  if (settings.rules.simpleAgreement) {
    const pairs: [RegExp, string, string][] = [
      [/\bthey\s+was\b/gi, 'they were', 'Subject–verb agreement'],
      [/\bwe\s+was\b/gi, 'we were', 'Subject–verb agreement'],
      [/\byou\s+was\b/gi, 'you were', 'Subject–verb agreement'],
      [/\bhe\s+were\b/gi, 'he was', 'Subject–verb agreement'],
      [/\bshe\s+were\b/gi, 'she was', 'Subject–verb agreement'],
      [/\bit\s+were\b/gi, 'it was', 'Subject–verb agreement'],
    ]
    for (const [re, replacement, why] of pairs) {
      let m: RegExpExecArray | null
      const r = new RegExp(re.source, re.flags)
      while ((m = r.exec(source))) {
        const quote = text.slice(m.index, m.index + m[0].length)
        push(out, p, text, m.index, quote, replacement, 'grammar', why, dialogue, allowDlg)
      }
    }
  }

  return out
}
