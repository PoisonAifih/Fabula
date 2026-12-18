export type SanitizeCssResult = {
  css: string
  removed: string[]
}

function isAllowedCssUrl(href: string): boolean {
  const h = href.trim()
  if (!h) return false
  if (/^(javascript|vbscript):/i.test(h)) return false
  if (/^data:image\//i.test(h)) return true
  if (/^data:/i.test(h)) return false
  if (/^(https?:|\/\/)/i.test(h)) return true
  // relative path (no scheme)
  if (!/^[a-z][a-z0-9+.-]*:/i.test(h)) return true
  return false
}

/** Strip CSS AO3 / Fabula preview does not allow. */
export function sanitizeWorkSkinCss(raw: string): SanitizeCssResult {
  const removed: string[] = []
  let css = raw ?? ''

  const strip = (re: RegExp, label: string) => {
    const next = css.replace(re, () => {
      if (!removed.includes(label)) removed.push(label)
      return ''
    })
    css = next
  }

  strip(/@import\b[^;]*;?/gi, 'Removed @import (AO3 doesn\'t allow it)')
  strip(/expression\s*\(/gi, 'Removed expression()')
  strip(/behavior\s*:/gi, 'Removed behavior')
  strip(/-moz-binding\s*:/gi, 'Removed -moz-binding')

  css = css.replace(/url\s*\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, _q, href: string) => {
    if (isAllowedCssUrl(href)) return full
    if (/javascript\s*:/i.test(href)) {
      if (!removed.includes('Removed javascript:')) removed.push('Removed javascript:')
    } else if (!removed.includes('Removed blocked url()')) {
      removed.push('Removed blocked url()')
    }
    return 'url()'
  })

  strip(/javascript\s*:/gi, 'Removed javascript:')

  // fixed escapes the frame; keep absolute/relative for letter skins
  css = css.replace(/\bposition\s*:\s*fixed\s*;?/gi, () => {
    if (!removed.includes('Neutralized position:fixed')) removed.push('Neutralized position:fixed')
    return 'position: absolute;'
  })

  return { css: css.trim(), removed }
}

export function classesFromSkinCss(css: string): string[] {
  const found = new Set<string>()
  const re = /\.([a-zA-Z_][\w-]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css))) found.add(m[1])
  return [...found].sort()
}
