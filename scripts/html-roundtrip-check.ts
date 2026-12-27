import assert from 'node:assert/strict'
import { DOMParser } from 'linkedom'
import { tipTapToHtml, htmlToTipTapJson, safeUrl } from '../src/manuscript/html'
import { prettyPrintHtml } from '../src/manuscript/prettyHtml'
import { paragraphsFromTipTapJson } from '../src/editor/paragraphs'
import { applyIssueToTipTapJson } from '../src/editor/apply'
import { tipTapToPlain } from '../src/db/chapters'

;(globalThis as unknown as { DOMParser: typeof DOMParser }).DOMParser = DOMParser

function textOf(json: string): string {
  const walk = (n: { type?: string; text?: string; content?: unknown[]; attrs?: Record<string, unknown> }): string => {
    if (typeof n.text === 'string') return n.text
    if (n.type === 'mention') return `@${n.attrs?.label ?? n.attrs?.id ?? ''}`
    if (n.type === 'hardBreak') return '\n'
    if (Array.isArray(n.content)) return (n.content as typeof n[]).map(walk).join('')
    return ''
  }
  const doc = JSON.parse(json) as { content?: unknown[] }
  return (doc.content ?? []).map((n) => walk(n as Parameters<typeof walk>[0])).join('\n')
}

function roundTripThroughPretty(html: string): string {
  const pretty = prettyPrintHtml(html)
  return tipTapToHtml(htmlToTipTapJson(pretty))
}

{
  assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a')
  assert.equal(safeUrl('http://example.com'), 'http://example.com')
  assert.equal(safeUrl('mailto:a@b.com', true), 'mailto:a@b.com')
  assert.equal(safeUrl('mailto:a@b.com', false), null)
  assert.equal(safeUrl('javascript:alert(1)'), null)
  assert.equal(safeUrl('javascript:alert(1)', true), null)
  assert.equal(safeUrl('data:text/html,x'), null)
  assert.equal(safeUrl(''), null)
}

{
  const json = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { textAlign: 'center', class: 'letter' },
        content: [
          { type: 'text', text: 'Hi ' },
          { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'ital', marks: [{ type: 'italic' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'under', marks: [{ type: 'underline' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'strike', marks: [{ type: 'strike' }] },
          { type: 'text', text: ' ' },
          {
            type: 'text',
            text: 'link',
            marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
          },
        ],
      },
      {
        type: 'blockquote',
        content: [
          {
            type: 'paragraph',
            attrs: { textAlign: 'right' },
            content: [{ type: 'text', text: 'Quoted' }],
          },
          {
            type: 'bulletList',
            content: [{
              type: 'listItem',
              content: [{
                type: 'paragraph',
                attrs: { class: 'note' },
                content: [{ type: 'text', text: 'Item' }],
              }],
            }],
          },
        ],
      },
      {
        type: 'image',
        attrs: { src: 'https://cdn.example/x.png', alt: 'Cover' },
      },
      {
        type: 'paragraph',
        content: [{
          type: 'text',
          text: 'bad',
          marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
        }],
      },
    ],
  })

  const html = tipTapToHtml(json)
  assert.ok(html.includes('<u>under</u>'))
  assert.ok(html.includes('<s>strike</s>'))
  assert.ok(html.includes('<a href="https://example.com">link</a>'))
  assert.ok(html.includes('align="center"'))
  assert.ok(html.includes('class="letter"'))
  assert.ok(html.includes('<blockquote>'))
  assert.ok(html.includes('align="right"'))
  assert.ok(html.includes('<ul>'))
  assert.ok(html.includes('class="note"'))
  assert.ok(html.includes('<img src="https://cdn.example/x.png" alt="Cover" referrerpolicy="no-referrer">'))
  assert.ok(!html.includes('javascript:'))
  assert.ok(html.includes('>bad<') || html.includes('bad'))

  const back = htmlToTipTapJson(html)
  const again = tipTapToHtml(back)
  assert.ok(again.includes('<u>under</u>'))
  assert.ok(again.includes('<s>strike</s>'))
  assert.ok(again.includes('<a href="https://example.com">link</a>'))
  assert.ok(again.includes('align="center"'))
  assert.ok(again.includes('class="letter"'))
  assert.ok(again.includes('align="right"'))
  assert.ok(again.includes('class="note"'))
  assert.ok(again.includes('<img src="https://cdn.example/x.png" alt="Cover" referrerpolicy="no-referrer">'))
  assert.ok(!again.includes('javascript:'))
}

