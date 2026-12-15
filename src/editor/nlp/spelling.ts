import type { EditorIssue } from '../../db/schema'
import { issueId } from '../paragraphs'
import { isKnownWord } from './knownWords'
import type { EnglishVariant } from './settings'

type Spell = {
  correct: (word: string) => boolean
  suggest: (word: string) => string[]
}

let spellUs: Spell | null = null
let spellGb: Spell | null = null
let loading: Promise<void> | null = null

/** nspell calls .toString() as UTF-8/latin1; Uint8Array.toString() is wrong. */
function toSpellBuf(bytes: Uint8Array): Uint8Array & { toString: (enc?: string) => string } {
  const view = bytes
  return Object.assign(view, {
    toString: () => new TextDecoder('latin1').decode(view),
  })
}

async function loadDict(affUrl: string, dicUrl: string) {
  const [affRes, dicRes] = await Promise.all([fetch(affUrl), fetch(dicUrl)])
  if (!affRes.ok || !dicRes.ok) throw new Error('Failed to load spelling dictionary')
  const [aff, dic] = await Promise.all([
    affRes.arrayBuffer().then((b) => toSpellBuf(new Uint8Array(b))),
    dicRes.arrayBuffer().then((b) => toSpellBuf(new Uint8Array(b))),
  ])
  return { aff, dic }
}

function isNodeRuntime() {
  return typeof process !== 'undefined'
    && !!process.versions?.node
    && typeof document === 'undefined'
}

async function ensureSpellers() {
  if (spellUs && spellGb) return
  if (loading) return loading
  loading = (async () => {
    const { default: nspell } = await import('nspell')
    const make = (dict: { aff: Uint8Array | Buffer; dic: Uint8Array | Buffer }) => {
      const s = nspell(dict)
      return {
        correct: (w: string) => s.correct(w),
        suggest: (w: string) => s.suggest(w),
      }
    }

    if (isNodeRuntime()) {
      const { loadNodeDicts } = await import(
        /* @vite-ignore */ new URL('./dictLoaderNode.ts', import.meta.url).href
      )
      const { en, gb } = await loadNodeDicts()
      spellUs = make(en)
      spellGb = make(gb)
    } else {
      const [enAff, enDic, gbAff, gbDic] = await Promise.all([
        import('./dicts/en/index.aff?url'),
        import('./dicts/en/index.dic?url'),
        import('./dicts/en-gb/index.aff?url'),
        import('./dicts/en-gb/index.dic?url'),
      ])
      const [en, gb] = await Promise.all([
        loadDict(enAff.default, enDic.default),
        loadDict(gbAff.default, gbDic.default),
      ])
      spellUs = make(en)
      spellGb = make(gb)
    }
  })()
  await loading
}

function speller(variant: EnglishVariant): Spell {
  return (variant === 'en-GB' ? spellGb : spellUs) ?? spellUs!
}

const WORD_RE = /[A-Za-z][A-Za-z'-]*/g

export async function spellingChecks(
  p: number,
  text: string,
  knownWords: string[],
  variant: EnglishVariant,
): Promise<EditorIssue[]> {
  await ensureSpellers()
  const spell = speller(variant)
  const known = new Set(knownWords)
  const out: EditorIssue[] = []
  let m: RegExpExecArray | null
  const re = new RegExp(WORD_RE.source, 'g')
  while ((m = re.exec(text))) {
    const word = m[0]
    const start = m.index
    if (word.length < 2) continue
    if (/\d/.test(word)) continue
    if (/^https?:/i.test(text.slice(Math.max(0, start - 8), start + word.length))) continue
    if (/^[A-Z]/.test(word) && start > 0) {
      const prev = text.slice(0, start).trimEnd()
      const afterBreak = !prev
        || /[.!?]"?$/.test(prev)
        || /["\u201C\u2018]$/.test(prev)
        || /\n$/.test(prev)
      if (!afterBreak) continue
    }
    if (isKnownWord(word, known)) continue
    if (spell.correct(word)) continue
    const suggestions = spell.suggest(word)
    const replacement = suggestions[0] ?? word
    const quote = word
    if (!text.includes(quote)) continue
    out.push({
      id: issueId(p, 'spelling', quote),
      p,
      quote,
      replacement,
      type: 'spelling',
      why: suggestions[0] ? `Did you mean “${suggestions[0]}”?` : 'Unknown word',
    })
  }
  return out
}
