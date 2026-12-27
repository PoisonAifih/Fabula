/**
 * Scores the writing checker against human-written text. See data/SOURCES.txt.
 *
 *   npx tsx scripts/grammar-eval.ts                      current code, both splits
 *   npx tsx scripts/grammar-eval.ts --rev d9360b1        an earlier commit
 *   npx tsx scripts/grammar-eval.ts --split tune --show  list flags to read by hand
 *
 * The split is by source document and was fixed before any rule was changed:
 * rules and thresholds are tuned on "tune" only.
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as corpus from './data/corpus'
import { plant, type Family } from './data/plant'

type Split = 'tune' | 'held'
/** A book is used for false alarms or for planted mistakes, never both. */
const BOOKS: Record<Split, { clean: (number | string)[]; planted: (number | string)[] }> = {
  tune: { clean: [64317, 1342, 2641, 'down.txt'], planted: [1661, 'down.txt@0.55'] },
  held: { clean: [1155, 541, 45, 'little.txt'], planted: [1260, 'little.txt@0.55'] },
}
const CLEAN_WORDS = 15_000
const PLANTED_PER_BOOK = 600
const MISSPELLED_PER_SPLIT = 500

const ROOT = path.resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? undefined : args[i + 1]
}

type Gold = { start: number; end: number; fix?: string; family: Family }
type Item = { text: string; italic: [number, number][]; refs: Gold[][] }
type Source = { id: string; kind: 'learner' | 'planted' | 'clean' | 'words'; items: Item[] }
type Flag = { start: number; end: number; quote: string; fixes: string[]; type: string; why: string }

// ---------------------------------------------------------------- gold edits

/** The learner set is split into tokens (“do n't”, “rain .”); put it back together. */
function detokenize(s: string): string {
  return s.trim()
    .replace(/ (n't|'s|'re|'ve|'ll|'m|'d)\b/gi, '$1')
    .replace(/ ([.,;:!?%)\]])/g, '$1')
    .replace(/([([]) /g, '$1')
    .replace(/`` ?| ?''/g, '"')
    .replace(/" ([^"]*?) "/g, '"$1"')
}

const tokens = (s: string) => [...s.matchAll(/[\p{L}\p{M}\p{N}'’]+|[^\s\p{L}\p{N}]/gu)]
  .map((m) => ({ t: m[0], start: m.index, end: m.index + m[0].length }))

const CONFUSABLE = [
  ['their', 'there', 'theyre'], ['its', 'itis'], ['your', 'youre'], ['then', 'than'], ['to', 'too', 'two'],
  ['lose', 'loose'], ['passed', 'past'], ['affect', 'effect'], ['whos', 'whose'],
]
const VERBS = new Set(['be', 'is', 'are', 'am', 'was', 'were', 'been', 'being', 'has', 'have', 'had', 'do', 'does', 'did', 'don’t', 'doesn’t', 'wasn’t', 'weren’t'])

function familyOf(before: string, after: string, type: string): Family {
  const flat = (s: string) => s.toLowerCase().replace(/'/g, '’').trim()
  const a = flat(before)
  const b = flat(after)
  const key = (s: string) => s.replace(/’/g, '')
  if (a !== b && CONFUSABLE.some((set) => set.includes(key(a)) && set.includes(key(b)))) return 'confused'
  if (a !== b && key(a) === key(b)) return 'apostrophe'
  if (/^(a|an)$/.test(a) && /^(a|an|the)$/.test(b)) return 'article'
  if (a.split(/\s+/).length > 1 && new Set(a.split(/\s+/)).size === 1) return 'repeated'
  if (a && b) {
    if (VERBS.has(a) && VERBS.has(b)) return 'verb'
    const stem = (s: string) => s.replace(/(ing|ed|es|s|d)$/, '')
    if (!a.includes(' ') && !b.includes(' ') && a !== b && stem(a) === stem(b)) return 'verb'
  }
  if (type === 'spelling') return 'spelling'
  return 'other'
}

/** Where the corrected sentence differs from the written one. */
function edits(src: string, ref: string): Gold[] {
  const a = tokens(src)
  const b = tokens(ref)
  const lcs = Array.from({ length: a.length + 1 }, () => new Int16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i]!.t === b[j]!.t ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  const out: Gold[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i]!.t === b[j]!.t) { i++; j++; continue }
    const i0 = i
    const j0 = j
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i]!.t === b[j]!.t)) {
      if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) i++
      else j++
    }
    // Something left out counts as a mistake at either neighbour.
    const start = i > i0 ? a[i0]!.start : a[Math.max(0, i0 - 1)]?.start ?? 0
    const end = i > i0 ? a[i - 1]!.end : a[Math.min(a.length - 1, i0)]?.end ?? src.length
    const before = src.slice(a[i0]?.start ?? end, i > i0 ? a[i - 1]!.end : a[i0]?.start ?? end)
    const after = j > j0 ? ref.slice(b[j0]!.start, b[j - 1]!.end) : ''
    const spelling = before && after && !before.includes(' ') && !after.includes(' ')
      && oneSlip(before.toLowerCase(), after.toLowerCase())
    out.push({ start, end, fix: after, family: familyOf(before, after, spelling ? 'spelling' : '') })
  }
  return out
}

