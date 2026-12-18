import assert from 'node:assert/strict'
import { tipTapToHtml, htmlToTipTapJson } from '../src/manuscript/html'
import { prettyPrintHtml } from '../src/manuscript/prettyHtml'
import { buildPublishedSrcdoc } from '../src/manuscript/published'
import { sanitizeWorkSkinCss } from '../src/manuscript/sanitizeCss'
import { LETTER_SKIN_CSS, LETTER_SKIN_HTML } from './fixtures/letter-skin'

// CSS sanitizer: keep dangerous things out
{
  const raw = `
@import url("https://evil.example/x.css");
#workskin .letter { font-family: monospace; background: url(https://cdn.example/ok.png); }
#workskin .ok { background: url(data:image/png;base64,aaa); }
#workskin .nope { background: url(file:///etc/passwd); }
.bad { position: fixed; expression(alert(1)); behavior: url(x); color: red; }
a { background: url("javascript:alert(1)"); }
`
  const r = sanitizeWorkSkinCss(raw)
  assert.ok(r.removed.some((x) => /@import/i.test(x)))
  assert.ok(r.removed.some((x) => /blocked url/i.test(x)))
  assert.ok(r.removed.some((x) => /expression/i.test(x)))
  assert.ok(r.removed.some((x) => /behavior/i.test(x)))
  assert.ok(r.removed.some((x) => /javascript/i.test(x)) || /javascript/i.test(r.css) === false)
  assert.ok(r.removed.some((x) => /position:fixed/i.test(x)))
  assert.ok(r.css.includes('#workskin .letter'))
  assert.ok(r.css.includes('data:image/png'))
  assert.ok(r.css.includes('https://cdn.example/ok.png'))
  assert.ok(/position\s*:\s*absolute/i.test(r.css))
  assert.ok(!/@import/i.test(r.css))
  assert.ok(!/expression\s*\(/i.test(r.css))
  assert.ok(!/javascript:/i.test(r.css))
  assert.ok(!/file:/i.test(r.css))
}

// Letter-skin fixture: rules that AO3 letter skins need must survive
{
  const r = sanitizeWorkSkinCss(LETTER_SKIN_CSS)
  assert.ok(r.css.includes('position: relative') || r.css.includes('position:relative'))
  assert.ok(/position\s*:\s*absolute/i.test(r.css))
  assert.ok(r.css.includes('float: left') || r.css.includes('float:left'))
  assert.ok(r.css.includes('clear: both') || r.css.includes('clear:both'))
  assert.ok(r.css.includes('font-size: 0') || r.css.includes('font-size:0'))
  assert.ok(r.css.includes('transition'))
  assert.ok(r.css.includes('transition-delay'))
  assert.ok(r.css.includes(':hover'))
  assert.ok(r.css.includes('transform'))
  assert.ok(r.css.includes('linear-gradient'))
  assert.ok(r.css.includes('https://cdn.example/stamp.png'))
  assert.ok(r.css.includes('::before') || r.css.includes(':before'))
  assert.ok(r.css.includes('@media'))
  assert.ok(!r.removed.some((x) => /absolute/i.test(x)))
}

// Published wrapper structure + align + empty stamp para
{
  const pub = buildPublishedSrcdoc({
    title: 'Letter',
    chapterHtml: LETTER_SKIN_HTML,
    workSkinCss: LETTER_SKIN_CSS,
    theme: 'light',
    zoom: 1,
  })
  assert.ok(pub.srcdoc.includes('id="workskin"'))
  assert.ok(pub.srcdoc.includes('class="userstuff"'))
  assert.ok(pub.srcdoc.includes('referrerpolicy="no-referrer"') || pub.srcdoc.includes('name="referrer"'))
  assert.ok(pub.srcdoc.includes('position: relative') || pub.srcdoc.includes('position:relative'))
  assert.ok(pub.srcdoc.includes('display: flow-root') || pub.srcdoc.includes('display:flow-root'))
  assert.ok(pub.srcdoc.includes('align="center"'))
  assert.ok(pub.srcdoc.includes('<p><br></p>'))
  assert.ok(pub.srcdoc.includes('trifold_letter'))
  assert.ok(pub.srcdoc.includes('letter_cover_stamp'))
  assert.ok(/position\s*:\s*absolute/i.test(pub.srcdoc))
  assert.ok(pub.srcdoc.includes('https://cdn.example/stamp.png'))
  assert.ok(pub.srcdoc.includes(':hover'))
  assert.ok(pub.srcdoc.includes('font-size: 0') || pub.srcdoc.includes('font-size:0'))
  assert.ok(!/position\s*:\s*fixed/i.test(sanitizeWorkSkinCss(LETTER_SKIN_CSS).css))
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

// Headless render of letter skin (optional if playwright is present)
async function headlessLetterRender() {
  let chromium: { launch: (opts?: object) => Promise<{
    newPage: () => Promise<{
      setContent: (html: string, opts?: object) => Promise<void>
      evaluate: (fn: () => unknown) => Promise<unknown>
      hover: (sel: string) => Promise<void>
      waitForTimeout: (ms: number) => Promise<void>
    }>
    close: () => Promise<void>
  }> }
  try {
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    ;({ chromium } = require('playwright'))
  } catch {
    console.log('preview headless skipped (playwright not available)')
    return
  }

  const pub = buildPublishedSrcdoc({
    title: 'Letter',
    chapterHtml: LETTER_SKIN_HTML,
    workSkinCss: LETTER_SKIN_CSS,
    theme: 'light',
  })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.setContent(pub.srcdoc, { waitUntil: 'domcontentloaded' })
    const metrics = await page.evaluate(() => {
      const skin = document.getElementById('workskin')
      const letter = document.querySelector('.trifold_letter') as HTMLElement | null
      const stamp = document.querySelector('.letter_cover_stamp') as HTMLElement | null
      const addr = document.querySelector('.letter_cover_text') as HTMLElement | null
      const bodyCard = document.querySelector('.letter_body_card') as HTMLElement | null
      if (!skin || !letter || !stamp || !addr || !bodyCard) {
        return { ok: false, reason: 'missing nodes' }
      }
      const lr = letter.getBoundingClientRect()
      const sr = stamp.getBoundingClientRect()
      const ar = addr.getBoundingClientRect()
      const br = bodyCard.getBoundingClientRect()
      const stampPos = getComputedStyle(stamp).position
      const letterFs = getComputedStyle(letter).fontSize
      const overlapsBody = !(lr.bottom <= br.top + 1 || br.bottom <= lr.top + 1)
        && !(lr.right <= br.left + 1 || br.right <= lr.left + 1)
        && Math.min(lr.bottom, br.bottom) - Math.max(lr.top, br.top) > 8
      return {
        ok: true,
        stampPos,
        letterFs,
        letterH: lr.height,
        stampInside: sr.top >= lr.top - 1 && sr.left >= lr.left - 1,
        addrInside: ar.top >= lr.top - 1,
        bodyBelow: br.top >= lr.bottom - 2,
        overlapsBody,
        scrollH: document.documentElement.scrollHeight,
      }
    }) as {
      ok: boolean
      reason?: string
      stampPos?: string
      letterFs?: string
      letterH?: number
      stampInside?: boolean
      addrInside?: boolean
      bodyBelow?: boolean
      overlapsBody?: boolean
      scrollH?: number
    }
    assert.equal(metrics.ok, true, metrics.reason || 'render failed')
    assert.equal(metrics.stampPos, 'absolute')
    assert.equal(metrics.letterFs, '0px')
    assert.ok((metrics.letterH ?? 0) >= 200)
    assert.equal(metrics.stampInside, true)
    assert.equal(metrics.addrInside, true)
    assert.equal(metrics.bodyBelow, true)
    assert.equal(metrics.overlapsBody, false)

    await page.hover('.trifold_letter')
    await page.waitForTimeout(50)
    const afterHover = await page.evaluate(() => {
      const letter = document.querySelector('.trifold_letter') as HTMLElement
      return letter.getBoundingClientRect().height
    }) as number
    // transition is 2s; computed target height should be mid-flight or full
    assert.ok(afterHover >= 240)
  } finally {
    await browser.close()
  }
}

await headlessLetterRender()
console.log('preview checks ok')
