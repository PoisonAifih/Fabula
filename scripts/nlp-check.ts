import assert from 'node:assert/strict'
import { runLocalEngine } from '../src/editor/nlp/engine'
import { RULE_DOCS, type GrammarSettings, type RuleFamily } from '../src/editor/nlp/settings'
import { buildKnownWords } from '../src/editor/nlp/knownWords'
import { dialogueRanges, maskDialogue } from '../src/editor/nlp/dialogue'
import { issueId } from '../src/editor/paragraphs'

const rules = {} as Record<RuleFamily, boolean>
for (const r of RULE_DOCS) rules[r.id] = r.defaultOn
const settings: GrammarSettings = {
  variant: 'en-US',
  checkDialogue: false,
  browserSpellcheck: false,
  rules,
}

function paras(...texts: string[]) {
  return texts.map((text, index) => ({ index, text }))
}

async function check(text: string, known: string[] = []) {
  return runLocalEngine({
    paragraphs: paras(text),
    knownWords: known,
    settings,
  })
}

// Dialogue masking preserves length
{
  const t = 'He said, "Hello there," softly.'
  const ranges = dialogueRanges(t)
  assert.ok(ranges.length >= 1)
  const masked = maskDialogue(t, ranges)
  assert.equal(masked.length, t.length)
  assert.ok(!masked.includes('Hello'))
}

// Spelling: teh / recieve
{
  const issues = await check('I saw teh cat and will recieve it.')
  const quotes = issues.filter((i) => i.type === 'spelling').map((i) => i.quote.toLowerCase())
  assert.ok(quotes.includes('teh'), `expected teh, got ${quotes}`)
  assert.ok(quotes.includes('recieve'), `expected recieve, got ${quotes}`)
  const sample = 'I saw teh cat and will recieve it.'
  const teh = issues.find((i) => i.quote.toLowerCase() === 'teh')!
  assert.ok(teh.replacement)
  assert.ok(sample.includes(teh.quote))
}

// Known character name skipped
{
  const known = buildKnownWords({
    characters: [{
      id: '1', projectId: 'p', name: 'Aldric', aliases: ['Al'], bio: '', fields: {},
      createdAt: 0, updatedAt: 0,
    }],
    dictionary: [],
  })
  const issues = await check('Aldric walked into the hall.', known)
  assert.ok(!issues.some((i) => i.type === 'spelling' && /aldric/i.test(i.quote)))
}

// Dictionary list skipped
{
  const issues = await check('The vorpal blade went snicker-snack.', ['vorpal'])
  assert.ok(!issues.some((i) => i.type === 'spelling' && /vorpal/i.test(i.quote)))
}

// a apple → an
{
  const issues = await check('She ate a apple yesterday.')
  const hit = issues.find((i) => /a apple/i.test(i.quote) || i.replacement === 'an')
  assert.ok(hit, `expected a/an issue, got ${JSON.stringify(issues)}`)
  assert.ok(hit.quote && 'She ate a apple yesterday.'.includes(hit.quote))
}

// the the
{
  const issues = await check('He saw the the door.')
  assert.ok(issues.some((i) => /the the/i.test(i.quote)))
}

// should of
{
  const issues = await check('She should of stayed home.')
  const hit = issues.find((i) => /should of/i.test(i.quote))
  assert.ok(hit)
  assert.match(hit!.replacement, /should have/i)
}

// its / it's
{
  const issues = await check('Its a fine day for walking.')
  assert.ok(issues.some((i) => i.type === 'grammar' && /^its$/i.test(i.quote)))
}

// Dialogue: grammar quiet, spelling still fires
{
  const text = `"I ain't got no time," she said. "Teh end."`
  const issues = await check(text)
  const inDialogueGrammar = issues.filter((i) =>
    i.type === 'grammar' && (i.quote.includes("ain't") || i.quote.includes('got no')))
  assert.equal(inDialogueGrammar.length, 0)
  assert.ok(issues.some((i) => i.type === 'spelling' && /teh/i.test(i.quote)))
}

// Passive → style
{
  const issues = await check('The ball was thrown by the boy across the yard.')
  const passive = issues.filter((i) => i.type === 'style')
  assert.ok(passive.length >= 1, `expected style/passive, got ${JSON.stringify(issues)}`)
}

// Quote exact substring + stable ids
{
  const text = 'I will recieve the parcel.'
  const a = await check(text)
  const b = await check(text)
  for (const iss of a) {
    assert.ok(text.includes(iss.quote), `quote not in text: ${iss.quote}`)
  }
  assert.deepEqual(
    a.map((i) => i.id).sort(),
    b.map((i) => i.id).sort(),
  )
  const sample = a[0]
  if (sample) {
    assert.equal(sample.id, issueId(sample.p, sample.type, sample.quote))
  }
}

// Abort
{
  const ctrl = new AbortController()
  ctrl.abort()
  let threw = false
  try {
    await runLocalEngine({
      paragraphs: paras('Hello teh world.'.repeat(20)),
      knownWords: [],
      settings,
      signal: ctrl.signal,
    })
  } catch {
    threw = true
  }
  assert.ok(threw)
}

// Timing smoke (~chapter sized)
{
  const words = 'The knight rode through the valley and saw the tower. '.repeat(500)
  assert.ok(words.split(/\s+/).length >= 4000)
  const t0 = Date.now()
  const issues = await runLocalEngine({
    paragraphs: paras(words),
    knownWords: ['knight'],
    settings,
  })
  const ms = Date.now() - t0
  console.log(`nlp-check: ~${words.split(/\s+/).length} words in ${ms}ms, ${issues.length} issues`)
  assert.ok(ms < 120_000)
}

console.log('nlp-check: ok')