/** At most two letters apart. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 2) return false
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = row
  }
  return prev[b.length]! <= 2
}

// ---------------------------------------------------------------- sources

async function book(ref: number | string) {
  const [name, from] = String(ref).split('@')
  const raw = typeof ref === 'number' ? await corpus.gutenberg(ref, 'eval') : await corpus.ccBook(name!)
  return { raw, from: from ? Number(from) : undefined }
}

async function loadSource(split: Split, id: string): Promise<Source> {
  const [kind, ref] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
  if (kind === 'learner') {
    const set = split === 'tune' ? 'dev' : 'test'
    const lines = async (name: string) => (await corpus.jfleg(name)).split('\n').filter(Boolean).map(detokenize)
    const src = await lines(`${set}.src`)
    const refs = await Promise.all([0, 1, 2, 3].map((n) => lines(`${set}.ref${n}`)))
    return { id, kind, items: src.map((text, i) => ({ text, italic: [], refs: refs.map((r) => edits(text, r[i]!)) })) }
  }
  if (kind === 'words') {
    const list: [string, string[]][] = []
    for (const line of (await corpus.misspellings()).split('\n')) {
      const m = /^([a-z]+)->([a-z, ]+)$/.exec(line.trim())
      if (m) list.push([m[1]!, m[2]!.split(',').map((x) => x.trim()).filter(Boolean)])
    }
    // Split by the intended word, so no word is in both halves.
    const half = list.filter(([, fixes]) => {
      let h = 0
      for (const ch of fixes[0]!) h = (h * 31 + ch.charCodeAt(0)) | 0
      return (Math.abs(h) % 2 === 0) === (split === 'tune')
    })
    const step = Math.max(1, half.length / MISSPELLED_PER_SPLIT)
    const items: Item[] = []
    for (let i = 0; i < half.length; i += step) {
      const [bad, fixes] = half[Math.floor(i)]!
      items.push({ text: bad, italic: [], refs: fixes.map((fix) => [{ start: 0, end: bad.length, fix, family: 'spelling' as const }]) })
    }
    return { id, kind, items }
  }
  const num = /^\d+$/.test(ref) ? Number(ref) : ref
  const { raw, from } = await book(num)
  const paras = corpus.paragraphs(raw)
  if (kind === 'clean') {
    return { id, kind, items: corpus.slice(paras, from ?? 0.15, CLEAN_WORDS).map((p) => ({ ...p, refs: [[]] })) }
  }
  const items = plant(corpus.slice(paras, from ?? 0.15, 60_000), PLANTED_PER_BOOK, 11).map((p) => ({
    text: p.text, italic: p.italic, refs: [[{ start: p.start, end: p.end, fix: p.original, family: p.family }]],
  }))
  return { id, kind: 'planted', items }
}

const sourceIds = (split: Split) => [
  'learner:jfleg',
  ...BOOKS[split].planted.map((b) => `planted:${b}`),
  'words:wikipedia',
  ...BOOKS[split].clean.map((b) => `clean:${b}`),
]

// ---------------------------------------------------------------- engine

/** The source files of an earlier commit, written out beside the downloads. */
function snapshot(rev: string): string {
  const dir = path.join(corpus.DATA, '..', 'work', 'snap', rev)
  if (!fs.existsSync(dir)) {
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', rev, 'src/editor'], { cwd: ROOT, encoding: 'utf8' })
    for (const file of files.split('\n').filter(Boolean)) {
      const to = path.join(dir, file)
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.writeFileSync(to, execFileSync('git', ['show', `${rev}:${file}`], { cwd: ROOT, maxBuffer: 64e6 }))
    }
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
  }
  return path.join(dir, 'src', 'editor')
}

