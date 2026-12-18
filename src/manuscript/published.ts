import { sanitizeWorkSkinCss } from './sanitizeCss'

export type PublishedTheme = 'light' | 'dark'

const BASE_LIGHT = `
html, body { margin: 0; padding: 0; background: #fafafa; color: #333; }
body { font-family: 'Lucida Grande', 'Lucida Sans Unicode', Verdana, Helvetica, sans-serif; font-size: 16px; line-height: 1.45; }
#workskin { max-width: none; margin: 0; padding: 1.25em 1.5em 2.5em; }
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
body { font-family: 'Lucida Grande', 'Lucida Sans Unicode', Verdana, Helvetica, sans-serif; font-size: 16px; line-height: 1.45; }
#workskin { max-width: none; margin: 0; padding: 1.25em 1.5em 2.5em; }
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
  const srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
${base}
#workskin .userstuff { font-size: calc(1.05em * ${zoom}); }
${sanitized.css}
</style></head><body>
<div id="workskin"><div class="userstuff">
<h3 class="landmark heading">${title}</h3>
${opts.chapterHtml}
</div></div>
</body></html>`
  return { srcdoc, removed: sanitized.removed }
}
