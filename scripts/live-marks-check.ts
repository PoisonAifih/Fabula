import assert from 'node:assert/strict'
import { getSchema, type AnyExtension } from '@tiptap/core'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Mention from '@tiptap/extension-mention'
import { applyMistakeFix, liveMarksKey, liveMarksPlugin, fixTransaction } from '../src/editor/liveMarks/plugin'
import { blocksFromDoc, checkBlocks, marksForBlock, type CheckFn, type Marked } from '../src/editor/liveMarks/checker'
import { ignoredMarkKeys, ignoreKeyFor } from '../src/editor/liveMarks/mistakes'
import { runLocalEngine } from '../src/editor/nlp/engine'
import { getGrammarSettings } from '../src/editor/nlp/settings'
import { paragraphsFromTipTapJson } from '../src/editor/paragraphs'
import { CommentMark } from '../src/manuscript/commentMark'
import type { Chapter } from '../src/db/schema'

// Any request at all fails the script (the dictionaries are read from disk in Node).
const requests: unknown[] = []
globalThis.fetch = ((url: unknown) => {
  requests.push(url)
  return Promise.reject(new Error('network blocked'))
}) as typeof fetch

const schema = getSchema([StarterKit as AnyExtension, Mention, CommentMark])
const t = (text: string, marks?: unknown[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) })
const p = (...content: unknown[]) => ({ type: 'paragraph', content })
const docOf = (...content: unknown[]) => schema.nodeFromJSON({ type: 'doc', content })
const settings = getGrammarSettings()
assert.equal(settings.markWhileWriting, true, 'on by default')

async function marks(doc: ReturnType<typeof docOf>, known: string[] = [], ignored = new Set<string>()) {
  const out: Marked[] = []
  await checkBlocks({
    blocks: blocksFromDoc(doc), knownWords: known, settings, ignored,
    onBlocks: (done) => out.push(...done.flatMap((d) => d.marks)),
    stale: () => false,
  })
  return out.sort((a, b) => a.from - b.from)
}
const textOf = (doc: ReturnType<typeof docOf>, m: { from: number; to: number }) => doc.textBetween(m.from, m.to)
const words = async (text: string, known: string[] = []) => {
  const doc = docOf(p(t(text)))
  return (await marks(doc, known)).map((m) => textOf(doc, m))
}

// Positions: repeated words, mentions, hard breaks, lists, blockquotes.
{
  const doc = docOf(
    p(t('Teh cat saw teh dog.')),
    p(t('Hello '), { type: 'mention', attrs: { id: 'c1', label: 'Zyxw Qorp' } }, t(' and teh boat.'), { type: 'hardBreak' }, t('Then teh end.')),
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('A recieve note.'))] }] },
    { type: 'blockquote', content: [p(t('He ran.')), p(t('She should of hid.'))] },
  )
  const found = await marks(doc)
  assert.deepEqual(found.map((m) => textOf(doc, m)), ['Teh', 'teh', 'teh', 'teh', 'recieve', 'should of'])
  assert.equal(new Set(found.map((m) => m.from)).size, found.length, 'each occurrence has its own range')
  const json = JSON.stringify(doc.toJSON())
  assert.equal(blocksFromDoc(doc)[1]!.text, paragraphsFromTipTapJson(json)[1]!.text, 'same flattening as paragraphs.ts')
  await marks(doc)
  assert.equal(JSON.stringify(doc.toJSON()), json, 'a check leaves the content byte-identical')
}

// Only mistakes; style stays in the Check panel. Repeats and overlaps.
{
  assert.deepEqual(await words('The door was opened by the man.'), [], 'passive is not marked')
  assert.deepEqual(await words('The boat was was late.'), ['was was'])
  assert.deepEqual(await words('She had had enough. I know that that is true.'), [])
  assert.deepEqual(await words('Wait... and then. . . nothing came, e.g. rain.'), [])
  assert.deepEqual(await words('She said, "I never wanted this.'), ['"'], 'an unclosed quote marks the quote itself')
  assert.deepEqual(await words('"I never wanted this. None of it.'), [], 'speech running on is fine')
  assert.deepEqual(await words('She didn’t see Mara’s café. It was well-known, wasn’t it?', ['Mara']), [])
  assert.deepEqual(await words('Then Zyxwor left.'), [], 'mid-sentence names are left alone')
  assert.deepEqual(await words('Zyxwor left.'), ['Zyxwor'])
  assert.deepEqual(await words('Zyxwor left.', ['Zyxwor', 'zyxwor']), [], 'dictionary and known names')
}

// Check panel output keeps its old shape.
{
  const panel = await runLocalEngine({
    paragraphs: [{ index: 0, text: 'Teh cat saw teh dog. teh' }], knownWords: [], settings,
  })
  assert.ok(panel.every((i) => !('start' in i) && !('fixes' in i)))
  assert.equal(panel.filter((i) => i.quote === 'teh').length, 1)
}