const MISTAKE_TYPES = new Set(['grammar', 'spelling', 'punctuation', 'mechanical'])

async function loadEngine(editor: string) {
  const load = (file: string) => import(pathToFileURL(path.join(editor, file)).href)
  const { runLocalEngine } = await load('nlp/engine.ts')
  const { RULE_DOCS } = await load('nlp/settings.ts')
  const live = fs.existsSync(path.join(editor, 'liveMarks', 'mistakes.ts'))
    ? await load('liveMarks/mistakes.ts') : null
  const settings = {
    variant: 'en-US', checkDialogue: args.includes('--dialogue'), browserSpellcheck: false, markWhileWriting: true,
    rules: Object.fromEntries(RULE_DOCS.map((r: { id: string; defaultOn: boolean }) => [r.id, r.defaultOn])),
  }
  const extra = opt('extra') ? (await import(pathToFileURL(opt('extra')!).href)).default : null
  /** What the writer would see marked, one list per paragraph. */
  const base = async (items: Item[]): Promise<Flag[][]> => {
    const out: Flag[][] = []
    // Batched, as the editor does, so one long source is not one long list.
    for (let i = 0; i < items.length; i += 40) {
      const batch = items.slice(i, i + 40)
      const issues = await runLocalEngine({
        paragraphs: batch.map((x, index) => ({ index, text: x.text, italic: x.italic })),
        knownWords: [], settings, live: !!live,
      })
      batch.forEach((item, index) => {
        const mine = issues.filter((x: { p: number }) => x.p === index)
        if (live) {
          out.push(live.findMistakes(item.text, mine, new Set()).map((m: Flag) => ({
            start: m.start, end: m.end, quote: m.quote, fixes: m.fixes, type: m.type, why: m.why,
          })))
          return
        }
        out.push(mine.filter((x: { type: string }) => MISTAKE_TYPES.has(x.type)).map(
          (x: { quote: string; why: string; type: string; replacement: string; start?: number }) => {
            const start = Math.max(0, x.start ?? item.text.indexOf(x.quote))
            // An unbalanced pair quotes the whole opening; count it as one character.
            const end = start + (x.why.startsWith('Unbalanced') ? 1 : x.quote.length)
            return { start, end, quote: item.text.slice(start, end), fixes: [x.replacement], type: x.type, why: x.why }
          },
        ))
      })
    }
    return out
  }
  // Another checker can be laid over ours (or replace it) to compare engines.
  return async (items: Item[]) => (extra ? extra(items, await base(items), opt('mode')) : base(items))
}

// ---------------------------------------------------------------- scoring

type Count = { gold: number; hit: number; fixed: number; flags: number; right: number }
const zero = (): Count => ({ gold: 0, hit: 0, fixed: 0, flags: 0, right: 0 })
const add = (to: Count, from: Count) => {
  for (const k of Object.keys(to) as (keyof Count)[]) to[k] += from[k]
}

type Result = {
  id: string
  kind: Source['kind']
  words: number
  total: Count
  families: Record<string, Count>
  cleanSpelling: number
  cleanOther: number
  top3: number
  ms: number
  flags: { flag: Flag; context: string; good: boolean }[]
}

