import assert from 'node:assert/strict'
import type { EditorIssue } from '../src/db/schema'
import { bodyToParagraphs, paragraphsToGdocText } from '../src/gdocs/body'
import { resolveIssuesAgainstPlain } from '../src/gdocs/resolve'
import { defaultRoleForTab, flattenTabs } from '../src/gdocs/tabs'
import { googleDocEditUrl, googleDocPreviewUrl, parseGoogleDocUrl } from '../src/gdocs/url'

// URL
{
  assert.deepEqual(
    parseGoogleDocUrl('https://docs.google.com/document/d/DOC123/edit?tab=t.9'),
    { docId: 'DOC123', tabId: 't.9' },
  )
  assert.deepEqual(
    parseGoogleDocUrl('https://docs.google.com/document/d/DOC123/edit'),
    { docId: 'DOC123', tabId: undefined },
  )
  assert.deepEqual(
    parseGoogleDocUrl('https://docs.google.com/document/d/DOC123/preview'),
    { docId: 'DOC123', tabId: undefined },
  )
  assert.deepEqual(
    parseGoogleDocUrl('  https://docs.google.com/document/d/DOC_1-x/edit#tab=t.7  '),
    { docId: 'DOC_1-x', tabId: 't.7' },
  )
  const heading = parseGoogleDocUrl('https://docs.google.com/document/d/DOC123/edit#heading=h.abc')
  assert.equal(heading?.docId, 'DOC123')
  assert.equal(heading?.tabId, undefined)

  assert.equal(parseGoogleDocUrl('https://example.com/document/d/DOC123/edit'), null)
  assert.equal(parseGoogleDocUrl('https://docs.google.com/spreadsheets/d/DOC123/edit'), null)
  assert.equal(parseGoogleDocUrl('javascript:alert(1)'), null)
  assert.equal(parseGoogleDocUrl(''), null)
  assert.equal(parseGoogleDocUrl('not a url'), null)

  assert.equal(googleDocEditUrl('DOC123'), 'https://docs.google.com/document/d/DOC123/edit')
  assert.equal(googleDocEditUrl('DOC123', 't.9'), 'https://docs.google.com/document/d/DOC123/edit?tab=t.9')
  assert.equal(googleDocPreviewUrl('DOC123', 't.9'), 'https://docs.google.com/document/d/DOC123/preview?tab=t.9')
  assert.deepEqual(
    parseGoogleDocUrl(googleDocEditUrl('DOC123', 't.9')),
    { docId: 'DOC123', tabId: 't.9' },
  )
}

// Tabs
{
  assert.equal(defaultRoleForTab('Prologue', 0), 'chapter')
  assert.equal(defaultRoleForTab('!IMPORTANT', 0), 'notes')
  assert.equal(defaultRoleForTab('Names', 1), 'notes')

  const fixture = [
    {
      tabProperties: { tabId: 't.1', title: '!IMPORTANT', index: 0 },
      childTabs: [
        { tabProperties: { tabId: 't.2', title: '!Creation-Timeline', index: 0 } },
        { tabProperties: { tabId: 't.3', title: 'Names', index: 1 } },
      ],
    },
    { tabProperties: { tabId: 't.4', title: 'Prologue', index: 1 } },
    { tabProperties: { tabId: 't.5', title: 'Chapter 1: A Wild Ride', index: 2 } },
  ]

  const flat = flattenTabs(fixture, [{ tabId: 't.4', title: 'Prologue', role: 'chapter' }])
  assert.equal(flat.length, 5)
  assert.deepEqual(flat.map((t) => t.tabId), ['t.1', 't.2', 't.3', 't.4', 't.5'])
  assert.equal(flat[0].defaultRole, 'notes')
  assert.equal(flat[0].nestingLevel, 0)
  assert.equal(flat[1].defaultRole, 'notes')
  assert.equal(flat[1].nestingLevel, 1)
  assert.equal(flat[1].title, '!Creation-Timeline')
  assert.equal(flat[2].defaultRole, 'notes')
  assert.equal(flat[2].nestingLevel, 1)
  assert.equal(flat[3].defaultRole, 'chapter')
  assert.equal(flat[3].isNew, false)
  assert.equal(flat[4].defaultRole, 'chapter')
  assert.equal(flat[4].isNew, true)

  assert.deepEqual(flattenTabs(undefined), [])
  assert.deepEqual(flattenTabs([{ tabProperties: { title: 'No id' } }]), [])
}

// Body
{
  const run = (content: string) => ({ textRun: { content } })
  const para = (content: string) => ({ paragraph: { elements: [run(content)] } })
  const body = [
    { sectionBreak: {} },
    para('The first line.\n'),
    {
      paragraph: {
        elements: [run('Split '), run('across runs.\n')],
      },
    },
    para('\n'),
    {
      table: {
        tableRows: [
          { tableCells: [{ content: [para('Cell A\n')] }, { content: [para('Cell B\n')] }] },
        ],
      },
    },
    para('Last line.\n'),
  ]

  assert.deepEqual(
    bodyToParagraphs(body),
    ['The first line.', 'Split across runs.', '', 'Cell A', 'Cell B', 'Last line.'],
  )
  assert.equal(
    paragraphsToGdocText(bodyToParagraphs(body)),
    'The first line.\n\nSplit across runs.\n\nCell A\n\nCell B\n\nLast line.',
  )
  assert.deepEqual(bodyToParagraphs(undefined), [])
}

// Resolve
{
  const issue = (id: string, quote: string): EditorIssue => ({
    id,
    p: 0,
    quote,
    replacement: quote,
    type: 'grammar',
    why: 'test',
  })
  const issues = [issue('a', 'teh cat'), issue('b', 'went home'), issue('c', 'very very')]

  const gone = resolveIssuesAgainstPlain(issues, 'The cat went home.\n\nIt was very very late.')
  assert.deepEqual(gone.remaining.map((i) => i.id), ['b', 'c'])
  assert.deepEqual(gone.fixedIds, ['a'])

  const allThere = resolveIssuesAgainstPlain(issues, 'teh cat went home, very very late')
  assert.equal(allThere.remaining.length, 3)
  assert.deepEqual(allThere.fixedIds, [])

  const sticky = resolveIssuesAgainstPlain(issues, 'teh cat went home, very very late', ['b'])
  assert.deepEqual(sticky.remaining.map((i) => i.id), ['a', 'c'])
  assert.deepEqual(sticky.fixedIds, ['b'])

  const everything = resolveIssuesAgainstPlain(issues, '')
  assert.equal(everything.remaining.length, 0)
  assert.deepEqual(everything.fixedIds.sort(), ['a', 'b', 'c'])
}

console.log('gdocs checks ok')
