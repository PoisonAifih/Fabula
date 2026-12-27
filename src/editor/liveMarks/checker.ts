/** Checks a document block by block, re-reading only text that has changed. */
import type { Node as PmNode } from '@tiptap/pm/model'
import type { EngineIssue } from '../../db/schema'
import { runNlpInWorker } from '../nlp/client'
import { findNames } from '../nlp/names'
import type { GrammarSettings } from '../nlp/settings'
import { hashPlain } from '../paragraphs'
import { findMistakes, type Mistake } from './mistakes'

export type Block = {
  /** Document range of the block's content. */
  from: number
  to: number
  /** Flattened as in paragraphs.ts: mentions as @Name, hard breaks as newlines. */
  text: string
  /** Offsets taken by mentions; those are never marked. */
  atoms: [number, number][]
  /** Italic ranges of the text. */
  italic?: [number, number][]
}

export function blocksFromDoc(doc: PmNode): Block[] {
  const out: Block[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (node.type.spec.code) return false
    let text = ''
    const atoms: [number, number][] = []
    const italic: [number, number][] = []
    node.forEach((child) => {
      if (child.isText) {
        if (child.marks.some((m) => m.type.name === 'italic')) italic.push([text.length, text.length + child.text!.length])
        text += child.text
      }
      else if (child.type.name === 'hardBreak') text += '\n'
      else {
        const label = child.type.name === 'mention' ? `@${child.attrs.label ?? child.attrs.id ?? ''}` : ''
        atoms.push([text.length, text.length + label.length])
        // One position in the document, any length in the text.
        text += label
      }
    })
    out.push({ from: pos + 1, to: pos + node.nodeSize - 1, text, atoms, ...(italic.length ? { italic } : {}) })
    return false
  })
  return out
}

/** Text offset to document position. */
export function posAt(block: Block, offset: number): number {
  let extra = 0
  for (const [start, end] of block.atoms) {
    if (offset >= end) extra += end - start - 1
  }
  return block.from + offset - extra
}

export type Marked = Mistake & { from: number; to: number }

export function marksForBlock(block: Block, issues: EngineIssue[], ignored: ReadonlySet<string>): Marked[] {
  return findMistakes(block.text, issues, ignored)
    .filter((m) => !block.atoms.some(([a, b]) => m.start < b && a < m.end))
    .map((m) => ({ ...m, from: posAt(block, m.start), to: posAt(block, m.end) }))
}

export type CheckFn = typeof runNlpInWorker

const cache = new Map<string, EngineIssue[]>()
const CACHE_CAP = 6000
const BATCH = 8

/**
 * Calls `onBlocks` with cached blocks at once, then batch by batch.
 * Stops when `stale` says a newer run has taken over.
 */
export async function checkBlocks(opts: {
  blocks: Block[]
  knownWords: string[]
  settings: GrammarSettings
  ignored: ReadonlySet<string>
  onBlocks: (done: { block: Block; marks: Marked[] }[]) => void
  stale: () => boolean
  signal?: AbortSignal
  check?: CheckFn
}): Promise<void> {
  const { blocks, knownWords, settings, ignored, onBlocks, stale, signal } = opts
  const check = opts.check ?? runNlpInWorker
  const prefix = hashPlain(JSON.stringify([
    settings.variant, settings.checkDialogue, settings.rules, knownWords,
  ])) + '\n'
  // Names are judged over the whole chapter, so filter them after reading the cache.
  const names = findNames(blocks.map((b) => b.text))
  const result = (block: Block, issues: EngineIssue[]) => ({
    block,
    marks: marksForBlock(block, issues, ignored)
      .filter((m) => m.type !== 'spelling' || !names.has(m.quote.replace(/['’]s$/, ''))),
  })
  const keyOf = (block: Block) => prefix + block.text + (block.italic ? JSON.stringify(block.italic) : '')

  const ready: { block: Block; marks: Marked[] }[] = []
  const missing: Block[] = []
  for (const block of blocks) {
    const hit = cache.get(keyOf(block))
    if (hit) ready.push(result(block, hit))
    else missing.push(block)
  }
  if (ready.length) onBlocks(ready)

  for (let i = 0; i < missing.length; i += BATCH) {
    if (stale()) return
    const batch = missing.slice(i, i + BATCH)
    const unique = [...new Map(batch.map((b) => [keyOf(b), b])).entries()]
    const issues = await check({
      paragraphs: unique.map(([, b], index) => ({ index, text: b.text, italic: b.italic })),
      knownWords,
      settings,
      signal,
      live: true,
    })
    if (cache.size > CACHE_CAP) cache.clear()
    unique.forEach(([key], index) => cache.set(key, issues.filter((x) => x.p === index)))
    if (stale()) return
    onBlocks(batch.map((b) => result(b, cache.get(keyOf(b)) ?? [])))
  }
}
