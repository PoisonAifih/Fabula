import assert from 'node:assert/strict'
import { tipTapToHtml, htmlToTipTapJson } from '../src/manuscript/html'
import { prettyPrintHtml } from '../src/manuscript/prettyHtml'
import { sanitizeWorkSkinCss } from '../src/manuscript/sanitizeCss'

// CSS sanitizer
{
  const raw = `
@import url("https://evil.example/x.css");
#workskin .letter { font-family: monospace; background: url(https://evil/x.png); }
#workskin .ok { background: url(data:image/png;base64,aaa); }
.bad { position: fixed; expression(alert(1)); behavior: url(x); color: red; }
a { background: url("javascript:alert(1)"); }
`
  const r = sanitizeWorkSkinCss(raw)
  assert.ok(r.removed.some((x) => /@import/i.test(x)))
  assert.ok(r.removed.some((x) => /url/i.test(x)))
  assert.ok(r.removed.some((x) => /expression/i.test(x)))
  assert.ok(r.removed.some((x) => /behavior/i.test(x)))
  assert.ok(r.removed.some((x) => /javascript/i.test(x)) || /javascript/i.test(r.css) === false)
  assert.ok(r.removed.some((x) => /position/i.test(x)))
  assert.ok(r.css.includes('#workskin .letter'))
  assert.ok(r.css.includes('data:image/png'))
  assert.ok(!/@import/i.test(r.css))
  assert.ok(!/expression\s*\(/i.test(r.css))
}

// HTML pretty-printer
{
  const pretty = prettyPrintHtml('<p>Hi</p><div class="letter"><p>Inside</p></div>')
  assert.ok(pretty.includes('<p>'))
  assert.ok(pretty.includes('Hi'))
  assert.ok(pretty.includes('<div class="letter">'))
  assert.ok(pretty.includes('Inside'))
  assert.ok(pretty.split('\n').length >= 3)
}

// Class preservation round-trip
{
  const editorJson = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { class: 'letter' },
        content: [{ type: 'text', text: 'Dear friend,' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Normal ' },
          {
            type: 'text',
            text: 'aside',
            marks: [{ type: 'classSpan', attrs: { class: 'whisper' } }],
          },
          { type: 'text', text: '.' },
        ],
      },
    ],
  })
  const back = tipTapToHtml(editorJson)
  assert.ok(back.includes('class="letter"'))
  assert.ok(back.includes('class="whisper"'))
  assert.ok(back.includes('Dear friend'))

  if (typeof DOMParser !== 'undefined') {
    const src = '<p class="letter">Dear friend,</p><p>Normal <span class="whisper">aside</span>.</p>'
    const json = htmlToTipTapJson(src)
    const doc = JSON.parse(json) as {
      content?: { type?: string; attrs?: { class?: string } }[]
    }
    assert.equal(doc.content?.[0]?.attrs?.class, 'letter')
    assert.ok(tipTapToHtml(json).includes('class="whisper"'))
  }
}

console.log('preview checks ok')
