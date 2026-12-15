import assert from 'node:assert/strict'
import {
  buildLtDataXml,
  isPublicLanguageToolUrl,
  matchesToIssues,
  mergeWithLanguageTool,
  normalizeLanguageToolBase,
  PUBLIC_LT_BASE,
} from '../src/editor/nlp/languagetool'
import type { EditorIssue } from '../src/db/schema'

assert.equal(normalizeLanguageToolBase('http://127.0.0.1:8010/'), 'http://127.0.0.1:8010')
assert.equal(normalizeLanguageToolBase('http://127.0.0.1:8010/v2/check'), 'http://127.0.0.1:8010')
assert.ok(isPublicLanguageToolUrl(PUBLIC_LT_BASE))
assert.ok(!isPublicLanguageToolUrl('http://127.0.0.1:8010'))

{
  const text = 'He said, "Hello there," softly.'
  const xml = buildLtDataXml(text, true)
  assert.ok(xml)
  assert.ok(xml!.includes('<markup>'))
  assert.ok(xml!.includes('<text>'))
  assert.equal(buildLtDataXml(text, false), null)
}

{
  const para = 'I has a apple.'
  const matches = [{
    message: 'Did you mean “have”?',
    offset: 2,
    length: 3,
    replacements: [{ value: 'have' }],
    rule: { id: 'TEST', category: { id: 'GRAMMAR' } },
  }]
  const issues = matchesToIssues(
    matches,
    para,
    [{ p: 0, start: 0, end: para.length }],
    new Map([[0, para]]),
  )
  assert.equal(issues.length, 1)
  assert.equal(issues[0]!.quote, 'has')
  assert.equal(issues[0]!.replacement, 'have')
  assert.ok(para.includes(issues[0]!.quote))
}

{
  const local: EditorIssue[] = [{
    id: '0|grammar|teh',
    p: 0,
    quote: 'teh',
    replacement: 'the',
    type: 'spelling',
    why: 'local',
  }]
  const lt: EditorIssue[] = [{
    id: '0|spelling|teh',
    p: 0,
    quote: 'teh',
    replacement: 'the',
    type: 'spelling',
    why: 'LanguageTool typo',
  }]
  const merged = mergeWithLanguageTool(local, lt)
  assert.equal(merged.length, 1)
  assert.equal(merged[0]!.why, 'LanguageTool typo')
}

console.log('lt-check: ok (no network)')