const overlaps = (f: Flag, g: Gold) => f.start < g.end && g.start < f.end
const corrects = (f: Flag, g: Gold, text: string, fix: string) => (
  text.slice(0, f.start) + fix + text.slice(f.end)
).replace(/'/g, '’') === (text.slice(0, g.start) + (g.fix ?? '') + text.slice(g.end)).replace(/'/g, '’')

async function score(source: Source, check: Awaited<ReturnType<typeof loadEngine>>): Promise<Result> {
  const t0 = Date.now()
  const found = await check(source.items)
  const r: Result = {
    id: source.id, kind: source.kind, words: 0, total: zero(), families: {},
    cleanSpelling: 0, cleanOther: 0, top3: 0, ms: Date.now() - t0, flags: [],
  }
  const family = (name: string) => (r.families[name] ??= zero())
  source.items.forEach((item, i) => {
    const flags = found[i]!
    r.words += corpus.wordCount(item.text)
    if (source.kind === 'words') {
      // The whole word is wrong; was it marked, and was the meant word offered?
      const wanted = item.refs.map((x) => x[0]!.fix)
      const spelled = flags.filter((f) => f.type === 'spelling')
      r.total.gold++
      if (spelled.length) { r.total.hit++; r.total.flags++; r.total.right++ }
      if (spelled.some((f) => wanted.includes(f.fixes[0]))) r.total.fixed++
      if (spelled.some((f) => f.fixes.slice(0, 3).some((x) => wanted.includes(x)))) r.top3++
      return
    }
    // With several corrections to choose from, take the one that agrees best.
    const best = item.refs.map((gold) => ({
      gold, value: flags.filter((f) => gold.some((g) => overlaps(f, g))).length
        - 0.001 * gold.length,
    })).sort((a, b) => b.value - a.value)[0]!.gold
    for (const g of best) {
      const hits = flags.filter((f) => overlaps(f, g))
      const fixed = hits.some((f) => f.fixes[0] !== undefined && corrects(f, g, item.text, f.fixes[0]))
      for (const c of [r.total, family(g.family)]) {
        c.gold++
        if (hits.length) c.hit++
        if (fixed) c.fixed++
      }
    }
    for (const f of flags) {
      const near = best.find((g) => overlaps(f, g))
      const name = near?.family ?? familyOf(f.quote, f.fixes[0] ?? '', f.type)
      for (const c of [r.total, family(name)]) {
        c.flags++
        if (near) c.right++
      }
      if (source.kind === 'clean') {
        if (f.type === 'spelling') r.cleanSpelling++
        else r.cleanOther++
      }
      r.flags.push({
        flag: f, good: !!near,
        context: `${item.text.slice(Math.max(0, f.start - 45), f.start)}[${f.quote}]${item.text.slice(f.end, f.end + 35)}`,
      })
    }
  })
  return r
}

const pct = (a: number, b: number) => (b ? `${(100 * a / b).toFixed(1)}%` : '–')
function f05(c: Count) {
  const p = c.flags ? c.right / c.flags : 0
  const rec = c.gold ? c.hit / c.gold : 0
  return p + rec ? (1.25 * p * rec / (0.25 * p + rec)).toFixed(3) : '0'
}
const line = (name: string, c: Count) => (
  `  ${name.padEnd(30)} P ${pct(c.right, c.flags).padStart(6)}  R ${pct(c.hit, c.gold).padStart(6)}  F0.5 ${f05(c).padStart(5)}`
  + `  fixed ${pct(c.fixed, c.gold).padStart(6)}  (${c.hit}/${c.gold} found, ${c.right}/${c.flags} flags)`
)

