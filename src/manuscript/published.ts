import { sanitizeWorkSkinCss } from './sanitizeCss'

export type PublishedTheme = 'light' | 'dark'

const BASE_LIGHT = `
html, body { margin: 0; padding: 0; background: #fafafa; color: #333; }
body { font-family: 'Lucida Grande', 'Lucida Sans Unicode', Verdana, Helvetica, sans-serif; font-size: 16px; line-height: 1.45; overflow: visible; }
#workskin {
  max-width: none; margin: 0; padding: 1.25em 1.5em 2.5em;
  position: relative; overflow: visible; display: flow-root;
}
#workskin .userstuff { font-family: 'Lucida Sans', 'Lucida Grande', 'Lucida Sans Unicode', Verdana, sans-serif; font-size: 1.05em; line-height: 1.55; }
#workskin .userstuff p { margin: 1.1em 0; }
#workskin .userstuff h2, #workskin .userstuff h3 { font-family: 'Lucida Sans', 'Lucida Grande', 'Lucida Sans Unicode', Verdana, sans-serif; margin: 1.5em 0 0.75em; }
#workskin .userstuff blockquote { margin: 1em 2em; border-left: 2px solid #999; padding-left: 1em; }
#workskin .userstuff hr { border: none; border-top: 1px solid #999; margin: 1.5em 0; }
#workskin .userstuff ul, #workskin .userstuff ol { margin: 1em 0; padding-left: 2em; }
#workskin .userstuff img { max-width: 100%; height: auto; display: block; }
#workskin .landmark { font-size: 1.2em; border-bottom: 1px solid #bbb; padding-bottom: 0.25em; }
#workskin .mention { background: transparent; }
`

const BASE_DARK = `
html, body { margin: 0; padding: 0; background: #1a1a1a; color: #ddd; }
body { font-family: 'Lucida Grande', 'Lucida Sans Unicode', Verdana, Helvetica, sans-serif; font-size: 16px; line-height: 1.45; overflow: visible; }
#workskin {
  max-width: none; margin: 0; padding: 1.25em 1.5em 2.5em;
  position: relative; overflow: visible; display: flow-root;
}
#workskin .userstuff { font-family: 'Lucida Sans', 'Lucida Grande', 'Lucida Sans Unicode', Verdana, sans-serif; font-size: 1.05em; line-height: 1.55; }
#workskin .userstuff p { margin: 1.1em 0; }
#workskin .userstuff h2, #workskin .userstuff h3 { font-family: 'Lucida Sans', 'Lucida Grande', 'Lucida Sans Unicode', Verdana, sans-serif; margin: 1.5em 0 0.75em; }
#workskin .userstuff blockquote { margin: 1em 2em; border-left: 2px solid #666; padding-left: 1em; }
#workskin .userstuff hr { border: none; border-top: 1px solid #666; margin: 1.5em 0; }
#workskin .userstuff ul, #workskin .userstuff ol { margin: 1em 0; padding-left: 2em; }
#workskin .userstuff img { max-width: 100%; height: auto; display: block; }
#workskin .landmark { font-size: 1.2em; border-bottom: 1px solid #555; padding-bottom: 0.25em; }
#workskin .mention { background: transparent; }
`

function withImgReferrer(html: string) {
  return html.replace(/<img\b([^>]*?)>/gi, (_full, attrs: string) => {
    if (/\breferrerpolicy\s*=/i.test(attrs)) return `<img${attrs}>`
    return `<img referrerpolicy="no-referrer"${attrs}>`
  })
}

export function buildPublishedSrcdoc(opts: {
  title: string
  chapterHtml: string
  workSkinCss?: string
  theme: PublishedTheme
  zoom?: number
}): { srcdoc: string; removed: string[] } {
  const sanitized = sanitizeWorkSkinCss(opts.workSkinCss ?? '')
  const base = opts.theme === 'dark' ? BASE_DARK : BASE_LIGHT
  const zoom = Math.min(2, Math.max(0.5, opts.zoom ?? 1))
  const title = opts.title.replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const body = withImgReferrer(opts.chapterHtml)
  const srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><style>
${base}
#workskin .userstuff { font-size: calc(1.05em * ${zoom}); }
${sanitized.css}
</style></head><body>
<div id="workskin"><div class="userstuff">
<h3 class="landmark heading">${title}</h3>
${body}
</div></div>
</body></html>`
  return { srcdoc, removed: sanitized.removed }
}

/** Size the published iframe to its content; remeasure on resize / image / font load. */
export function attachPublishedFrameFit(frame: HTMLIFrameElement): () => void {
  const cleanups: Array<() => void> = []
  try {
    const doc = frame.contentDocument
    if (!doc?.documentElement) return () => {}

    const measure = () => {
      try {
        const root = doc.documentElement
        const body = doc.body
        const h = Math.max(
          root?.scrollHeight ?? 0,
          root?.offsetHeight ?? 0,
          body?.scrollHeight ?? 0,
          body?.offsetHeight ?? 0,
        )
        if (!h || h <= 0) return
        const fill = !frame.closest('.ms-page-sheet')
        const min = fill ? (frame.parentElement?.clientHeight ?? 0) : 0
        frame.style.height = `${Math.max(h + 8, min)}px`
        frame.style.overflow = 'hidden'
      } catch { /* */ }
    }

    measure()

    const ro = new ResizeObserver(() => measure())
    ro.observe(doc.documentElement)
    if (doc.body) ro.observe(doc.body)
    const workskin = doc.getElementById('workskin')
    if (workskin) ro.observe(workskin)
    cleanups.push(() => ro.disconnect())

    doc.querySelectorAll('img').forEach((img) => {
      const onDone = () => measure()
      img.addEventListener('load', onDone)
      img.addEventListener('error', onDone)
      cleanups.push(() => {
        img.removeEventListener('load', onDone)
        img.removeEventListener('error', onDone)
      })
    })

    // The page never measures shorter than its frame, so let go of the height when a section closes.
    const onToggle = () => {
      const kept: [Element, number][] = []
      for (let el = frame.parentElement; el; el = el.parentElement) kept.push([el, el.scrollTop])
      frame.style.height = 'auto'
      measure()
      for (const [el, top] of kept) el.scrollTop = top
    }
    doc.addEventListener('toggle', onToggle, true)
    cleanups.push(() => doc.removeEventListener('toggle', onToggle, true))

    const fonts = doc.fonts
    if (fonts?.ready) {
      void fonts.ready.then(measure)
    }

    const onWin = () => measure()
    window.addEventListener('resize', onWin)
    cleanups.push(() => window.removeEventListener('resize', onWin))
  } catch { /* opaque frame */ }

  return () => {
    for (const fn of cleanups) fn()
  }
}
