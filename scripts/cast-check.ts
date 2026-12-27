import assert from 'node:assert/strict'
import { parseVitalYears } from '../src/cast/apply'
import { matchAgainstExisting } from '../src/cast/match'
import { mergeChunkCharacters } from '../src/cast/merge'
import {
  editDistance, fuzzyNameEqual, namesReferToSame, normalizeName,
} from '../src/cast/names'
import { loadNameHints, offlineDetectNames } from '../src/cast/offline'
import { mapDetectedRelation } from '../src/cast/relations'
import type { Character } from '../src/db/schema'
import { isDuplicateRelation } from '../src/db/characters'

// Normaliser
{
  assert.equal(normalizeName('Mr. Potter'), 'potter')
  assert.equal(normalizeName('Professor Dumbledore'), 'dumbledore')
  assert.equal(normalizeName('  Harry  Potter! '), 'harry potter')
}

// Same person forms
{
  assert.ok(namesReferToSame('Harry', 'Harry Potter'))
  assert.ok(namesReferToSame('Harry Potter', 'Mr. Potter'))
  assert.ok(namesReferToSame('Harry', 'Mr. Potter', ['Harry Potter'], []))
  assert.ok(fuzzyNameEqual('Hermoine', 'Hermione'))
  assert.ok(editDistance('hermoine', 'hermione') <= 2)
}

// Cross-chunk merge
{
  const merged = mergeChunkCharacters([
    {
      name: 'Harry',
      aliases: [],
      role: 'boy',
      importance: 'mention',
      evidence: 'Harry ran',
      facts: [],
      relations: [],
      chapterId: 'c1',
      chapterTitle: 'Chapter 1',
      chunkText: 'Harry ran',
    },
    {
      name: 'Harry Potter',
      aliases: ['the boy who lived'],
      role: 'protagonist',
      importance: 'major',
      evidence: 'Harry Potter said',
      facts: ['born 1980'],
      relations: [{ to: 'James Potter', type: 'child' }],
      chapterId: 'c2',
      chapterTitle: 'Chapter 2',
      chunkText: 'Harry Potter said',
    },
    {
      name: 'Mr. Potter',
      aliases: [],
      role: '',
      importance: 'minor',
      evidence: 'Mr. Potter waved',
      facts: ['son of James and Lily'],
      relations: [],
      chapterId: 'c3',
      chapterTitle: 'Chapter 3',
      chunkText: 'Mr. Potter waved',
    },
  ])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].name, 'Harry Potter')
  assert.ok(merged[0].aliases.some((a) => /boy who lived/i.test(a) || normalizeName(a) === 'harry'))
  assert.equal(merged[0].importance, 'major')
  assert.equal(merged[0].mentions, 3)
  assert.equal(merged[0].firstChapterId, 'c1')
  assert.ok(merged[0].facts.includes('born 1980'))
  assert.ok(merged[0].evidence.length >= 2 && merged[0].evidence.length <= 3)
}

// Existing cast matching
{
  const existing: Character[] = [{
    id: 'x1',
    projectId: 'p',
    name: 'Hermione',
    aliases: ['Hermione Granger'],
    bio: '',
    fields: {},
    createdAt: 0,
    updatedAt: 0,
  }]
  const matched = matchAgainstExisting(
    [
      {
        id: 'a',
        name: 'Hermione Granger',
        aliases: [],
        role: '',
        importance: 'major',
        evidence: [],
        facts: [],
        relations: [],
        firstChapterId: 'c1',
        firstChapterTitle: 'Ch1',
        mentions: 1,
      },
      {
        id: 'b',
        name: 'Hermoine',
        aliases: [],
        role: '',
        importance: 'minor',
        evidence: [],
        facts: [],
        relations: [],
        firstChapterId: 'c1',
        firstChapterTitle: 'Ch1',
        mentions: 1,
      },
      {
        id: 'c',
        name: 'Ron',
        aliases: [],
        role: '',
        importance: 'major',
        evidence: [],
        facts: [],
        relations: [],
        firstChapterId: 'c1',
        firstChapterTitle: 'Ch1',
        mentions: 1,
      },
    ],
    existing,
  )
  assert.equal(matched[0].matchKind, 'exact')
  assert.equal(matched[1].matchKind, 'possible')
  assert.equal(matched[1].matchName, 'Hermione')
  assert.equal(matched[2].matchKind, 'new')
}

