/**
 * Fetches and reads the public text used to score and train the writing checker.
 * Sources, licences and dates are listed in SOURCES.txt. Nothing downloaded is
 * committed, and downloaded files are only ever read as text.
 */
import fs from 'node:fs'
import path from 'node:path'

export const DATA = (process.env.NLP_EVAL_DIR ?? 'E:/claude-temp/nlp-eval/dl').replaceAll('\\', '/')

const JFLEG = 'https://raw.githubusercontent.com/keisks/jfleg/master'
const MISSPELLINGS = 'https://en.wikipedia.org/w/index.php?title=Wikipedia:Lists_of_common_misspellings/For_machines&oldid=1027475202&action=raw'
const PG = 'https://gutenberg.pglaf.org'
const CC_BOOKS: Record<string, string> = {
  'down.txt': 'http://craphound.com/down/Cory_Doctorow_-_Down_and_Out_in_the_Magic_Kingdom.txt',
  'little.txt': 'http://craphound.com/littlebrother/Cory_Doctorow_-_Little_Brother.txt',
}

async function get(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'User-Agent': 'corpus-fetch' } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

async function cached(file: string, load: () => Promise<Buffer | string>): Promise<string> {
  const full = path.join(DATA, file)
  if (!fs.existsSync(full)) {
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, await load())
  }
  return fs.readFileSync(full, 'utf8')
}

export const jfleg = (name: string) => cached(`jfleg/${name}`, () => get(`${JFLEG}/${name.split('.')[0]}/${name}`))
export const misspellings = () => cached('wp/misspellings.txt', () => get(MISSPELLINGS))
export const ccBook = (name: string) => cached(`modern/${name}`, () => get(CC_BOOKS[name]!))

/** A Project Gutenberg book from a mirror (the main site refuses automated reading). */
export async function gutenberg(id: number, folder: 'eval' | 'train'): Promise<string> {
  return cached(`pg/${folder}/${id}.txt`, async () => {
    const base = `${PG}/${id > 9 ? String(id).slice(0, -1).split('').join('/') : '0'}/${id}`
    for (const [name, latin] of [[`${id}-0.txt`, false], [`${id}.txt`, true], [`${id}-8.txt`, true]] as const) {
      try {
        const data = await get(`${base}/${name}`)
        return data.toString(latin ? 'latin1' : 'utf8')
      } catch { /* the next file name */ }
    }
    throw new Error(`book ${id} not found on the mirror`)
  })
}

export type Para = { text: string; italic: [number, number][] }

/** Story text only, one entry per paragraph; _underscored_ words become italic ranges. */
export function paragraphs(raw: string): Para[] {
  let body = raw.replace(/\r\n?/g, '\n')
  const start = /\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG[^\n]*\n/.exec(body)
  if (start) body = body.slice(start.index + start[0].length)
  const end = /\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG/.exec(body)
  if (end) body = body.slice(0, end.index)
  const out: Para[] = []
  for (const block of body.split(/\n\s*\n/)) {
    const line = block.replace(/\s*\n\s*/g, ' ').trim()
    // Headings, licence notes, tables and stage directions are not prose.
    if (line.length < 2 || /^[[*=]/.test(line) || !/\p{Ll}/u.test(line)) continue
    let text = ''
    const italic: [number, number][] = []
    line.split('_').forEach((part, i, parts) => {
      if (i % 2 === 1 && i < parts.length - 1) italic.push([text.length, text.length + part.length])
      text += part
    })
    out.push({ text, italic })
  }
  return out
}

export const wordCount = (text: string) => (text.match(/[\p{L}\p{N}]+(['’-][\p{L}\p{N}]+)*/gu) ?? []).length

/** Paragraphs from a given way into the book until there are enough words. */
export function slice(paras: Para[], from: number, words: number): Para[] {
  const out: Para[] = []
  let n = 0
  for (let i = Math.floor(paras.length * from); i < paras.length && n < words; i++) {
    out.push(paras[i]!)
    n += wordCount(paras[i]!.text)
  }
  return out
}

/** Small seeded generator, so every run makes the same choices. */
export function random(seed: number) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
