import type { EditorIssue, EngineIssue } from '../../db/schema'
import { issueId } from '../paragraphs'
import { dialogueRanges, offsetInRanges } from './dialogue'
import type { GrammarSettings } from './settings'

function push(
  out: EngineIssue[],
  p: number,
  start: number,
  quote: string,
  replacement: string,
  type: EditorIssue['type'],
  why: string,
  dialogue: ReturnType<typeof dialogueRanges>,
) {
  if (!quote || offsetInRanges(start, dialogue)) return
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

/** High-precision pattern rules (no heavy NLP). Patterns accept either apostrophe. */
export function precisionChecks(
  p: number,
  text: string,
  settings: GrammarSettings,
): EngineIssue[] {
  const out: EngineIssue[] = []
  const dialogue = settings.checkDialogue ? [] : dialogueRanges(text)
  const curly = text.includes('\u2019')
  const mark = curly ? '\u2019' : "'"

  /** `group` is the part to replace; `make` returns null to leave it alone. */
  const rule = (
    re: RegExp,
    group: number,
    make: (m: RegExpExecArray) => string | null,
    why: (m: RegExpExecArray, fix: string) => string,
  ) => {
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
      const found = make(m)
      if (found === null) continue
      const part = m[group]!
      const start = m.index + m[0].indexOf(part)
      let fix = found.replace(/'/g, mark)
      if (part[0] !== part[0]!.toLowerCase()) fix = fix[0]!.toUpperCase() + fix.slice(1)
      push(out, p, start, part, fix, 'grammar', why(m, fix), dialogue)
    }
  }
  /** “If he were”, “she wished it were”: were is right after a wish or a supposition. */
  const wishing = (at: number) => /\b(if|though|although|when(ever)?|where(ver)?|wish\w*|as|unless|whether|suppose|supposing|lest|than|would rather)\b[^.!?;]{0,40}$/i.test(text.slice(0, at))

  if (settings.rules.shouldOf) {
    rule(/\b(should|would|could|must|might)\s+of\b(?!\s+(course|which|the\s+\w+\s+kind))/gi, 0,
      (m) => `${m[1]} have`, (_, fix) => `Write “${fix}”; “of” is a mishearing of “have”.`)
  }

  if (settings.rules.itsIts) {
    rule(/\b(its)\s+(?=(a|an|the|not|been|going to|time to)\b)/gi, 1, () => "it's",
      () => '“It’s” with an apostrophe is short for “it is”.')
    rule(/\b(it['\u2019\u2018\u02bc\u2032]s)\s+own\b/gi, 1, () => 'its', () => '“Its” without an apostrophe shows that something belongs to it.')
    // “on it’s way” belongs to it; “it’s way past midnight” does not.
    rule(/\b(?:on|in|at|by|of|to|from|with|lost|found|made|took|changed)\s+(it['\u2019\u2018\u02bc\u2032]s)\s+(?=(way|place|name|head|body|edge|side)\b)/gi, 1,
      () => 'its', () => '“Its” without an apostrophe shows that something belongs to it.')
  }

  if (settings.rules.yourYoure) {
    // “your right hand” is fine; “your right.” and “your welcome to” are not.
    const why = () => '“You’re” is short for “you are”.'
    rule(/\b(your)\s+(?=welcome(\s+(to|here|back)\b|\s*[.,!?;"\u201D]|\s*$))/gi, 1, () => "you're", why)
    rule(/\b(your)\s+(?=(right|sure)(\s+(about|that|you)\b|\s*[.,!?;"\u201D]|\s*$))/gi, 1, () => "you're", why)
    rule(/\b(your)\s+(?=(going to|gonna|not going|being)\b)/gi, 1, () => "you're", why)
  }

  if (settings.rules.thenThan) {
    // Only when something to compare with follows; “felt better then” is about time.
    rule(/\b(?:more|less|better|worse|bigger|smaller|older|younger|taller|shorter|stronger|faster|rather)\b(?:\s+\w+){0,2}?\s+(then)\s+(?=(a|an|the|I|me|my|your|his|her|their|our|he|she|they|we|you|ever|usual|before|anyone|anything|any)\b)/gi, 1,
      () => 'than', () => 'Comparisons use “than”; “then” is about time.')
  }

  if (settings.rules.simpleAgreement) {
    const takes = (subject: string, verb: string) => `“${subject}” goes with “${verb}” here.`
    rule(/(?<!\b(?:of|one of|neither of|each of|none of)\s)\b(they|we|you)\s+(was)\b/gi, 2, () => 'were', (m) => takes(m[1]!, 'were'))
    rule(/\b(he|she|it)\s+(were)\b(?!\s*n['\u2019\u2018\u02bc\u2032]t\s+for)/gi, 2,
      (m) => (wishing(m.index) || /^\s*n['\u2019\u2018\u02bc\u2032]t\b/.test(text.slice(m.index + m[0].length)) ? null : 'was'),
      (m) => takes(m[1]!, 'was'))
    rule(/(?<!\b(?:does|did|do|let|make|made|help|see|saw|hear|heard|and|nor|or|if|should|would|could|will|can|may|might|must|shall)\s)\b(he|she|it)\s+(don['\u2019\u2018\u02bc\u2032]t|have|haven['\u2019\u2018\u02bc\u2032]t)\b/gi, 2,
      (m) => (wishing(m.index) || /(^|[.!?]\s+)$/.test(text.slice(0, m.index)) === false && /\b(than|that)\s+$/i.test(text.slice(0, m.index)) ? null
        : /^don/i.test(m[2]!) ? "doesn't" : /n/i.test(m[2]!.slice(3)) ? "hasn't" : 'has'),
      (m, fix) => takes(m[1]!, fix))
    rule(/(?<!\b(?:and|or|nor|than|but|like)\s|[\p{L}]\.\s?)\b(I)\s+(has|is|are)\b/gu, 2, (m) => (m[2] === 'has' ? 'have' : 'am'), (_, fix) => takes('I', fix))
    // “How about break another” needs the -ing form.
    rule(/\b(?:how|what)\s+about\s+(break|take|make|get|go|try|have|give|find|buy|start|watch|play|write|read|eat|drink|ask|tell|call|see|do|bring|send|open|leave|walk|run|steal|burn|kill|build)\b(?=\s+(a|an|the|another|some|my|your|his|her|our|their|this|that|it|them|him|one)\b)/gi, 1,
      (m) => {
        const v = m[1]!.toLowerCase()
        if (v === 'run') return 'running'
        if (v === 'get') return 'getting'
        return `${/[^e]e$/.test(v) ? v.slice(0, -1) : v}ing`
      },
      (_, fix) => `After “about”, use the “-ing” form: “${fix}”.`)
    rule(/\b(?:too|so|very|how|that)?\s*\b(to)\s+(?=(much|many)\b)(?<=\b(?:is|was|are|were|be|it['\u2019\u2018\u02bc\u2032]s|that['\u2019\u2018\u02bc\u2032]s|way|far|not|much|little bit|bit)\s+to\s+)/gi, 1,
      () => 'too', () => '“Too” means more than enough.')
    rule(/\bto\s+(loose)\s+(?=(a|an|the|my|your|his|her|our|their|it|them|him|this|that)\b)/gi, 1,
      () => 'lose', () => '“Lose” means to stop having; “loose” means not tight.')
  }

  return out
}
