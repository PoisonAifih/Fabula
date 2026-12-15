export type SanitizeCssResult = {
  css: string
  removed: string[]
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
  strip(/javascript\s*:/gi, 'Removed javascript:')
  strip(/-moz-binding\s*:/gi, 'Removed -moz-binding')

  // url(...) except data:
  css = css.replace(/url\s*\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, _q, href: string) => {
    const h = href.trim()
    if (/^data:/i.test(h)) return full
    if (!removed.includes('Removed external url()')) removed.push('Removed external url()')
    return 'url()'
  })

  // Conservative: strip fixed/absolute positioning declarations
  strip(/\bposition\s*:\s*(fixed|absolute)\s*;?/gi, 'Removed position:fixed/absolute')

  return { css: css.trim(), removed }
}

export function classesFromSkinCss(css: string): string[] {
  const found = new Set<string>()
  const re = /\.([a-zA-Z_][\w-]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css))) found.add(m[1])
  return [...found].sort()
}

export const AO3_SKIN_EXAMPLE = `/* Scoped under #workskin — AO3 work skin style */
#workskin .letter {
  font-family: monospace;
  border: 1px solid;
  padding: 0.75em 1em;
  white-space: pre-wrap;
}
#workskin .whisper {
  font-style: italic;
  opacity: 0.9;
}
`