{
  const poisoned = htmlToTipTapJson(
    '<p><a href="javascript:alert(1)">x</a></p><p><img src="javascript:evil" alt="n"></p>',
  )
  const html = tipTapToHtml(poisoned)
  assert.ok(!html.includes('javascript:'))
  assert.ok(html.includes('x'))
}

{
  const src = '<p align="justify">J</p><h2 align="center">H</h2><p><s>old</s><strike>s2</strike><del>d</del></p>'
  const json = htmlToTipTapJson(src)
  const html = tipTapToHtml(json)
  assert.ok(html.includes('align="justify"'))
  assert.ok(html.includes('align="center"'))
  assert.ok(html.includes('<s>old</s>'))
  assert.ok(html.includes('<s>s2</s>'))
  assert.ok(html.includes('<s>d</s>'))
}

// loose text next to blocks
{
  const json = htmlToTipTapJson('Hello<p>inside</p>tail')
  const t = textOf(json)
  assert.ok(t.includes('Hello'))
  assert.ok(t.includes('inside'))
  assert.ok(t.includes('tail'))
  const html = tipTapToHtml(json)
  assert.ok(html.includes('Hello'))
  assert.ok(html.includes('inside'))
  assert.ok(html.includes('tail'))
}

// loose text inside div / blockquote / li
{
  const json = htmlToTipTapJson(
    '<div class="box">before<p>mid</p>after</div>'
    + '<blockquote>bq<p>inner</p>end</blockquote>'
    + '<ul><li>loose<p>para</p></li></ul>',
  )
  const t = textOf(json)
  assert.ok(t.includes('before'))
  assert.ok(t.includes('mid'))
  assert.ok(t.includes('after'))
  assert.ok(t.includes('bq'))
  assert.ok(t.includes('inner'))
  assert.ok(t.includes('end'))
  assert.ok(t.includes('loose'))
  assert.ok(t.includes('para'))
}

// blank-line plain text
{
  const json = htmlToTipTapJson('One block\n\nTwo block')
  const doc = JSON.parse(json) as { content: { type: string; content?: { text?: string }[] }[] }
  assert.equal(doc.content.length, 2)
  assert.equal(doc.content[0]?.content?.[0]?.text, 'One block')
  assert.equal(doc.content[1]?.content?.[0]?.text, 'Two block')
}

// unsupported tags keep text; script/style discarded
{
  const json = htmlToTipTapJson(
    '<h1>Title</h1><center>C</center><p>ok<sup>2</sup></p>'
    + '<table><tr><td><p>cell</p></td></tr></table>'
    + '<script>evil()</script><style>.x{}</style>keep',
  )
  const t = textOf(json)
  assert.ok(t.includes('Title'))
  assert.ok(t.includes('C'))
  assert.ok(t.includes('ok'))
  assert.ok(t.includes('2'))
  assert.ok(t.includes('cell'))
  assert.ok(t.includes('keep'))
  assert.ok(!t.includes('evil'))
  assert.ok(!t.includes('.x'))
  const html = tipTapToHtml(json)
  assert.ok(!html.includes('<script'))
  assert.ok(!html.includes('evil'))
}

// pretty-print whitespace: one-char edit leaves other text unchanged
{
  const srcJson = JSON.stringify({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Alpha' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Beta' }] },
    ],
  })
  const exported = tipTapToHtml(srcJson)
  const pretty = prettyPrintHtml(exported)
  assert.ok(pretty.includes('\n'))
  const edited = pretty.replace('Alpha', 'AlphX')
  const back = htmlToTipTapJson(edited)
  const again = tipTapToHtml(back)
  assert.ok(again.includes('AlphX'))
  assert.ok(again.includes('Beta'))
  assert.ok(!again.includes('Alpha'))
  const paras = (JSON.parse(back) as { content: unknown[] }).content
  assert.equal(paras.length, 2)
}

// mentions: data-id round-trip; missing id stays plain text
{
  const withId = JSON.stringify({
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Hi ' },
        { type: 'mention', attrs: { id: 'c1', label: 'Ada' } },
      ],
    }],
  })
  const names = new Map([['c1', 'Ada']])
  const html = tipTapToHtml(withId, names)
  assert.ok(html.includes('class="mention"'))
  assert.ok(html.includes('data-id="c1"'))
  assert.ok(html.includes('@Ada'))
  const back = htmlToTipTapJson(html)
  const again = tipTapToHtml(back, names)
  assert.ok(again.includes('data-id="c1"'))
  assert.ok(again.includes('@Ada'))
  const node = (JSON.parse(back) as {
    content: { content: { type: string; attrs?: { id?: string; label?: string } }[] }[]
  }).content[0]?.content?.find((n) => n.type === 'mention')
  assert.equal(node?.attrs?.id, 'c1')

  const noId = htmlToTipTapJson('<p><span class="mention">@Ghost</span></p>')
  const noIdDoc = JSON.parse(noId) as { content: { content: { type: string }[] }[] }
  assert.ok(!noIdDoc.content[0]?.content?.some((n) => n.type === 'mention'))
  assert.ok(textOf(noId).includes('@Ghost'))
}