function report(split: Split, results: Result[]) {
  console.log(`\n== ${split === 'tune' ? 'TUNE' : 'HELD-OUT'} ==`)
  for (const r of results.filter((x) => x.kind !== 'clean')) {
    if (r.kind === 'words') {
      console.log(`  ${r.id.padEnd(30)} found ${pct(r.total.hit, r.total.gold)}  first suggestion right ${pct(r.total.fixed, r.total.gold)}  in first three ${pct(r.top3, r.total.gold)}  (${r.total.gold} words)`)
    } else console.log(line(r.id, r.total))
  }
  for (const kind of ['learner', 'planted'] as const) {
    const all: Record<string, Count> = {}
    for (const r of results.filter((x) => x.kind === kind)) {
      for (const [name, c] of Object.entries(r.families)) add(all[name] ??= zero(), c)
    }
    console.log(` by family, ${kind}`)
    for (const [name, c] of Object.entries(all).sort()) console.log(line(`  ${name}`, c))
  }
  console.log(' false alarms per 1,000 words on clean books (spelling | grammar and punctuation)')
  let words = 0
  let spelling = 0
  let other = 0
  for (const r of results.filter((x) => x.kind === 'clean')) {
    words += r.words
    spelling += r.cleanSpelling
    other += r.cleanOther
    console.log(`  ${r.id.padEnd(30)} ${(1000 * r.cleanSpelling / r.words).toFixed(2).padStart(6)} | ${(1000 * r.cleanOther / r.words).toFixed(2).padStart(6)}  (${r.words} words)`)
  }
  console.log(`  ${'all clean books'.padEnd(30)} ${(1000 * spelling / words).toFixed(2).padStart(6)} | ${(1000 * other / words).toFixed(2).padStart(6)}`)
}

// ---------------------------------------------------------------- run

const editor = opt('rev') ? snapshot(opt('rev')!) : path.join(ROOT, 'src', 'editor')

if (args.includes('--job')) {
  const split = opt('split') as Split
  const check = await loadEngine(editor)
  const result = await score(await loadSource(split, opt('job')!), check)
  fs.writeFileSync(opt('out')!, JSON.stringify(result))
} else {
  const splits: Split[] = opt('split') ? [opt('split') as Split] : ['tune', 'held']
  const outDir = path.join(corpus.DATA, '..', 'work', 'results', opt('name') ?? opt('rev') ?? 'current')
  fs.mkdirSync(outDir, { recursive: true })
  const jobs = splits.flatMap((split) => sourceIds(split).map((id) => ({ split, id })))
  // Fetch anything missing once, before the jobs run side by side.
  for (const j of jobs) await loadSource(j.split, j.id)
  const done = new Map<string, Result>()
  const t0 = Date.now()
  let next = 0
  const runner = async () => {
    while (next < jobs.length) {
      const job = jobs[next++]!
      const out = path.join(outDir, `${job.split}-${job.id.replace(/[^\w.]+/g, '-')}.json`)
      await new Promise<void>((resolve, reject) => {
        spawn(process.execPath, [
          ...process.execArgv, process.argv[1]!, '--job', job.id, '--split', job.split, '--out', out,
          ...(args.includes('--dialogue') ? ['--dialogue'] : []), ...['rev', 'extra', 'mode'].flatMap((k) => (opt(k) ? [`--${k}`, opt(k)!] : [])),
        ], { stdio: 'inherit' }).on('exit', (code) => (code ? reject(new Error(`${job.id} failed`)) : resolve()))
      })
      done.set(`${job.split} ${job.id}`, JSON.parse(fs.readFileSync(out, 'utf8')))
    }
  }
  if (opt('rev')) snapshot(opt('rev')!)
  await Promise.all(Array.from({ length: Math.min(6, Math.max(2, os.cpus().length >> 2)) }, runner))
  for (const split of splits) {
    const results = sourceIds(split).map((id) => done.get(`${split} ${id}`)!)
    report(split, results)
    if (args.includes('--show')) {
      const lines = results.flatMap((r) => r.flags.map((f) => (
        `${r.id}\t${f.good ? 'ok' : 'FP'}\t${f.flag.type}\t${f.flag.why}\t${f.context}\t-> ${f.flag.fixes.join(' / ')}`
      )))
      const file = path.join(outDir, `${split}-flags.tsv`)
      fs.writeFileSync(file, lines.join('\n'))
      console.log(` flags written to ${file}`)
    }
  }
  console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s`)
}
