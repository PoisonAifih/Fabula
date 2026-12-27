import { FLUSH_EVENT } from '../lib/phoneApp'

/** Relative links (the privacy page) live on the website, not inside the app. */
const SITE = 'https://poisonaifih.github.io/Fabula/'

type PhoneMessage =
  | { type: 'theme'; theme: string; color: string }
  | { type: 'open'; url: string }
  | { type: 'exit' }

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (data: string) => void }
    fabulaPhone?: { back: () => void; flush: () => void }
  }
}

function send(message: PhoneMessage) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(message))
}

function openOutside(href: string) {
  let url: URL
  try { url = new URL(href, SITE) } catch { return }
  if (['http:', 'https:', 'mailto:'].includes(url.protocol)) send({ type: 'open', url: url.href })
}

function watchTheme() {
  const root = document.documentElement
  const report = () => send({
    type: 'theme',
    theme: root.dataset.theme ?? 'dark',
    color: getComputedStyle(root).getPropertyValue('--desk-1').trim(),
  })
  new MutationObserver(report).observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  report()
}

function watchLinks() {
  document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest?.('a[href]')
    if (!link || link.closest('[contenteditable="true"]')) return
    const href = link.getAttribute('href') ?? ''
    if (href.startsWith('#')) return
    event.preventDefault()
    openOutside(href)
  }, true)
  window.open = (url) => {
    if (url) openOutside(String(url))
    return null
  }
}

/** Things the back button closes before it leaves the screen, topmost first. */
const OPEN_LAYERS: [shown: string, closer: string][] = [
  ['.veil', '.veil'],
  ['.ttable-veil', '.ttable-veil'],
  ['.map-veil', '.map-veil'],
  ['.ms-link-overlay', '.ms-link-overlay'],
  ['.detect-drawer', '.detect-close'],
  ['.ms-side-open .ms-side-stack:not(.ms-side-stack-hidden)', '.ms-side-open .ms-side-stack:not(.ms-side-stack-hidden) .ms-side-collapse'],
  ['.ui-menu', '[aria-haspopup="menu"][aria-controls][aria-expanded="true"]'],
  ['.ms-list-open .ms-editor', '.ms-chapters-toggle'],
]

function back() {
  for (const [shown, closer] of OPEN_LAYERS) {
    if (!document.querySelector(shown)) continue
    document.querySelector<HTMLElement>(closer)?.click()
    return
  }
  const path = location.hash.replace(/^#/, '').split('?')[0]
  if (path === '' || path === '/') send({ type: 'exit' })
  else if ((history.state as { idx?: number } | null)?.idx) history.back()
  else location.replace('#/')
}

function flush() {
  const active = document.activeElement
  // Some fields save when they lose focus. The story editor saves through the event.
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur()
  window.dispatchEvent(new Event(FLUSH_EVENT))
}

/** When the keyboard shrinks the screen, keep the line being typed in view. */
function watchKeyboard() {
  let height = window.innerHeight
  window.addEventListener('resize', () => {
    const shrank = window.innerHeight < height
    height = window.innerHeight
    if (!shrank) return
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
        active.scrollIntoView({ block: 'center' })
        return
      }
      const selection = window.getSelection()
      if (!(active instanceof HTMLElement) || !active.isContentEditable || !selection?.rangeCount) return
      const range = selection.getRangeAt(0)
      let rect = range.getBoundingClientRect()
      // A caret on an empty line has no box of its own.
      if (!rect.height) {
        const node = range.startContainer
        rect = (node instanceof Element ? node : node.parentElement ?? active).getBoundingClientRect()
      }
      const below = rect.bottom - (window.innerHeight - 32)
      if (below > 0) window.scrollBy(0, below)
      else if (rect.top < 64) window.scrollBy(0, rect.top - 64)
    })
  })
}

export function startPhoneBridge() {
  window.fabulaPhone = { back, flush }
  watchTheme()
  watchLinks()
  watchKeyboard()
}
