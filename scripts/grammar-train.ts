/**
 * Trains the small word-choice model the writing checker uses, and writes
 * src/editor/nlp/model/weights.bin. Plain logistic regression over the words
 * around each position, learned from public domain books (scripts/data). It only
 * ever chooses between words; it cannot write text.
 *
 *   npx tsx scripts/grammar-train.ts      a few minutes; same result every run
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { gutenberg, paragraphs, random } from './data/corpus'
import { bucket, features, SETS, tokenize, verbFeatures, type Token } from '../src/editor/nlp/model/features'

const ROOT = path.resolve(import.meta.dirname, '..')
const nlp = createRequire(path.join(ROOT, 'package.json'))('compromise')
const PER_SET = 400_000
const VERB_EXAMPLES = 1_500_000
const EPOCHS = 4

const ids = fs.readFileSync(path.join(ROOT, 'scripts/data/train-books.txt'), 'utf8').split(/\s+/).filter(Boolean).map(Number)
const sentences: Token[][] = []
for (const id of ids) {
  const raw = await gutenberg(id, 'train')
  for (const p of paragraphs(raw)) sentences.push(tokenize(p.text))
}
console.log(`${ids.length} books, ${sentences.length} paragraphs, ${sentences.reduce((n, s) => n + s.length, 0)} tokens`)

// ---- verbs: found by how they are used, inflected by compromise
const count = new Map<string, number>()
const afterTo = new Map<string, number>()
for (const s of sentences) {
  s.forEach((t, i) => {
    count.set(t.low, (count.get(t.low) ?? 0) + 1)
    if (/^(to|will|would|can|could|must|should)$/.test(s[i - 1]?.low ?? '')) afterTo.set(t.low, (afterTo.get(t.low) ?? 0) + 1)
  })
}
const candidates = [...afterTo].filter(([w, n]) => n >= 40 && /^[a-z]{2,}$/.test(w) && n / count.get(w)! >= 0.08
  && !/^(be|have|do)$/.test(w)).sort((a, b) => b[1] - a[1]).map(([w]) => w)
const verbs: string[][] = []
const claimed = new Map<string, number>()
for (const word of candidates) {
  const doc = nlp(word)
  doc.tag('Infinitive')
  const c = doc.verbs().conjugate()[0]
  if (!c || c.Infinitive !== word) continue
  const forms = [word, c.PresentTense, c.PastTense, c.Participle ?? c.PastTense, c.Gerund]
  if (forms.some((f) => !f || !/^[a-z]+$/.test(f))) continue
  // Each form has to be in real use, or the table is probably guessing.
  if ((count.get(forms[1]!) ?? 0) < 5 || (count.get(forms[4]!) ?? 0) < 5 || (count.get(forms[2]!) ?? 0) < 5) continue
  for (const f of new Set(forms)) claimed.set(f, (claimed.get(f) ?? 0) + 1)
  verbs.push(forms)
}
const surface = new Map<string, { verb: number; form: number }>()
verbs.forEach((forms, verb) => {
  forms.forEach((f, form) => {
    if (claimed.get(f) === 1 && !surface.has(f)) surface.set(f, { verb, form })
  })
})
console.log(`${verbs.length} verbs`)

// ---- examples
type Example = { x: Int32Array; y: number }
function train(name: string, examples: Example[], classes: number, bits: number) {
  const rand = random(17)
  const size = 1 << bits
  const w = new Float32Array(size * classes)
  const g = new Float32Array(size * classes).fill(1e-6)
  const z = new Float64Array(classes)
  const held = Math.floor(examples.length * 0.03)
  for (let i = examples.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[examples[i], examples[j]] = [examples[j]!, examples[i]!]
  }
  const predict = (x: Int32Array) => {
    let max = -Infinity
    for (let k = 0; k < classes; k++) {
      let s = 0
      for (const f of x) s += w[f * classes + k]!
      z[k] = s
      if (s > max) max = s
    }
    let total = 0
    for (let k = 0; k < classes; k++) total += z[k] = Math.exp(z[k]! - max)
    for (let k = 0; k < classes; k++) z[k]! /= total
  }
  for (let epoch = 0; epoch < EPOCHS; epoch++) {
    for (let n = held; n < examples.length; n++) {
      const { x, y } = examples[n]!
      predict(x)
      for (let k = 0; k < classes; k++) {
        const grad = z[k]! - (k === y ? 1 : 0)
        if (Math.abs(grad) < 0.01) continue
        for (const f of x) {
          const at = f * classes + k
          const step = grad + 2e-5 * w[at]!
          g[at]! += step * step
          w[at]! -= 0.12 * step / Math.sqrt(g[at]!)
        }
      }
    }
  }
  let right = 0
  for (let n = 0; n < held; n++) {
    predict(examples[n]!.x)
    if (z.indexOf(Math.max(...z)) === examples[n]!.y) right++
  }
  console.log(`${name.padEnd(28)} ${String(examples.length).padStart(8)} examples  unseen accuracy ${(100 * right / held).toFixed(2)}%`)
  return w
}

const header: { sets: { bits: number; classes: number; scale: number }[]; verbs: string[][] } = { sets: [], verbs }
const blobs: Int8Array[] = []
function keep(w: Float32Array, classes: number, bits: number) {
  // A byte per weight. Small ones are dropped, which also makes the file compress well.
  let max = 0
  for (const v of w) max = Math.max(max, Math.abs(v))
  const scale = Math.min(max, 8) / 127
  const out = new Int8Array(w.length)
  for (let i = 0; i < w.length; i++) out[i] = Math.abs(w[i]!) < 0.15 ? 0 : Math.max(-127, Math.min(127, Math.round(w[i]! / scale)))
  header.sets.push({ bits, classes, scale })
  blobs.push(out)
}

function collect(total: number, limit: number, visit: (keepOne: () => boolean) => void) {
  const rand = random(23)
  const rate = Math.min(1, limit / Math.max(1, total))
  visit(() => rand() < rate)
}

for (const set of SETS) {
  const bits = set.includes('to') || set.includes('was') || set.includes('is') ? 16 : 15
  const examples: Example[] = []
  collect(set.reduce((n, w) => n + (count.get(w) ?? 0), 0), PER_SET, (chosen) => {
    for (const s of sentences) {
      s.forEach((t, i) => {
        const y = set.indexOf(t.low)
        if (y >= 0 && chosen()) examples.push({ x: Int32Array.from(features(s, i), (f) => bucket(f, bits)), y })
      })
    }
  })
  keep(train(set.join(' / '), examples, set.length, bits), set.length, bits)
}

{
  const bits = 17
  const examples: Example[] = []
  let total = 0
  for (const [w] of surface) total += count.get(w) ?? 0
  collect(total, VERB_EXAMPLES, (chosen) => {
    for (const s of sentences) {
      s.forEach((t, i) => {
        const v = surface.get(t.low)
        if (!v || !chosen()) return
        const forms = verbs[v.verb]!
        // Where past and participle look the same they are learned as one.
        const y = v.form === 3 && forms[2] === forms[3] ? 2 : v.form
        examples.push({ x: Int32Array.from(verbFeatures(s, i, forms[0]!), (f) => bucket(f, bits)), y })
      })
    }
  })
  keep(train('verb forms', examples, 5, bits), 5, bits)
}

const json = Buffer.from(JSON.stringify(header))
const length = Buffer.alloc(4)
length.writeUInt32LE(json.length)
const file = Buffer.concat([length, json, ...blobs.map((b) => Buffer.from(b.buffer))])
fs.writeFileSync(path.join(ROOT, 'src/editor/nlp/model/weights.bin'), file)
console.log(`weights.bin ${(file.length / 1e6).toFixed(2)} MB, ${(gzipSync(file, { level: 9 }).length / 1e6).toFixed(2)} MB gzip`)
