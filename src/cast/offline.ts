import type { Character, ID } from '../db/schema'
import { normalizeName } from './names'
import type { MergedCandidate } from './types'

const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'so', 'as', 'of', 'in', 'on', 'at', 'to',
  'for', 'from', 'with', 'by', 'about', 'into', 'over', 'after', 'before', 'between', 'under',
  'he', 'she', 'it', 'they', 'we', 'you', 'i', 'his', 'her', 'their', 'our', 'your', 'my',
  'this', 'that', 'these', 'those', 'there', 'here', 'when', 'where', 'what', 'who', 'whom',
  'which', 'while', 'though', 'although', 'because', 'since', 'until', 'unless', 'than',
  'yes', 'no', 'not', 'nor', 'also', 'just', 'only', 'even', 'still', 'already', 'yet',
  'said', 'says', 'asked', 'replied', 'thought', 'looked', 'went', 'came', 'one', 'two',
  'chapter', 'prologue', 'epilogue', 'part', 'book', 'page',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december',
])

const NAME_TOKEN = /^[A-Z][a-z]+(?:['’][A-Za-z]+)?$/

export function offlineDetectNames(
  texts: { chapterId: ID; chapterTitle: string; text: string }[],
  existing: Character[],
): MergedCandidate[] {
  const existingNorm = new Set(
    existing.flatMap((c) => [c.name, ...c.aliases].map(normalizeName)).filter(Boolean),
  )
  const counts = new Map<string, { display: string; n: number; chapterId: ID; chapterTitle: string }>()

  for (const block of texts) {
    const sentences = block.text.split(/(?<=[.!?])\s+|\n+/)
    for (const sentence of sentences) {
      const words = sentence.trim().split(/\s+/).filter(Boolean)
      for (let i = 0; i < words.length; i++) {
        const raw = words[i].replace(/^[^A-Za-z]+|[^A-Za-z'’]+$/g, '')
        if (!NAME_TOKEN.test(raw)) continue
        // skip sentence-initial common words
        if (i === 0 && STOP.has(raw.toLowerCase())) continue
        if (STOP.has(raw.toLowerCase())) continue
        const key = normalizeName(raw)
        if (!key || existingNorm.has(key)) continue
        const prev = counts.get(key)
        if (prev) prev.n += 1
        else {
          counts.set(key, {
            display: raw,
            n: 1,
            chapterId: block.chapterId,
            chapterTitle: block.chapterTitle,
          })
        }
      }
    }
  }

  const out: MergedCandidate[] = []
  for (const [, v] of counts) {
    if (v.n < 2) continue
    out.push({
      id: `off_${normalizeName(v.display)}`,
      name: v.display,
      aliases: [],
      role: '',
      importance: v.n >= 5 ? 'minor' : 'mention',
      evidence: [],
      facts: [],
      relations: [],
      firstChapterId: v.chapterId,
      firstChapterTitle: v.chapterTitle,
      mentions: v.n,
    })
  }
  out.sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name))
  return out
}
