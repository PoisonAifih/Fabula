export type EnglishVariant = 'en-US' | 'en-GB'

export type RuleFamily =
  | 'spelling'
  | 'repeatedWords'
  | 'indefiniteArticle'
  | 'contractions'
  | 'sentenceSpacing'
  | 'passive'
  | 'shouldOf'
  | 'itsIts'
  | 'yourYoure'
  | 'thenThan'
  | 'simpleAgreement'

export type GrammarSettings = {
  variant: EnglishVariant
  checkDialogue: boolean
  /** Native browser underlines; off by default (duplicates Fabula spelling). */
  browserSpellcheck: boolean
  /** Red marks on mistakes in the editor; on unless switched off. */
  markWhileWriting: boolean
  rules: Record<RuleFamily, boolean>
}

export const RULE_DOCS: { id: RuleFamily; label: string; why: string; defaultOn: boolean }[] = [
  { id: 'spelling', label: 'Spelling', why: 'Dictionary lookup with suggestions', defaultOn: true },
  { id: 'repeatedWords', label: 'Repeated words', why: 'Flags “the the” style doubles', defaultOn: true },
  { id: 'indefiniteArticle', label: 'A / an', why: 'Indefinite article before vowel sounds', defaultOn: true },
  { id: 'contractions', label: 'Contractions', why: 'Odd or missing apostrophes in contractions', defaultOn: true },
  { id: 'sentenceSpacing', label: 'Sentence spacing', why: 'Odd gaps between sentences', defaultOn: true },
  { id: 'passive', label: 'Passive voice', why: 'Style only; narration, not dialogue', defaultOn: true },
  { id: 'shouldOf', label: 'Should of', why: 'should/would/could of → have', defaultOn: true },
  { id: 'itsIts', label: 'Its / it’s', why: 'High-precision its vs it’s swaps', defaultOn: true },
  { id: 'yourYoure', label: 'Your / you’re', why: 'High-precision your vs you’re', defaultOn: true },
  { id: 'thenThan', label: 'Then / than', why: 'Comparatives followed by then', defaultOn: true },
  { id: 'simpleAgreement', label: 'Simple agreement', why: 'A few high-precision they was / he were cases', defaultOn: true },
]

const KEY = 'fabula.grammar.settings'

function defaults(): GrammarSettings {
  const rules = {} as Record<RuleFamily, boolean>
  for (const r of RULE_DOCS) rules[r.id] = r.defaultOn
  return { variant: 'en-US', checkDialogue: false, browserSpellcheck: false, markWhileWriting: true, rules }
}

export function getGrammarSettings(): GrammarSettings {
  const base = defaults()
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return base
    const j = JSON.parse(raw) as Partial<GrammarSettings>
    return {
      variant: j.variant === 'en-GB' ? 'en-GB' : 'en-US',
      checkDialogue: !!j.checkDialogue,
      browserSpellcheck: !!j.browserSpellcheck,
      markWhileWriting: j.markWhileWriting !== false,
      rules: { ...base.rules, ...(j.rules ?? {}) },
    }
  } catch {
    return base
  }
}

export function setGrammarSettings(next: GrammarSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch { /* */ }
}

export function patchGrammarSettings(patch: Partial<GrammarSettings>) {
  const cur = getGrammarSettings()
  const next: GrammarSettings = {
    variant: patch.variant ?? cur.variant,
    checkDialogue: patch.checkDialogue ?? cur.checkDialogue,
    browserSpellcheck: patch.browserSpellcheck ?? cur.browserSpellcheck,
    markWhileWriting: patch.markWhileWriting ?? cur.markWhileWriting,
    rules: { ...cur.rules, ...(patch.rules ?? {}) },
  }
  setGrammarSettings(next)
  return next
}
