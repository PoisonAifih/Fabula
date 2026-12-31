/** Behaviour that must not come back. These are tests of the code, not text to score or train on. */
import assert from 'node:assert/strict'
import { findMistakes } from '../src/editor/liveMarks/mistakes'
import { checkBlocks, type Block, type Marked } from '../src/editor/liveMarks/checker'
import { dialogueRanges, offsetInRanges } from '../src/editor/nlp/dialogue'
import { runLocalEngine } from '../src/editor/nlp/engine'
import { findNames } from '../src/editor/nlp/names'
import { getGrammarSettings } from '../src/editor/nlp/settings'
import { paragraphsFromTipTapJson } from '../src/editor/paragraphs'

globalThis.fetch = (() => Promise.reject(new Error('network blocked'))) as typeof fetch
const settings = getGrammarSettings()

async function marked(text: string, s = settings) {
  const issues = await runLocalEngine({ paragraphs: [{ index: 0, text }], knownWords: [], settings: s, live: true })
  return findMistakes(text, issues, new Set()).map((m) => `${m.quote}>${m.fixes[0] ?? ''}`)
}
const same = async (text: string, want: string[] = []) => assert.deepEqual(await marked(text), want, text)

// Reported from real use: apostrophes, a foreign phrase, a missed verb form.
await same('She couldn’t stay, and it wasn’t far.')
await same("She couldn't stay, and it wasn't far.")
await same('She couldn‘t stay, and she wouldnʼt wait, and he daren\'t move.')
await same('It isn’t here. It isn\'t there.')
await same('He wrote “te souhaite un joyeux Noël, Mon Petit Chien” on the card.')
await same('Te souhaite un joyeux Noël, Mon Petit Chien.')
await same('How about break another vase', ['break>breaking'])

// Right as written.
await same('If he were here, she wished it were so. Your right hand is cold.')
await same('It’s way past midnight and she felt better then.')
await same('Y’know, the fo’c’sle and the harbourmaster’s grey colour annoyed the neighbours.')
await same('‘I don’t know,’ said Tom. ‘Ask ’em.’')

// Still caught.
await same('I could of gone.', ['could of>could have'])
await same('They was late and it wasn’t fair.', ['was>were'])
await same('You know your welcome to stay, but it is bigger then me.', ["your>you're", 'then>than'])
await same('Teh end.', ['Teh>The'])
// Two spaces are their own mark, apart from the next mistake.
assert.deepEqual(await marked('The signal.  Its a long road.'), ['  > ', "Its>It's"])
assert.deepEqual(await marked('The signal.  Its a long road.', { ...settings, rules: { ...settings.rules, sentenceSpacing: false } }), ["Its>It's"])

// Speech: apostrophes never open or close it, and it may run to the end of the paragraph.
{
  const inside = (text: string, word: string) => offsetInRanges(text.indexOf(word), dialogueRanges(text))
  assert.ok(!inside("I couldn't see what they was doing, so I wasn't sure.", 'they'))
  assert.ok(inside('“I never wanted this. None of it, they was told.', 'they'))
  assert.ok(inside("'They was here,' he said.", 'They'))
  assert.ok(!inside('“Go.” They was gone.', 'They'))
}

// Names: capitalised again and again, and never in lower case.
{
  assert.ok(findNames(['Zyxwor left.', 'We saw Zyxwor.']).has('Zyxwor'))
  assert.ok(!findNames(['Teh end. Teh sea.']).has('Teh'))
  const blocks: Block[] = ['Zyxwor left.', 'Zyxwor ran.', 'We saw Zyxwor.'].map((text) => ({ from: 1, to: 1 + text.length, text, atoms: [] }))
  const out: Marked[] = []
  await checkBlocks({
    blocks, knownWords: [], settings, ignored: new Set(), stale: () => false,
    onBlocks: (done) => out.push(...done.flatMap((d) => d.marks)),
  })
  assert.deepEqual(out, [], 'a name used through a chapter is never marked')
}

// Mixed apostrophes are tidiness: listed in the panel for the less used kind, never marked.
{
  const paragraphs = ['It’s his. She’s gone.', "I don't know."].map((text, index) => ({ index, text }))
  const panel = await runLocalEngine({ paragraphs, knownWords: [], settings })
  assert.deepEqual(panel.filter((i) => i.type === 'mechanical').map((i) => `${i.quote}>${i.replacement}`), ['don\'t>don’t'])
  const live = await runLocalEngine({ paragraphs, knownWords: [], settings, live: true })
  assert.deepEqual(live.filter((i) => i.type === 'mechanical'), [])
}

// American English accepts British spelling and only mentions it in the panel.
{
  const panel = await runLocalEngine({ paragraphs: [{ index: 0, text: 'The colour was grey, the neighbours said.' }], knownWords: [], settings })
  assert.ok(panel.every((i) => i.type === 'style'))
  assert.deepEqual(panel.map((i) => `${i.quote}>${i.replacement}`), ['colour>color', 'grey>gray', 'neighbours>neighbors'])
}

// Italic foreign words are left alone, and italics are read from the chapter.
{
  const [para] = paragraphsFromTipTapJson(JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'He said ' }, { type: 'text', text: 'andate buoni', marks: [{ type: 'italic' }] }, { type: 'text', text: ' and left.' },
  ] }] }))
  assert.deepEqual(para!.italic, [[8, 20]])
  const issues = await runLocalEngine({ paragraphs: [para!], knownWords: [], settings })
  assert.deepEqual(issues.filter((i) => i.type === 'spelling'), [])
}

// Reasons are plain words.
{
  const issues = await runLocalEngine({
    paragraphs: [{ index: 0, text: 'A apple. They was was here. I should of went. She didnt go.' }], knownWords: [], settings,
  })
  assert.ok(issues.length >= 4)
  for (const i of issues) assert.ok(!/[`→]|retext|agreement/i.test(i.why), i.why)
}

console.log('grammar-check OK')

// A missing apostrophe is offered back first.
await same('I dont know and Ive said so.', ['dont>don\'t', 'Ive>I\'ve'])
await same('There’d be time, and that’ll do.')

// The trained word choice.
await same('Their going to the shop over they’re with there dog.', ['there>their'])
await same('She has took it.', ['took>taken'])
await same('Every day he walk home.', ['walk>walks'])
await same('They walks home.', ['walks>walk'])
await same('She wanted to leave, but it was too much to ask of them.')
console.log('grammar-check model cases OK')
