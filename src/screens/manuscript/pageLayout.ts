export type PageMode = 'pageless' | 'page'
export type PageSize = 'letter' | 'a4'
export type PageMargin = 'narrow' | 'normal' | 'wide'

export type PagePrefs = {
  mode: PageMode
  size: PageSize
  margin: PageMargin
}

const KEY = 'fabula.msPage'

const SIZE_IN: Record<PageSize, { w: number; h: number }> = {
  letter: { w: 8.5, h: 11 },
  a4: { w: 8.27, h: 11.69 },
}

const MARGIN_IN: Record<PageMargin, number> = {
  narrow: 0.5,
  normal: 1,
  wide: 1.5,
}

export function loadPagePrefs(): PagePrefs {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { mode: 'pageless', size: 'letter', margin: 'normal' }
    const v = JSON.parse(raw) as Partial<PagePrefs>
    return {
      mode: v.mode === 'page' ? 'page' : 'pageless',
      size: v.size === 'a4' ? 'a4' : 'letter',
      margin: v.margin === 'narrow' || v.margin === 'wide' ? v.margin : 'normal',
    }
  } catch {
    return { mode: 'pageless', size: 'letter', margin: 'normal' }
  }
}

export function savePagePrefs(prefs: PagePrefs) {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)) } catch { /* */ }
}

export function pageOuterPx(prefs: PagePrefs, dpi = 96) {
  const s = SIZE_IN[prefs.size]
  return {
    width: Math.round(s.w * dpi),
    height: Math.round(s.h * dpi),
  }
}

export function pageMarginPx(prefs: PagePrefs, dpi = 96) {
  return Math.round(MARGIN_IN[prefs.margin] * dpi)
}

export function pageInnerPx(prefs: PagePrefs, dpi = 96) {
  const outer = pageOuterPx(prefs, dpi)
  const m = pageMarginPx(prefs, dpi)
  return {
    width: outer.width - m * 2,
    height: outer.height - m * 2,
  }
}

/** Rough words-per-page from content area (serif ~12pt, ~1.7 line height). */
export function estimateWordsPerPage(prefs: PagePrefs, zoom = 1): number {
  const z = Math.min(2, Math.max(0.5, zoom))
  const inner = pageInnerPx(prefs)
  const lineH = 20 * z
  const lines = Math.max(1, Math.floor(inner.height / lineH))
  const charsPerLine = Math.max(20, Math.floor(inner.width / (7.2 * z)))
  const wordsPerLine = charsPerLine / 5
  return Math.round(lines * wordsPerLine)
}

export function docxMarginInches(prefs: PagePrefs): number {
  return MARGIN_IN[prefs.margin]
}
