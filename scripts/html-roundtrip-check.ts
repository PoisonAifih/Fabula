import assert from 'node:assert/strict'
import { DOMParser } from 'linkedom'
import { tipTapToHtml, htmlToTipTapJson, safeUrl } from '../src/manuscript/html'

;(globalThis as unknown as { DOMParser: typeof DOMParser }).DOMParser = DOMParser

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
  assert.ok(html.includes('<img src="https://cdn.example/x.png" alt="Cover">'))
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
  assert.ok(again.includes('<img src="https://cdn.example/x.png" alt="Cover">'))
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

console.log('html-roundtrip checks ok')
