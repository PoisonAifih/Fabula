import { chapterPlainText, countChapterWords } from '../db/chapters'
import type { Chapter, ID, Project } from '../db/schema'
import { tipTapToHtml } from '../manuscript/html'
import { sanitizeWorkSkinCss } from '../manuscript/sanitizeCss'
import { sanitizeFilename } from './select'

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function buildHtmlExport(opts: {
  project: Project
  chapters: Chapter[]
  includeWorkSkin?: boolean
  titlePage?: boolean
  author?: string
  nameById?: Map<ID, string>
}): { filename: string; html: string } {
  const nameById = opts.nameById ?? new Map()
  const words = opts.chapters.reduce((n, c) => n + countChapterWords(c), 0)
  const sections = opts.chapters.map((c, i) => {
    if (c.gdocText?.trim()) {
      const paras = c.gdocText.split(/\n\s*\n/).map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')
      return `<section>\n<h1>${i + 1}. ${escapeHtml(c.title || 'Untitled')}</h1>\n${paras}\n</section>`
    }
    const html = tipTapToHtml(c.content, nameById)
    return `<section>\n<div id="workskin"><div class="userstuff">\n<h1>${i + 1}. ${escapeHtml(c.title || 'Untitled')}</h1>\n${html}\n</div></div>\n</section>`
  }).join('\n')

  const skin = opts.includeWorkSkin && opts.project.workSkinCss
    ? sanitizeWorkSkinCss(opts.project.workSkinCss).css
    : ''

  const titleBlock = opts.titlePage !== false
    ? `<header class="title-page">
<h1>${escapeHtml(opts.project.title || 'Manuscript')}</h1>
${opts.author?.trim() ? `<p class="author">${escapeHtml(opts.author.trim())}</p>` : ''}
<p class="words">${words} words</p>
</header>`
    : ''

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(opts.project.title)}</title>
<style>
body{font-family:Georgia,serif;max-width:70ch;margin:2rem auto;line-height:1.7;color:#1a1510}
h1{font-size:1.6rem}h2{font-size:1.3rem}h3{font-size:1.15rem}
hr{border:none;text-align:center;margin:1.6em 0}hr::after{content:"* * *";color:#888}
.mention{background:#f0e6c8;border-radius:3px;padding:0 3px}
blockquote{border-left:3px solid #c4a35a;padding-left:1em;color:#666;font-style:italic}
img{max-width:100%;height:auto;display:block}
.title-page{text-align:center;margin-bottom:3rem}
section{page-break-before:always}section:first-of-type{page-break-before:auto}
${skin}
</style></head><body>
${titleBlock}
${sections}
</body></html>`

  const base = opts.chapters.length > 1
    ? sanitizeFilename(opts.project.title, 'manuscript')
    : sanitizeFilename(opts.chapters[0]?.title || 'chapter', 'chapter')
  return { filename: `${base}.html`, html }
}

export function buildMdExport(opts: {
  project: Project
  chapters: Chapter[]
  titlePage?: boolean
  author?: string
}): { filename: string; md: string } {
  const parts: string[] = []
  if (opts.titlePage !== false && opts.chapters.length > 1) {
    parts.push(`# ${opts.project.title.trim() || 'Manuscript'}`)
    if (opts.author?.trim()) parts.push(`*${opts.author.trim()}*`)
    parts.push('')
  }
  opts.chapters.forEach((c, i) => {
    parts.push(`# ${c.title.trim() || `Chapter ${i + 1}`}`)
    parts.push('')
    parts.push(chapterPlainText(c))
    parts.push('')
  })
  const base = opts.chapters.length > 1
    ? sanitizeFilename(opts.project.title, 'manuscript')
    : sanitizeFilename(opts.chapters[0]?.title || 'chapter', 'chapter')
  return { filename: `${base}.md`, md: parts.join('\n').trimEnd() + '\n' }
}