// Relation mapping + dedupe
{
  const mapped = mapDetectedRelation('harry', 'james', 'child')
  assert.deepEqual(mapped, { fromKey: 'james', toKey: 'harry', type: 'parent', label: undefined })
  const dup = isDuplicateRelation(
    [{
      id: 'r1', projectId: 'p', fromId: 'a', toId: 'b', type: 'spouse',
      createdAt: 0, updatedAt: 0,
    }],
    'b',
    'a',
    'spouse',
  )
  assert.equal(dup, true)
}

// Offline frequency
{
  const text = [
    'Harry walked into the room.',
    'Later Harry sat down.',
    'Ginny waved once.',
    'The door closed.',
  ].join('\n')
  const offline = offlineDetectNames(
    [{ chapterId: 'c1', chapterTitle: 'Ch1', text }],
    [],
  )
  assert.ok(offline.some((c) => c.name === 'Harry' && c.mentions >= 2))
  assert.ok(!offline.some((c) => c.name === 'Ginny'))
  assert.ok(!offline.some((c) => c.name === 'The' || c.name === 'Later'))
}

// Everyday words, contractions and possessives are not names
{
  const text = [
    'Worried, Mira ran. “Won’t you stay?” Harry asked. Within an hour it rained.',
    'Won’t they come? Within reach, the School of Witchcraft waited. Worried again, he left with Mira’s coat.',
    'The world’s end. World’s Fair. The Tower fell, and the Tower rose. You’ve seen Harry’s hat.',
    'Later Will said no. “Fine,” Will said. They will go, and it will rain, and he will wait.',
  ].join('\n')
  const names = offlineDetectNames([{ chapterId: 'c1', chapterTitle: 'Ch1', text }], [], await loadNameHints())
    .map((c) => c.name).sort()
  assert.deepEqual(names, ['Harry', 'Mira', 'Will'])
}

// A name inside a fuller name is the same person, not another one
{
  const text = [
    'Then Gilderoy Lockhart smiled. Later Lockhart said nothing, and Lockhart left. “Hello,” Gilderoy said.',
    'Then Harry James Potter ran. Soon Harry Potter sat with James Potter. Then Harry nodded, and Harry laughed.',
    'He saw Potter there, and then Potter left. He met Lily Potter too, and Lily Potter waved.',
    'He met Sirius Black. Then Sirius said no, and Sirius Black left in a black coat.',
    'He met Seamus Finnigan and saw Seamus. Then Dobby said hi, and Dobby’s sock fell. Soon Dobby left.',
    'He took Dobby’s Nimbus away.',
  ].join('\n')
  const block = [{ chapterId: 'c1', chapterTitle: 'Ch1', text }]
  const hints = await loadNameHints()
  const found = offlineDetectNames(block, [], hints)
  assert.deepEqual(found.map((c) => c.name).sort(), [
    'Dobby', 'Gilderoy Lockhart', 'Harry James Potter', 'James Potter', 'Lily Potter', 'Seamus Finnigan', 'Sirius Black',
  ])
  const by = (name: string) => found.find((c) => c.name === name)!
  assert.deepEqual([...by('Gilderoy Lockhart').aliases].sort(), ['Gilderoy', 'Lockhart'])
  assert.equal(by('Gilderoy Lockhart').mentions, 4)
  // Potter could be any of them
  assert.deepEqual([...by('Harry James Potter').aliases].sort(), ['Harry', 'Harry Potter'])

  // Parts of people already in the cast are left out, their relatives are not
  const cast = [{ id: 'x', projectId: 'p', name: 'Gilderoy Lockhart', aliases: [], bio: '', fields: {}, createdAt: 0, updatedAt: 0 },
    { id: 'y', projectId: 'p', name: 'Harry Potter', aliases: [], bio: '', fields: {}, createdAt: 0, updatedAt: 0 }] as Character[]
  const rest = offlineDetectNames(block, cast, hints)
  assert.deepEqual(rest.map((c) => c.name).sort(), ['Dobby', 'James Potter', 'Lily Potter', 'Seamus Finnigan', 'Sirius Black'])
  assert.ok(!rest.some((c) => c.aliases.includes('Potter')))
}

// Vital years
{
  const v = parseVitalYears(['born 1980', 'son of James'], { calendarYear: 0 })
  assert.equal(v.birthTime, 1980)
  assert.deepEqual(v.leftover, ['son of James'])
}

console.log('cast checks ok')