// round trip through prettyHtml for the cases above
{
  const loose = roundTripThroughPretty('Hello<p>inside</p>tail<em>x</em>')
  assert.ok(loose.includes('Hello'))
  assert.ok(loose.includes('inside'))
  assert.ok(loose.includes('tail'))
  assert.ok(loose.includes('<em>x</em>') || loose.includes('x'))

  const plain = roundTripThroughPretty('One block\n\nTwo block')
  assert.ok(plain.includes('One block'))
  assert.ok(plain.includes('Two block'))

  const unsupported = roundTripThroughPretty('<h1>Title</h1><p>ok<sup>2</sup></p><script>x</script>')
  assert.ok(unsupported.includes('Title'))
  assert.ok(unsupported.includes('ok'))
  assert.ok(unsupported.includes('2'))
  assert.ok(!unsupported.includes('script'))

  const mentionHtml = tipTapToHtml(JSON.stringify({
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{ type: 'mention', attrs: { id: 'p1', label: 'Paris' } }],
    }],
  }))
  const mentionBack = roundTripThroughPretty(mentionHtml)
  assert.ok(mentionBack.includes('data-id="p1"'))
  assert.ok(mentionBack.includes('@Paris'))
}

// prettyPrint must not change text next to inline marks
{
  const srcJson = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'loose text ' },
          { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
          { type: 'text', text: ' and ' },
          { type: 'text', text: 'italic', marks: [{ type: 'italic' }] },
          { type: 'text', text: ' ' },
          {
            type: 'text',
            text: ' link ',
            marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
          },
          { type: 'text', text: ' ' },
          { type: 'mention', attrs: { id: 'm1', label: 'Ada' } },
          { type: 'text', text: ' end' },
        ],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'before' },
          {
            type: 'text',
            text: ' nested ',
            marks: [{ type: 'bold' }, { type: 'italic' }],
          },
          { type: 'text', text: 'after' },
        ],
      },
    ],
  })
  const names = new Map([['m1', 'Ada']])
  const once = tipTapToHtml(srcJson, names)
  const twice = tipTapToHtml(htmlToTipTapJson(prettyPrintHtml(once)), names)
  assert.equal(twice, once)
}

// click-to-open sections
{
  const src = '<details class="diary"><summary class="t"><em>Click <b>me</b></em></summary>'
    + '<div class="diary-page"><p class="diary-voice">Hidden</p></div>loose'
    + '<details open><summary>Inner</summary><p>deep</p></details></details><p>after</p>'
  const once = tipTapToHtml(htmlToTipTapJson(src))
  for (const part of [
    '<details class="diary">', '<summary class="t"><em>Click </em>', '</summary>', '<div class="diary-page">',
    '<p class="diary-voice">Hidden</p>', '<p>loose</p>', '<details open="open">', '<summary>Inner</summary>',
  ]) assert.ok(once.includes(part), `${part} in ${once}`)
  assert.ok(once.indexOf('Hidden') < once.lastIndexOf('</details>'))
  assert.ok(once.indexOf('after') > once.lastIndexOf('</details>'))
  assert.equal(roundTripThroughPretty(once), once)
  assert.equal(roundTripThroughPretty(roundTripThroughPretty(once)), once)

  // no summary, or one that is not first
  assert.ok(tipTapToHtml(htmlToTipTapJson('<details><p>x</p></details>')).includes('<summary>Details</summary>'))
  const late = tipTapToHtml(htmlToTipTapJson('<details><p>x</p><summary>S</summary></details>'))
  assert.ok(late.indexOf('<summary>S</summary>') < late.indexOf('<p>x</p>'))

  // the checker sees the title and the hidden text as separate paragraphs, and fixes the right one
  const json = htmlToTipTapJson('<p>one</p><details><summary>teh title</summary><p>teh text</p></details><p>two</p>')
  assert.deepEqual(paragraphsFromTipTapJson(json).map((p) => p.text), ['one', 'teh title', 'teh text', 'two'])
  const fixed = applyIssueToTipTapJson(json, 2, 'teh', 'the')
  assert.ok(fixed.ok && fixed.content.includes('teh title') && fixed.content.includes('the text'))
  assert.equal(tipTapToPlain(json), 'one\nteh title\nteh text\ntwo')
}

console.log('html-roundtrip checks ok')