// Cache: only changed text is read again; a newer run stops an older one.
{
  const seen: string[] = []
  const check: CheckFn = async (o) => {
    assert.equal(o.live, true)
    seen.push(...o.paragraphs.map((x) => x.text))
    return []
  }
  const run = (texts: string[], known: string[] = [], stale = () => false) => checkBlocks({
    blocks: blocksFromDoc(docOf(...texts.map((x) => p(t(x))))), knownWords: known, settings,
    ignored: new Set(), onBlocks: () => {}, stale, check,
  })
  await run(['cache one', 'cache two'])
  await run(['cache one', 'cache two changed'])
  assert.deepEqual(seen, ['cache one', 'cache two', 'cache two changed'])
  seen.length = 0
  await run(['cache one'], ['newname'])
  assert.deepEqual(seen, ['cache one'], 'known words are part of the key')
  seen.length = 0
  await run(['never read'], [], () => true)
  assert.deepEqual(seen, [])
}

// Ignore: survives a new paragraph above, and counts for the Check panel and back.
{
  const doc = docOf(p(t('The boat was was late. Teh end.')))
  const [repeat] = await marks(doc)
  const ignored = new Set(repeat!.keys)
  const moved = docOf(p(t('New first line.')), p(t('The boat was was late. Teh end.')))
  assert.deepEqual((await marks(moved, [], ignored)).map((m) => textOf(moved, m)), ['Teh'])
  const text = 'The boat was was late. Teh end.'
  const panel = await runLocalEngine({ paragraphs: [{ index: 0, text }], knownWords: [], settings })
  const cards = panel.filter((i) => i.quote.includes('was'))
  assert.ok(cards.length && cards.some((c) => ignored.has(ignoreKeyFor(c, text))), 'live ignore hides the card')
  for (const card of cards) {
    const keys = new Set([ignoreKeyFor(card, text)])
    assert.deepEqual((await marks(doc, [], keys)).map((m) => textOf(doc, m)), ['Teh'], 'card ignore clears the mark')
  }
  const chapter = {
    content: JSON.stringify(doc.toJSON()),
    review: { hash: '', at: 0, issues: panel, ignored: [cards[0]!.id] },
  } as unknown as Chapter
  assert.ok(ignoredMarkKeys(chapter).has(ignoreKeyFor(cards[0]!, text)), 'older panel ignores count')
}

// Plugin: decorations follow edits, clear on editing the word, fixes keep formatting.
{
  const plugin = liveMarksPlugin({ config: () => ({ enabled: true, knownWords: [], ignored: new Set() }), onOpen: () => {} })
  const doc = docOf(p(t('She '), t('should '), t('of', [{ type: 'bold' }, { type: 'comment', attrs: { commentId: 'c' } }]), t(' gone.')))
  let state = EditorState.create({ doc, plugins: [history(), plugin] })
  const dispatch = (tr: Transaction) => { state = state.apply(tr) }
  const set = () => liveMarksKey.getState(state)!.set.find()
  const block = blocksFromDoc(state.doc)[0]!
  const found = marksForBlock(block, await runLocalEngine({
    paragraphs: [{ index: 0, text: block.text }], knownWords: [], settings, live: true,
  }), new Set())
  dispatch(state.tr.setMeta(liveMarksKey, { blocks: [{ block, marks: found }] }))
  assert.equal(set().length, 1)
  dispatch(state.tr.insertText('And ', 1))
  assert.equal(state.doc.textBetween(set()[0]!.from, set()[0]!.to), 'should of')
  const before = JSON.stringify(state.doc.toJSON())
  const range = { from: set()[0]!.from, to: set()[0]!.to }
  dispatch(fixTransaction(state, range, 'should have'))
  assert.equal(state.doc.textContent, 'And She should have gone.')
  const have = state.doc.resolve(state.doc.textContent.indexOf('have') + 1).nodeAfter!
  assert.deepEqual(have.marks.map((m) => m.type.name).sort(), ['bold', 'comment'])
  assert.equal(set().length, 0)
  undo(state, dispatch)
  assert.equal(JSON.stringify(state.doc.toJSON()), before, 'one undo step')

  // A stale popup does nothing.
  applyMistakeFix({ state, dispatch } as never, { from: 1, to: 4, focus: false, mistake: found[0]! }, 'x')
  assert.equal(JSON.stringify(state.doc.toJSON()), before)

  const again = blocksFromDoc(state.doc)[0]!
  const teh = [{ ...found[0]!, from: range.from, to: range.to }]
  dispatch(state.tr.setMeta(liveMarksKey, { blocks: [{ block: again, marks: teh }] }))
  dispatch(state.tr.insertText('x', range.from + 2))
  assert.equal(set().length, 0, 'editing inside clears the mark')
}

assert.deepEqual(requests, [], 'no network request')
console.log('live-marks-check OK')
