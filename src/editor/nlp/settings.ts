/** Bump when checker fixes invalidate older saved chapter reviews. */
export const REVIEW_VERSION = 2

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
  | 'confusedWords'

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
  { id: 'spelling', label: 'Spelling', why: 'Words that are not in the dictionary, with close suggestions', defaultOn: true },
  { id: 'repeatedWords', label: 'Repeated words', why: 'The same word twice, as in “the the”', defaultOn: true },
  { id: 'indefiniteArticle', label: 'A / an', why: '“An” before a vowel sound, “a” before other sounds', defaultOn: true },
  { id: 'contractions', label: 'Apostrophes', why: 'Missing apostrophes, and chapters that mix two kinds', defaultOn: true },
  { id: 'sentenceSpacing', label: 'Extra spaces', why: 'Two or more spaces in a row', defaultOn: true },
  { id: 'passive', label: 'Passive voice', why: 'Style only; narration, not dialogue', defaultOn: true },
  { id: 'shouldOf', label: 'Should of', why: '“Should of” where “should have” is meant', defaultOn: true },
  { id: 'itsIts', label: 'Its / it’s', why: '“Its” and “it’s” used for each other', defaultOn: true },
  { id: 'yourYoure', label: 'Your / you’re', why: '“Your” and “you’re” used for each other', defaultOn: true },
  { id: 'thenThan', label: 'Then / than', why: '“Then” and “than” used for each other', defaultOn: true },
  { id: 'confusedWords', label: 'Mixed-up words', why: 'Words that sound alike, such as their and there, or lose and loose', defaultOn: true },
  { id: 'simpleAgreement', label: 'Verb forms', why: 'A verb in the wrong form, such as “they was” or “how about break”', defaultOn: true },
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
