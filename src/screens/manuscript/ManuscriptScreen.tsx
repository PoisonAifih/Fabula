import {
  useCallback, useEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent,
} from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import TextAlign from '@tiptap/extension-text-align'
import Mention from '@tiptap/extension-mention'
import type { SuggestionProps } from '@tiptap/suggestion'
import { safeUrl } from '../../manuscript/html'
import { listCharacters } from '../../db/characters'
import {
  addIgnoredMarks, chapterPlainText, countChapterWords, createChapter, deleteChapter,
  listChapters, parseGoogleDocUrl, reorderChapters, updateChapter,
} from '../../db/chapters'
import { db } from '../../db/db'
import { listEntities, listEntitiesByKind } from '../../db/entities'
import { listEvents } from '../../db/timelines'
import type { Chapter, Character, Entity, ID, Project, StoryEvent } from '../../db/schema'
import AlertBadge from '../../components/AlertBadge'
import { formatStoryTime } from '../../lib/time'
import { googleDocEditUrl, googleDocPreviewUrl } from '../../gdocs/url'
import { formatSyncedAgo, gdocsUserMessage, refreshProjectFromGdoc } from '../../gdocs/sync'
import {
  ClassedBlockquote, ClassedHeading, ClassedParagraph, ClassSpan, Details, DetailsSummary, EmDash, StyledDiv,
} from '../../manuscript/extensions'
import { PlainPaste } from '../../manuscript/plainPaste'
import { htmlToTipTapJson, tipTapToHtml } from '../../manuscript/html'
import { prettyPrintHtml } from '../../manuscript/prettyHtml'
import {
  attachPublishedFrameFit, buildPublishedSrcdoc, type PublishedTheme,
} from '../../manuscript/published'
import { getGrammarSettings } from '../../editor/nlp/settings'
import { ignoreKeyFor } from '../../editor/liveMarks/mistakes'
import {
  applyMistakeFix, LiveMarks, refreshLiveMarks, type LiveConfig, type OpenMistake,
} from '../../editor/liveMarks/plugin'
import MistakePopup from './MistakePopup'
import { hashPlain, paragraphsFromTipTapJson } from '../../editor/paragraphs'
import ExportMenu from '../../export/ExportMenu'
import LinkedFilePanel from '../../linkedFile/LinkedFilePanel'
import { writeLinkedNow } from '../../linkedFile/mirror'
import { getLinkedFileConfig } from '../../linkedFile/store'
import CheckPanel from './CheckPanel'
import LinkGoogleDocDialog from './LinkGoogleDocDialog'
import PasteCheckView from './PasteCheckView'
import {
  estimateWordsPerPage, loadPagePrefs, pageMarginPx, pageOuterPx,
  savePagePrefs, type PagePrefs,
} from './pageLayout'
import SaveMenu, { saveChapterToDriveFile, type SaveMenuHandle } from './SaveMenu'
import CommentsPanel from './CommentsPanel'
import NotesPanel from './NotesPanel'
import { saveShortcutKind } from './saveShortcut'
import {
  chapterReorderShortcut, editorZoomShortcut, matchesAddComment,
  matchesCancelReorder, matchesSelectAll, matchesToggleNotes, matchesZoomWheel,
} from '../../lib/shortcuts'
import {
  CommentMark, collectCommentIds, pendingCommentKey, quoteForComment, stripCommentSlice,
} from '../../manuscript/commentMark'
import {
  createComment, deleteComment, listChapterComments, updateComment,
} from '../../db/comments'
import { friendlyGoogleError } from '../../gdocs/friendlyError'
import { syncEngine } from '../../sync/engine'
import { getStorageProviderId } from '../../sync/settings'
import { inPhoneApp, PHONE_LATER, useFlushOnHide } from '../../lib/phoneApp'
import { useChapterCheck } from './useChapterCheck'
import WorkSkinPanel from './WorkSkinPanel'
import './manuscript.css'
import { ArrowLeft, ArrowRight, Bold, ChevronDown, ChevronLeft, ChevronRight, GripVertical, Image as ImageIcon, Italic, Link as LinkIcon, List, ListCollapse, ListOrdered, MessageCirclePlus, Minus, Plus, Quote, Strikethrough, TextAlignCenter, TextAlignEnd, TextAlignJustify, TextAlignStart, Underline } from 'lucide-react'
import Button from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'

const PASTE_ID = '__paste__'

type ViewMode = 'write' | 'html' | 'published' | 'skin'

const SIDE_WIDTH_KEY = 'fabula.msSideWidth'
const CHAPTERS_COLLAPSED_KEY = 'fabula.msChaptersCollapsed'
const SIDE_WIDTH_DEFAULT = 280
const SIDE_WIDTH_MIN = 240
const SIDE_WIDTH_MAX = 640

function loadChaptersCollapsed(): boolean {
  try { return localStorage.getItem(CHAPTERS_COLLAPSED_KEY) === '1' } catch { return false }
}

function saveChaptersCollapsed(collapsed: boolean) {
  try { localStorage.setItem(CHAPTERS_COLLAPSED_KEY, collapsed ? '1' : '0') } catch { /* */ }
}

function clampSideWidth(width: number, areaWidth: number): number {
  const max = Math.max(SIDE_WIDTH_MIN, Math.min(SIDE_WIDTH_MAX, areaWidth * 0.6))
  return Math.round(Math.min(max, Math.max(SIDE_WIDTH_MIN, width)))
}

function loadSideWidth(): number {
  try {
    const raw = Number(localStorage.getItem(SIDE_WIDTH_KEY))
    if (Number.isFinite(raw) && raw > 0) return raw
  } catch { /* */ }
  return SIDE_WIDTH_DEFAULT
}

function saveSideWidth(width: number) {
  try { localStorage.setItem(SIDE_WIDTH_KEY, String(width)) } catch { /* */ }
}

function checkOpenKey(projectId: ID) {
  return `fabula.msCheck.${projectId}`
}

function loadCheckOpen(projectId: ID): boolean {
  try { return localStorage.getItem(checkOpenKey(projectId)) === '1' } catch { return false }
}

function commentsOpenKey(projectId: ID) {
  return `fabula.msComments.${projectId}`
}

function loadCommentsOpen(projectId: ID): boolean {
  try { return localStorage.getItem(commentsOpenKey(projectId)) === '1' } catch { return false }
}

function notesOpenKey(projectId: ID) {
  return `fabula.msNotes.${projectId}`
}

function loadNotesOpen(projectId: ID): boolean {
  try { return localStorage.getItem(notesOpenKey(projectId)) === '1' } catch { return false }
}

function chapterStatus(ch: Chapter): string {
  const review = ch.review
  if (!review) return 'not checked'
  const hash = hashPlain(chapterPlainText(ch))
  const paras = ch.ignoredMarks?.length ? paragraphsFromTipTapJson(ch.content) : []
  const visible = review.issues.filter((i) => !review.ignored.includes(i.id)
    && !ch.ignoredMarks?.includes(ignoreKeyFor(i, paras[i.p]?.text ?? '')))
  if (hash !== review.hash) return 'changed since check'
  if (visible.length === 0) return 'clean'
  return `${visible.length} issue${visible.length === 1 ? '' : 's'}`
}

function viewModeKey(projectId: ID) {
  return `fabula.msView.${projectId}`
}

function loadViewMode(projectId: ID): ViewMode {
  try {
    const v = localStorage.getItem(viewModeKey(projectId))
    if (v === 'rich') return 'write'
    if (v === 'write' || v === 'html' || v === 'published' || v === 'skin') return v
  } catch { /* */ }
  return 'write'
}

const ZOOM_KEY = 'fabula.editor.zoom'
const ZOOM_PRESETS = [50, 75, 90, 100, 110, 125, 150, 200] as const
const ZOOM_MIN = 50
const ZOOM_MAX = 200
const ZOOM_STEP = 10

function clampZoom(n: number) {
  const stepped = Math.round(n / ZOOM_STEP) * ZOOM_STEP
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, stepped))
}

function loadZoom(): number {
  try {
    const raw = localStorage.getItem(ZOOM_KEY)
    if (!raw) return 100
    const n = Number(raw)
    if (!Number.isFinite(n)) return 100
    return clampZoom(n)
  } catch {
    return 100
  }
}

function saveZoom(n: number) {
  try { localStorage.setItem(ZOOM_KEY, String(n)) } catch { /* */ }
}

type MentionItem = { id: ID; label: string; kind: 'character' | 'place' }

function emptyDoc() {
  return JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] })
}

function parseDoc(raw: string) {
  try {
    return JSON.parse(raw)
  } catch {
    return JSON.parse(emptyDoc())
  }
}

function editorIsLive(editor: Editor | null | undefined): editor is Editor {
  if (!editor || editor.isDestroyed) return false
  try {
    void editor.view
    return true
  } catch {
    return false
  }
}

function withLiveEditor(editor: Editor | null | undefined, fn: (ed: Editor) => void) {
  if (!editorIsLive(editor)) return
  fn(editor)
}

function applySpellcheckAttr(editor: Editor) {
  if (editor.isDestroyed) return
  const value = getGrammarSettings().browserSpellcheck ? 'true' : 'false'
  const prev = editor.options.editorProps ?? {}
  const prevAttrs = (prev.attributes as Record<string, string> | undefined) ?? {}
  editor.setOptions({
    editorProps: {
      ...prev,
      attributes: { ...prevAttrs, class: 'ms-editor', spellcheck: value },
    },
  })
  if (!editorIsLive(editor)) return
  try {
    editor.view.dom.setAttribute('spellcheck', value)
  } catch { /* view gone */ }
}

function MentionList({
  items, selected, onPick,
}: {
  items: MentionItem[]
  selected: number
  onPick: (item: MentionItem) => void
}) {
  return (
    <div className="ms-mention-list" role="listbox">
      {items.length === 0 ? (
        <button type="button" disabled>No matches</button>
      ) : items.map((item, i) => (
        <button
          key={item.id}
          type="button"
          className={i === selected ? 'on' : ''}
          onMouseDown={(e) => { e.preventDefault(); onPick(item) }}
        >
          {item.label}
          <span style={{ opacity: 0.55, marginLeft: 6, fontSize: '0.75em' }}>
            {item.kind === 'place' ? 'place' : 'char'}
          </span>
        </button>
      ))}
    </div>
  )
}

const DRAG_THRESHOLD = 6
const LONG_PRESS_MS = 420

function ChapterList({
  projectId, chapters, selectedId, isPaste, chapterWords, onOpen, onOpenPaste,
}: {
  projectId: ID
  chapters: Chapter[]
  selectedId: ID | null
  isPaste: boolean
  chapterWords: Map<ID, number>
  onOpen: (id: ID) => void
  onOpenPaste: () => void
}) {
  const listRef = useRef<HTMLUListElement>(null)
  const railRef = useRef<HTMLElement | null>(null)
  const [orderIds, setOrderIds] = useState<ID[]>(() => chapters.map((c) => c.id))
  const [draggingId, setDraggingId] = useState<ID | null>(null)
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const [liveMsg, setLiveMsg] = useState('')
  const dragRef = useRef<{
    id: ID
    startX: number
    startY: number
    active: boolean
    pointerId: number
    fromIndex: number
    insertAt: number
    longPress?: ReturnType<typeof setTimeout>
    didDrag: boolean
  } | null>(null)
  const orderRef = useRef(orderIds)
  orderRef.current = orderIds
  const scrollRaf = useRef<number | null>(null)
  const suppressClickRef = useRef(false)

  useEffect(() => {
    if (dragRef.current?.active) return
    setOrderIds(chapters.map((c) => c.id))
  }, [chapters])

  useEffect(() => {
    railRef.current = listRef.current?.closest('.ms-rail') as HTMLElement | null
  }, [])

  const ordered = useMemo(() => {
    const byId = new Map(chapters.map((c) => [c.id, c]))
    const out: Chapter[] = []
    const seen = new Set<ID>()
    for (const id of orderIds) {
      const c = byId.get(id)
      if (!c || seen.has(id)) continue
      seen.add(id)
      out.push(c)
    }
    for (const c of chapters) {
      if (!seen.has(c.id)) out.push(c)
    }
    return out
  }, [chapters, orderIds])

  const announce = (msg: string) => {
    setLiveMsg('')
    requestAnimationFrame(() => setLiveMsg(msg))
  }

  const commitOrder = async (ids: ID[], movedTitle?: string) => {
    setOrderIds(ids)
    try {
      await reorderChapters(projectId, ids)
      if (movedTitle) announce(`Moved ${movedTitle}`)
    } catch {
      setOrderIds(chapters.map((c) => c.id))
      announce('Reorder failed')
    }
  }

  const moveByKeyboard = async (id: ID, dir: -1 | 1) => {
    const ids = [...orderRef.current]
    const i = ids.indexOf(id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    const title = chapters.find((c) => c.id === id)?.title || 'Untitled'
    await commitOrder(ids, title)
  }

  const clearDrag = () => {
    const d = dragRef.current
    if (d?.longPress) clearTimeout(d.longPress)
    dragRef.current = null
    setDraggingId(null)
    setInsertAt(null)
    if (scrollRaf.current != null) {
      cancelAnimationFrame(scrollRaf.current)
      scrollRaf.current = null
    }
  }

  const indexFromY = (clientY: number) => {
    const list = listRef.current
    if (!list) return 0
    const items = [...list.querySelectorAll<HTMLElement>('.ms-item[data-chapter-id]')]
    if (!items.length) return 0
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect()
      const mid = r.top + r.height / 2
      if (clientY < mid) return i
    }
    return items.length
  }

  const autoScroll = (clientY: number) => {
    const rail = railRef.current
    if (!rail) return
    const r = rail.getBoundingClientRect()
    const edge = 36
    let dy = 0
    if (clientY < r.top + edge) dy = -10
    else if (clientY > r.bottom - edge) dy = 10
    if (!dy) {
      if (scrollRaf.current != null) {
        cancelAnimationFrame(scrollRaf.current)
        scrollRaf.current = null
      }
      return
    }
    const tick = () => {
      rail.scrollTop += dy
      scrollRaf.current = requestAnimationFrame(tick)
    }
    if (scrollRaf.current == null) scrollRaf.current = requestAnimationFrame(tick)
  }

  const detachWin = useRef<(() => void) | null>(null)

  const stopWin = () => {
    detachWin.current?.()
    detachWin.current = null
  }

  const applyDrop = async (id: ID, at: number) => {
    const ids = [...orderRef.current]
    const from = ids.indexOf(id)
    if (from < 0) return
    let to = at
    if (to > from) to -= 1
    if (to === from || to < 0 || to >= ids.length) return
    ids.splice(from, 1)
    ids.splice(to, 0, id)
    const title = chapters.find((c) => c.id === id)?.title || 'Untitled'
    await commitOrder(ids, title)
  }

  const bindWin = (pointerId: number) => {
    stopWin()
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || d.pointerId !== pointerId || e.pointerId !== pointerId) return
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      if (!d.active) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        if (d.longPress) {
          clearTimeout(d.longPress)
          d.longPress = undefined
        }
        if (e.pointerType === 'touch') {
          stopWin()
          clearDrag()
          return
        }
        d.active = true
        d.didDrag = true
        suppressClickRef.current = true
        setDraggingId(d.id)
        announce('Dragging chapter. Move to reorder, release to drop.')
      }
      e.preventDefault()
      const at = indexFromY(e.clientY)
      d.insertAt = at
      setInsertAt(at)
      autoScroll(e.clientY)
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      const d = dragRef.current
      stopWin()
      if (!d || d.pointerId !== pointerId) return
      const { id, insertAt: at, didDrag, active } = d
      clearDrag()
      if (!active || !didDrag) return
      void applyDrop(id, at)
    }
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      stopWin()
      clearDrag()
    }
    const holdScroll = (e: TouchEvent) => {
      if (dragRef.current?.active) e.preventDefault()
    }
    window.addEventListener('touchmove', holdScroll, { passive: false })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    detachWin.current = () => {
      window.removeEventListener('touchmove', holdScroll)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }

  const onPointerDown = (e: ReactPointerEvent, id: ID, index: number) => {
    if (e.button !== 0) return
    const isTouch = e.pointerType === 'touch'
    const target = e.currentTarget as HTMLElement
    stopWin()
    dragRef.current = {
      id,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      pointerId: e.pointerId,
      fromIndex: index,
      insertAt: index,
      didDrag: false,
    }
    bindWin(e.pointerId)
    if (isTouch) {
      dragRef.current.longPress = setTimeout(() => {
        const d = dragRef.current
        if (!d || d.id !== id) return
        d.active = true
        d.didDrag = true
        suppressClickRef.current = true
        setDraggingId(id)
        setInsertAt(index)
        try { target.setPointerCapture(e.pointerId) } catch { /* */ }
        announce('Dragging chapter. Move to reorder, release to drop.')
      }, LONG_PRESS_MS)
    }
  }

  useEffect(() => () => { stopWin() }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchesCancelReorder(e)) return
      if (!dragRef.current) return
      suppressClickRef.current = true
      stopWin()
      clearDrag()
      announce('Reorder cancelled')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <ul
        className="ms-list"
        ref={listRef}
        aria-label="Chapter list"
      >
        {ordered.map((c, i) => {
          const title = c.title || 'Untitled'
          const showLine = draggingId != null && insertAt === i
          return (
            <li key={c.id} className="ms-item-slot">
              {showLine && <div className="ms-drop-line" aria-hidden />}
              <div
                className={[
                  'ms-item',
                  selectedId === c.id ? 'on' : '',
                  draggingId === c.id ? 'dragging' : '',
                ].filter(Boolean).join(' ')}
                data-chapter-id={c.id}
                tabIndex={0}
                aria-grabbed={draggingId === c.id}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                aria-label={`${title}. Alt+ArrowUp or Alt+ArrowDown to reorder.`}
                onPointerDown={(e) => onPointerDown(e, c.id, i)}
                onKeyDown={(e) => {
                  const dir = chapterReorderShortcut(e)
                  if (!dir) return
                  e.preventDefault()
                  void moveByKeyboard(c.id, dir)
                }}
              >
                <GripVertical className="ms-item-grip" size={14} />
                <a
                  className="ms-item-link"
                  href={`#/p/${projectId}/manuscript/${c.id}`}
                  title={title}
                  onClick={(e) => {
                    e.preventDefault()
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false
                      return
                    }
                    onOpen(c.id)
                  }}
                >
                  <strong>{title}</strong>
                  <span className="ms-item-meta">
                    {chapterWords.get(c.id) ?? 0} words
                    {c.review ? ` · ${chapterStatus(c)}` : ''}
                    {c.googleDocTabMissing ? ' · tab missing' : ''}
                  </span>
                </a>
              </div>
            </li>
          )
        })}
        {draggingId != null && insertAt === ordered.length && (
          <li className="ms-item-slot" aria-hidden>
            <div className="ms-drop-line" />
          </li>
        )}
        <li className={`ms-item ms-item-paste ${isPaste ? 'on' : ''}`}>
          <button
            type="button"
            className="ms-item-link"
            style={{ background: 'transparent', border: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer', width: '100%' }}
            onClick={onOpenPaste}
          >
            <strong>Paste text</strong>
            <span className="ms-item-meta">check only</span>
          </button>
        </li>
      </ul>
      <div className="sr-only" aria-live="polite">{liveMsg}</div>
    </>
  )
}

export default function ManuscriptScreen({ project }: { project: Project }) {
  const { entityId: chapterId } = useParams()
  const navigate = useNavigate()
  const isPaste = chapterId === PASTE_ID
  const chapters = useLiveQuery(() => listChapters(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const entities = useLiveQuery(() => listEntities(project.id), [project.id], [])
  const places = useLiveQuery(() => listEntitiesByKind(project.id, 'location'), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!chapterId || isPaste) return { id: null as ID | null, c: null as Chapter | null }
    const c = await db.chapters.get(chapterId)
    return { id: chapterId, c: c && !c.deletedAt ? c : null }
  }, [chapterId, isPaste])

  const routedReady = routed !== undefined && routed.id === (isPaste ? null : (chapterId ?? null))
  const selected = !chapterId || isPaste
    ? null
    : ((routedReady ? routed.c : null) ?? chapters.find((c) => c.id === chapterId) ?? null)

  const nameById = useMemo(() => {
    const m = new Map<ID, string>()
    for (const c of characters) m.set(c.id, c.name || 'Unknown')
    for (const p of places) m.set(p.id, p.name || 'Untitled')
    return m
  }, [characters, places])
  const nameByIdRef = useRef(nameById)
  nameByIdRef.current = nameById

  const mentionItems = useMemo(() => {
    const items: MentionItem[] = []
    for (const c of characters) {
      if (c.placeholder) continue
      items.push({ id: c.id, label: c.name || 'Unknown', kind: 'character' })
    }
    for (const p of places) {
      items.push({ id: p.id, label: p.name || 'Untitled', kind: 'place' })
    }
    return items.sort((a, b) => a.label.localeCompare(b.label))
  }, [characters, places])
  const mentionItemsRef = useRef(mentionItems)
  mentionItemsRef.current = mentionItems

  const [linkOpen, setLinkOpen] = useState(false)
  const [chaptersCollapsed, setChaptersCollapsed] = useState(loadChaptersCollapsed)
  const railCollapseRef = useRef<HTMLButtonElement>(null)
  const railExpandRef = useRef<HTMLButtonElement>(null)
  const setChaptersOpen = (open: boolean) => {
    setChaptersCollapsed(!open)
    saveChaptersCollapsed(!open)
    requestAnimationFrame(() => {
      if (open) railCollapseRef.current?.focus()
      else railExpandRef.current?.focus()
    })
  }
  // Phone width only: the chapter list folds away once a chapter is open.
  const [listToggled, setListToggled] = useState<boolean | null>(null)
  useEffect(() => setListToggled(null), [chapterId])
  const listOpen = listToggled ?? !chapterId
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>(() => loadViewMode(project.id))

  useEffect(() => {
    setViewMode(loadViewMode(project.id))
  }, [project.id])

  const setMode = (mode: ViewMode) => {
    setViewMode(mode)
    try { localStorage.setItem(viewModeKey(project.id), mode) } catch { /* */ }
  }

  const chapterWords = useMemo(() => {
    const m = new Map<ID, number>()
    for (const c of chapters) m.set(c.id, countChapterWords(c))
    return m
  }, [chapters])
  const totalWords = useMemo(
    () => [...chapterWords.values()].reduce((a, b) => a + b, 0),
    [chapterWords],
  )

  const onNew = async () => {
    const c = await createChapter(project.id, `Chapter ${chapters.length + 1}`)
    navigate(`/p/${project.id}/manuscript/${c.id}`)
  }

  const onRefreshGdoc = async () => {
    setSyncBusy(true)
    setSyncMsg(null)
    try {
      await refreshProjectFromGdoc(project)
      setSyncMsg(formatSyncedAgo(Date.now()) ?? 'Synced')
    } catch (e) {
      setSyncMsg(gdocsUserMessage(e))
    } finally {
      setSyncBusy(false)
    }
  }

  useEffect(() => {
    if (!getLinkedFileConfig(project.id)) return
    void writeLinkedNow(project.id, () => ({ project, chapters }))
  }, [chapterId])

  if (chapterId && !isPaste && routedReady && !selected) {
    return <Navigate to={`/p/${project.id}/manuscript`} replace />
  }

  return (
    <div className={`ms${listOpen ? ' ms-list-open' : ''}${chaptersCollapsed ? ' ms-chapters-collapsed' : ''}`}>
      <Button
        className="ms-chapters-toggle"
        aria-expanded={listOpen}
        onClick={() => setListToggled(!listOpen)}
      >
        <span>Chapters{selected ? ` · ${selected.title || 'Untitled'}` : ''}</span>
        <ChevronDown size={16} />
      </Button>
      <div className="ms-rail-gutter">
        <button
          ref={railExpandRef}
          type="button"
          className="ms-rail-tab"
          title="Expand chapters panel"
          aria-label="Expand chapters panel"
          aria-expanded={false}
          onClick={() => setChaptersOpen(true)}
        >
          <ChevronRight size={14} />
          <span>Chapters</span>
        </button>
      </div>
      <aside className="ms-rail">
        <div className="ms-rail-head">
          <h2 className="section-label">Chapters</h2>
          <button
            ref={railCollapseRef}
            type="button"
            className="ms-rail-collapse"
            title="Collapse chapters panel"
            aria-label="Collapse chapters panel"
            aria-expanded={!chaptersCollapsed}
            onClick={() => setChaptersOpen(false)}
          >
            <ChevronLeft size={16} />
          </button>
          <Button onClick={onNew}><Plus size={16} /> New</Button>
          {!inPhoneApp && <Button onClick={() => setLinkOpen(true)}>
            Link Google Doc…
          </Button>}
          {!inPhoneApp && project.googleDoc?.id && (
            <Button
              disabled={syncBusy}
              onClick={() => void onRefreshGdoc()}
            >
              {syncBusy ? 'Refreshing…' : 'Refresh from Google Docs'}
            </Button>
          )}
          {!inPhoneApp && <ExportMenu
            project={project}
            chapter={selected}
            chapters={chapters}
            nameById={nameById}
            includeWorkSkinDefault
          />}
          <LinkedFilePanel project={project} chapters={chapters} />
          {(syncMsg || project.googleDoc?.syncedAt) && (
            <p className="hand" style={{ margin: 0, fontSize: '0.75rem' }}>
              {syncMsg ?? formatSyncedAgo(project.googleDoc?.syncedAt)}
            </p>
          )}
        </div>
        {linkOpen && (
          <LinkGoogleDocDialog project={project} onClose={() => setLinkOpen(false)} />
        )}
        <ChapterList
          projectId={project.id}
          chapters={chapters}
          selectedId={selected?.id ?? null}
          isPaste={isPaste}
          chapterWords={chapterWords}
          onOpen={(id) => {
            setListToggled(null)
            navigate(`/p/${project.id}/manuscript/${id}`)
          }}
          onOpenPaste={() => navigate(`/p/${project.id}/manuscript/${PASTE_ID}`)}
        />
        {chapters.length === 0 && !isPaste && (
          <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
            No chapters yet. Start writing.
          </p>
        )}
      </aside>

      <div className="ms-main">
        {isPaste ? (
          <PasteCheckView project={project} characters={characters} entities={entities} />
        ) : selected ? (
          <ChapterPane
            key={selected.id}
            project={project}
            chapter={selected}
            chapters={chapters}
            events={events}
            characters={characters}
            entities={entities}
            places={places}
            nameById={nameById}
            nameByIdRef={nameByIdRef}
            mentionItemsRef={mentionItemsRef}
            chapterWords={chapterWords.get(selected.id) ?? 0}
            totalWords={totalWords}
            viewMode={viewMode}
            onViewMode={setMode}
            onDeleted={() => navigate(`/p/${project.id}/manuscript`)}
          />
        ) : (
          <div className="coming" style={{ padding: '2rem' }}>
            <h2>Editor</h2>
            <p className="hand">Pick a chapter, or start a new one.</p>
            <Button onClick={onNew}><Plus size={16} /> New chapter</Button>
          </div>
        )}
      </div>
    </div>
  )
}

function ChapterPane({
  project, chapter, chapters, events, characters, entities, places, nameById, nameByIdRef,
  mentionItemsRef, chapterWords, totalWords, viewMode, onViewMode, onDeleted,
}: {
  project: Project
  chapter: Chapter
  chapters: Chapter[]
  events: StoryEvent[]
  characters: Character[]
  entities: Entity[]
  places: Entity[]
  nameById: Map<ID, string>
  nameByIdRef: MutableRefObject<Map<ID, string>>
  mentionItemsRef: MutableRefObject<MentionItem[]>
  chapterWords: number
  totalWords: number
  viewMode: ViewMode
  onViewMode: (m: ViewMode) => void
  onDeleted: () => void
}) {
  const navigate = useNavigate()
  const [title, setTitle] = useState(chapter.title)
  const [gdocUrl, setGdocUrl] = useState(chapter.googleDocUrl ?? '')
  const [preferLocal, setPreferLocal] = useState(false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [previewTick, setPreviewTick] = useState(0)
  const [pubTheme, setPubTheme] = useState<PublishedTheme>('light')
  const [skinCss, setSkinCss] = useState(project.workSkinCss ?? '')
  const [skinName, setSkinName] = useState(project.workSkinName ?? '')
  const [checkOpen, setCheckOpen] = useState(() => loadCheckOpen(project.id))
  const [commentsOpen, setCommentsOpen] = useState(() => loadCommentsOpen(project.id))
  const [notesOpen, setNotesOpen] = useState(() => loadNotesOpen(project.id))
  const [sideTab, setSideTab] = useState<'check' | 'comments' | 'notes'>(() => {
    if (loadCheckOpen(project.id)) return 'check'
    if (loadCommentsOpen(project.id)) return 'comments'
    if (loadNotesOpen(project.id)) return 'notes'
    return 'comments'
  })
  const [pendingComment, setPendingComment] = useState<{ quote: string; key: number } | null>(null)
  const [commentButton, setCommentButton] = useState<{ top: number; left: number } | null>(null)
  const pendingKeyRef = useRef(0)
  const savingCommentRef = useRef(false)
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null)
  const [commentJump, setCommentJump] = useState(0)
  const [hideResolved, setHideResolved] = useState(false)
  const [hasSelection, setHasSelection] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [pagePrefs, setPagePrefs] = useState<PagePrefs>(() => loadPagePrefs())
  const [zoom, setZoomState] = useState(() => loadZoom())
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 800)
  const [htmlDraft, setHtmlDraft] = useState<string | null>(null)
  const pageWrapRef = useRef<HTMLDivElement>(null)
  const checkLayoutRef = useRef<HTMLDivElement>(null)
  const [sideWidth, setSideWidth] = useState(() => loadSideWidth())
  const [sideResizing, setSideResizing] = useState(false)
  const sideDragRef = useRef<{ startX: number; startWidth: number; pointerId: number } | null>(null)
  const sideWidthRef = useRef(sideWidth)
  const sidePreferredRef = useRef(sideWidth)
  const sideShownRef = useRef({ check: false, comments: false, notes: false })
  const publishedFitStop = useRef<(() => void) | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveMenuRef = useRef<SaveMenuHandle>(null)
  const latestJson = useRef(chapter.content)
  const pendingUnsavedJson = useRef<string | null>(null)
  const ownWriteJson = useRef<string | null>(null)
  const chapterId = chapter.id
  const chapterIndex = chapters.findIndex((c) => c.id === chapter.id)

  useEffect(() => {
    setSkinCss(project.workSkinCss ?? '')
    setSkinName(project.workSkinName ?? '')
  }, [project.id, project.workSkinCss, project.workSkinName])

  useEffect(() => () => {
    publishedFitStop.current?.()
    publishedFitStop.current = null
  }, [])

  const parsedGdoc = parseGoogleDocUrl(gdocUrl)
  const gdocId = parsedGdoc?.docId ?? null
  const gdocTabId = chapter.googleDocTabId ?? parsedGdoc?.tabId
  const showGdoc = !!gdocId && !preferLocal && !inPhoneApp

  const check = useChapterCheck({
    project,
    chapter,
    isPaste: false,
    pasteText: '',
    useGdocText: showGdoc,
    characters,
    entities,
  })

  const setCheck = (on: boolean) => {
    setCheckOpen(on)
    try { localStorage.setItem(checkOpenKey(project.id), on ? '1' : '0') } catch { /* */ }
  }

  const setCommentsPanel = (on: boolean) => {
    setCommentsOpen(on)
    try { localStorage.setItem(commentsOpenKey(project.id), on ? '1' : '0') } catch { /* */ }
  }

  const setNotesPanel = (on: boolean) => {
    setNotesOpen(on)
    try { localStorage.setItem(notesOpenKey(project.id), on ? '1' : '0') } catch { /* */ }
  }

  const comments = useLiveQuery(
    () => listChapterComments(chapter.id),
    [chapter.id],
    [],
  )

  const updatePagePrefs = (patch: Partial<PagePrefs>) => {
    setPagePrefs((prev) => {
      const next = { ...prev, ...patch }
      savePagePrefs(next)
      return next
    })
  }

  const setZoom = useCallback((next: number | ((prev: number) => number)) => {
    setZoomState((prev) => {
      const raw = typeof next === 'function' ? next(prev) : next
      const value = clampZoom(raw)
      saveZoom(value)
      return value
    })
  }, [])

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 800)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = editorZoomShortcut(e)
      if (!action) return
      const t = e.target as HTMLElement | null
      if (!t?.closest?.('.ms-page-wrap, .ProseMirror, .ms-html-pre, .ms-published-frame')) return
      e.preventDefault()
      if (action === 'in') setZoom((z) => z + ZOOM_STEP)
      else if (action === 'out') setZoom((z) => z - ZOOM_STEP)
      else setZoom(100)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setZoom])

  useEffect(() => {
    const el = pageWrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!matchesZoomWheel(e)) return
      e.preventDefault()
      setZoom((z) => z + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [setZoom, viewMode, chapterId])

  const pageMode = !narrow && pagePrefs.mode === 'page'
  const pageCss = useMemo(() => {
    const outer = pageOuterPx(pagePrefs)
    const m = pageMarginPx(pagePrefs)
    return {
      ['--ms-page-w' as string]: `${outer.width}px`,
      ['--ms-page-h' as string]: `${outer.height}px`,
      ['--ms-page-m' as string]: `${m}px`,
      ['--ms-zoom' as string]: String(zoom / 100),
    } as CSSProperties
  }, [pagePrefs, zoom])
  const [breaks, setBreaks] = useState<number[]>([])
  useEffect(() => {
    const sheet = pageWrapRef.current?.querySelector<HTMLElement>('.ms-page-sheet')
    if (!pageMode || !sheet) return
    const step = pageOuterPx(pagePrefs).height
    const observer = new ResizeObserver(() => {
      const count = Math.max(0, Math.floor((sheet.clientHeight - 10) / step))
      setBreaks(Array.from({ length: count }, (_, i) => (i + 1) * step))
    })
    observer.observe(sheet)
    return () => observer.disconnect()
  }, [pageMode, pagePrefs, viewMode, chapterId, preferLocal])
  const pageBreaks = pageMode && breaks.map((top, i) => (
    <div key={top} className="ms-break" aria-hidden="true" style={{ top }}>
      <span>Page {i + 2}</span>
    </div>
  ))
  const wordsPerPage = estimateWordsPerPage(pagePrefs, zoom / 100)

  const hrefForMention = useCallback((id: ID) => {
    if (characters.some((c) => c.id === id)) return `/p/${project.id}/characters/${id}`
    if (places.some((p) => p.id === id)) return `/p/${project.id}/map`
    return null
  }, [characters, places, project.id])
  const hrefForMentionRef = useRef(hrefForMention)
  hrefForMentionRef.current = hrefForMention
  const commentClickRef = useRef<(id: string) => void>(() => {})
  const commentRangeRef = useRef<{ from: number; to: number } | null>(null)
  const placeCommentButtonRef = useRef<() => void>(() => {})

  const flushSave = useCallback(async (content?: string) => {
    const json = content ?? latestJson.current
    setSaveState('saving')
    ownWriteJson.current = json
    await updateChapter(chapterId, { content: json })
    if (pendingUnsavedJson.current === json) pendingUnsavedJson.current = null
    setSaveState('saved')
  }, [chapterId])

  const scheduleSave = useCallback((json: string) => {
    latestJson.current = json
    pendingUnsavedJson.current = json
    setPreviewTick((n) => n + 1)
    setSaveState('idle')
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { void flushSave(json) }, 800)
  }, [flushSave])

  const suggestionRender = useMemo(() => {
    return () => {
      let selected = 0
      let items: MentionItem[] = []
      let propsRef: SuggestionProps<MentionItem> | null = null
      let el: HTMLDivElement | null = null
      let root: Root | null = null
      let unmountPopup: (() => void) | null = null

      const redraw = () => {
        if (!el || !propsRef || !root) return
        root.render(
          <MentionList
            items={items}
            selected={selected}
            onPick={(item) => propsRef?.command({ id: item.id, label: item.label })}
          />,
        )
      }

      return {
        onStart: (props: SuggestionProps<MentionItem>) => {
          propsRef = props
          items = props.items
          selected = 0
          el = document.createElement('div')
          el.style.zIndex = '50'
          root = createRoot(el)
          unmountPopup = props.mount(el)
          redraw()
        },
        onUpdate: (props: SuggestionProps<MentionItem>) => {
          propsRef = props
          items = props.items
          selected = Math.min(selected, Math.max(0, items.length - 1))
          redraw()
        },
        onKeyDown: ({ event }: { event: KeyboardEvent }) => {
          if (event.key === 'ArrowDown') {
            selected = (selected + 1) % Math.max(items.length, 1)
            redraw()
            return true
          }
          if (event.key === 'ArrowUp') {
            selected = (selected - 1 + Math.max(items.length, 1)) % Math.max(items.length, 1)
            redraw()
            return true
          }
          if (event.key === 'Enter') {
            const item = items[selected]
            if (item) propsRef?.command({ id: item.id, label: item.label })
            return true
          }
          if (event.key === 'Escape') return true
          return false
        },
        onExit: () => {
          unmountPopup?.()
          unmountPopup = null
          root?.unmount()
          root = null
          el = null
          propsRef = null
        },
      }
    }
  }, [])

  const [openMistake, setOpenMistake] = useState<OpenMistake | null>(null)
  const liveConfig = useRef<LiveConfig>({ enabled: false, knownWords: [], ignored: new Set() })
  liveConfig.current = {
    enabled: !showGdoc && viewMode === 'write',
    knownWords: check.knownWords,
    ignored: check.ignoredKeys,
  }

  const editor = useEditor({
    extensions: [
      LiveMarks.configure({
        config: () => liveConfig.current,
        onOpen: setOpenMistake,
      }),
      EmDash,
      StarterKit.configure({
        heading: false,
        paragraph: false,
        blockquote: false,
        link: { openOnClick: false, autolink: false, linkOnPaste: false },
      }),
      ClassedParagraph,
      ClassedHeading.configure({ levels: [2, 3] }),
      ClassedBlockquote,
      ClassSpan,
      CommentMark,
      StyledDiv,
      Details,
      DetailsSummary,
      PlainPaste,
      Image.configure({ allowBase64: false }),
      TextAlign.configure({ types: ['heading', 'paragraph', 'blockquote'] }),
      Mention.configure({
        HTMLAttributes: { class: 'mention' },
        renderText({ node }) {
          const id = node.attrs.id as string
          const label = nameByIdRef.current.get(id) ?? node.attrs.label ?? id
          return `@${label}`
        },
        renderHTML({ node }) {
          const id = node.attrs.id as string
          const label = nameByIdRef.current.get(id) ?? node.attrs.label ?? id
          return ['span', { class: 'mention', 'data-id': id, 'data-type': 'mention' }, `@${label}`]
        },
        suggestion: {
          char: '@',
          items: ({ query }) => {
            const q = query.toLowerCase()
            return mentionItemsRef.current
              .filter((i) => i.label.toLowerCase().includes(q))
              .slice(0, 12)
          },
          render: suggestionRender,
        },
      }),
    ],
    content: parseDoc(chapter.content),
    editorProps: {
      // Phone width: keep the caret clear of the sticky toolbar.
      ...(window.matchMedia?.('(max-width: 600px)').matches ? { scrollThreshold: 64, scrollMargin: 64 } : {}),
      attributes: {
        class: 'ms-editor',
        spellcheck: getGrammarSettings().browserSpellcheck ? 'true' : 'false',
      },
      handleClick: (_view, _pos, event) => {
        const t = event.target as HTMLElement | null
        const commentEl = t?.closest?.('[data-comment-id]') as HTMLElement | null
        const commentId = commentEl?.getAttribute('data-comment-id')
        if (commentId) {
          commentClickRef.current(commentId)
          return true
        }
        const mentionEl = t?.closest?.('.mention') as HTMLElement | null
        if (!mentionEl) return false
        const id = mentionEl.getAttribute('data-id')
        if (!id) return false
        const href = hrefForMentionRef.current(id)
        if (href) {
          navigate(href)
          return true
        }
        return false
      },
      transformCopied: (slice) => stripCommentSlice(slice),
    },
    onSelectionUpdate: ({ editor: ed }) => {
      if (ed.isDestroyed) return
      const { from, to } = ed.state.selection
      setHasSelection(from !== to)
      if (from !== to) commentRangeRef.current = { from, to }
      placeCommentButtonRef.current()
    },
    onCreate: ({ editor: ed }) => {
      applySpellcheckAttr(ed)
    },
    onUpdate: ({ editor: ed }) => {
      if (ed.isDestroyed) return
      scheduleSave(JSON.stringify(ed.getJSON()))
    },
  }, [chapterId, scheduleSave, suggestionRender, navigate])

  const knownKey = check.knownWords.join('\n')
  const ignoredKey = [...check.ignoredKeys].join('\n')
  useEffect(() => {
    const refresh = () => withLiveEditor(editor, (ed) => refreshLiveMarks(ed.view))
    refresh()
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [editor, knownKey, ignoredKey, showGdoc, viewMode])

  const placeCommentButton = () => {
    const hide = () => setCommentButton((prev) => (prev ? null : prev))
    if (!editorIsLive(editor) || showGdoc || viewMode !== 'write' || pendingComment) {
      hide()
      return
    }
    const { from, to, empty } = editor.state.selection
    if (empty || from === to) {
      hide()
      return
    }
    const wrap = pageWrapRef.current
    if (!wrap) {
      hide()
      return
    }
    try {
      const size = 28
      const coords = editor.view.coordsAtPos(from)
      const wrapRect = wrap.getBoundingClientRect()
      const textRight = editor.view.dom.getBoundingClientRect().right
      const lineMid = (coords.top + coords.bottom) / 2
      if (lineMid < wrapRect.top || lineMid > wrapRect.bottom) {
        hide()
        return
      }
      const scrollbar = wrap.offsetWidth - wrap.clientWidth
      const maxLeft = wrapRect.right - scrollbar - size - 4
      let left = textRight + 6
      if (left > maxLeft) left = maxLeft
      if (left < textRight) {
        hide()
        return
      }
      const top = lineMid - size / 2
      setCommentButton((prev) => (
        prev && Math.abs(prev.top - top) < 0.5 && Math.abs(prev.left - left) < 0.5
          ? prev
          : { top, left }
      ))
    } catch {
      hide()
    }
  }
  placeCommentButtonRef.current = placeCommentButton

  useEffect(() => {
    const place = () => placeCommentButtonRef.current()
    place()
    const wrap = pageWrapRef.current
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    const observer = wrap ? new ResizeObserver(place) : null
    if (wrap && observer) observer.observe(wrap)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [editor, viewMode, showGdoc, pendingComment, pageMode, zoom, checkOpen, commentsOpen, notesOpen, chapterId])

  const panelOpen = checkOpen || commentsOpen || notesOpen
  const chapterJson = latestJson.current || chapter.content
  const liveCommentIds = collectCommentIds(chapterJson)
  const commentQuotes: Record<string, string> = {}
  const orphanedComments = new Set<string>()
  for (const c of comments) {
    const quote = quoteForComment(chapterJson, c.id)
    if (quote) commentQuotes[c.id] = quote
    else if (!liveCommentIds.has(c.id)) orphanedComments.add(c.id)
  }

  const openCheckTab = () => {
    setSideTab('check')
    setCheck(true)
    setCommentsPanel(false)
    setNotesPanel(false)
  }

  const openCommentsTab = () => {
    setSideTab('comments')
    setCommentsPanel(true)
    setCheck(false)
    setNotesPanel(false)
  }

  const openNotesTab = () => {
    setSideTab('notes')
    setNotesPanel(true)
    setCheck(false)
    setCommentsPanel(false)
  }

  const selectSideTab = (tab: 'check' | 'comments' | 'notes') => {
    if (panelOpen && sideTab === tab) {
      closeSidePanel()
      return
    }
    if (tab === 'check') openCheckTab()
    else if (tab === 'comments') openCommentsTab()
    else openNotesTab()
  }

  const closeSidePanel = () => {
    setCheck(false)
    setCommentsPanel(false)
    setNotesPanel(false)
  }

  const sideAreaWidth = () => checkLayoutRef.current?.clientWidth || window.innerWidth

  const applySideWidth = (width: number) => {
    const next = clampSideWidth(width, sideAreaWidth())
    sidePreferredRef.current = next
    sideWidthRef.current = next
    setSideWidth(next)
    saveSideWidth(next)
  }

  useEffect(() => {
    const fit = () => {
      const next = clampSideWidth(sidePreferredRef.current, sideAreaWidth())
      sideWidthRef.current = next
      setSideWidth(next)
    }
    fit()
    const layout = checkLayoutRef.current
    const observer = layout ? new ResizeObserver(fit) : null
    if (layout && observer) observer.observe(layout)
    window.addEventListener('resize', fit)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [])

  const onSideResizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    sideDragRef.current = {
      startX: e.clientX,
      startWidth: sideWidthRef.current,
      pointerId: e.pointerId,
    }
    setSideResizing(true)
  }

  const onSideResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = sideDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    e.preventDefault()
    applySideWidth(drag.startWidth + (drag.startX - e.clientX))
  }

  const onSideResizeUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = sideDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    sideDragRef.current = null
    setSideResizing(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    saveSideWidth(sideWidthRef.current)
  }

  const onSideResizeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    applySideWidth(sideWidthRef.current + (e.key === 'ArrowLeft' ? 16 : -16))
  }

  const onSidePanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    closeSidePanel()
  }

  const collapseButton = (
    <button
      type="button"
      className="ms-side-collapse"
      title="Collapse panel"
      aria-label="Collapse panel"
      onClick={closeSidePanel}
    >
      <ChevronRight size={16} />
    </button>
  )

  const toggleNotes = () => {
    if (panelOpen && sideTab === 'notes') closeSidePanel()
    else openNotesTab()
  }
  const toggleNotesRef = useRef(toggleNotes)
  toggleNotesRef.current = toggleNotes

  const setPendingHighlight = (range: { from: number; to: number } | null) => {
    withLiveEditor(editor, (ed) => {
      const tr = ed.state.tr.setMeta(pendingCommentKey, range).setMeta('addToHistory', false)
      ed.view.dispatch(tr)
    })
  }

  const beginComment = () => {
    if (!editorIsLive(editor) || showGdoc || viewMode !== 'write') return
    const { from, to } = editor.state.selection
    if (from !== to) commentRangeRef.current = { from, to }
    const range = commentRangeRef.current
    if (!range || range.from >= range.to) return
    const quote = editor.state.doc.textBetween(range.from, range.to, '\n', ' ')
    setPendingHighlight({ from: range.from, to: range.to })
    pendingKeyRef.current += 1
    setPendingComment({ quote, key: pendingKeyRef.current })
    setCommentButton(null)
    openCommentsTab()
  }
  const beginCommentRef = useRef(beginComment)
  beginCommentRef.current = beginComment

  const cancelPendingComment = () => {
    setPendingHighlight(null)
    setPendingComment(null)
  }

  const addComment = async (text: string) => {
    if (!editorIsLive(editor) || !text.trim() || savingCommentRef.current) return
    const range = pendingCommentKey.getState(editor.state)
    if (!range || range.from >= range.to) return
    const { from, to } = range
    savingCommentRef.current = true
    try {
      const row = await createComment({
        projectId: project.id,
        chapterId: chapter.id,
        text,
      })
      withLiveEditor(editor, (ed) => {
        const current = pendingCommentKey.getState(ed.state) ?? { from, to }
        ed.chain()
          .command(({ tr }) => {
            tr.setMeta(pendingCommentKey, null)
            return true
          })
          .setTextSelection({ from: current.from, to: current.to })
          .setMark('comment', {
            commentId: row.id,
            resolved: false,
          })
          .run()
      })
      setPendingComment(null)
      setActiveCommentId(row.id)
      openCommentsTab()
    } finally {
      savingCommentRef.current = false
    }
  }

  const focusComment = (id: string) => {
    setActiveCommentId(id)
    setCommentJump((n) => n + 1)
    openCommentsTab()
    withLiveEditor(editor, (ed) => {
      let from: number | null = null
      let to: number | null = null
      ed.state.doc.descendants((node, pos) => {
        if (!node.isText) return
        const mark = node.marks.find((m) => m.type.name === 'comment' && m.attrs.commentId === id)
        if (!mark) return
        if (from == null) from = pos
        to = pos + node.nodeSize
      })
      if (from == null || to == null) return
      ed.chain().focus().setTextSelection({ from, to }).run()
      const el = ed.view.dom.querySelector(`[data-comment-id="${id}"]`)
      el?.scrollIntoView({ block: 'center' })
      el?.classList.add('flash')
      window.setTimeout(() => el?.classList.remove('flash'), 1200)
    })
  }
  commentClickRef.current = focusComment

  const setCommentResolved = async (id: string, resolved: boolean) => {
    await updateComment(id, { resolved })
    withLiveEditor(editor, (ed) => {
      const { tr } = ed.state
      ed.state.doc.descendants((node, pos) => {
        if (!node.isText) return
        const mark = node.marks.find((m) => m.type.name === 'comment' && m.attrs.commentId === id)
        if (!mark) return
        tr.removeMark(pos, pos + node.nodeSize, mark.type)
        tr.addMark(pos, pos + node.nodeSize, mark.type.create({ ...mark.attrs, resolved }))
      })
      if (tr.docChanged) ed.view.dispatch(tr)
    })
  }

  const removeComment = async (id: string) => {
    await deleteComment(id)
    withLiveEditor(editor, (ed) => {
      const { tr } = ed.state
      ed.state.doc.descendants((node, pos) => {
        if (!node.isText) return
        const mark = node.marks.find((m) => m.type.name === 'comment' && m.attrs.commentId === id)
        if (!mark) return
        tr.removeMark(pos, pos + node.nodeSize, mark.type)
      })
      if (tr.docChanged) ed.view.dispatch(tr)
    })
    if (activeCommentId === id) setActiveCommentId(null)
  }

  useEffect(() => {
    if (!editor) return
    const apply = () => {
      if (editor.isDestroyed) return
      applySpellcheckAttr(editor)
    }
    apply()
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'fabula.grammar.settings') apply()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [editor])

  useEffect(() => {
    if (!editorIsLive(editor)) return
    if (latestJson.current === chapter.content) return
    if (ownWriteJson.current === chapter.content) return
    if (saveTimer.current) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    pendingUnsavedJson.current = null
    try {
      const local = JSON.stringify(editor.getJSON())
      if (local === chapter.content) {
        latestJson.current = chapter.content
        return
      }
      editor.commands.setContent(parseDoc(chapter.content), { emitUpdate: false })
      latestJson.current = chapter.content
    } catch { /* destroyed mid-switch */ }
  }, [chapter.content, editor])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 3500)
    return () => window.clearTimeout(t)
  }, [toast])

  // rename-safe: refresh mention DOM labels when names change
  useEffect(() => {
    if (!editorIsLive(editor)) return
    try {
      const { state, view } = editor
      let tr = state.tr
      let changed = false
      state.doc.descendants((node, pos) => {
        if (node.type.name !== 'mention') return
        const id = node.attrs.id as string
        const label = nameById.get(id)
        if (label && label !== node.attrs.label) {
          tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, label })
          changed = true
        }
      })
      if (changed) {
        tr.setMeta('addToHistory', false)
        view.dispatch(tr)
      }
    } catch { /* view unavailable */ }
  }, [editor, nameById])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesAddComment(e)) {
        e.preventDefault()
        beginCommentRef.current()
      }
      if (matchesToggleNotes(e)) {
        e.preventDefault()
        toggleNotesRef.current()
      }
      if (!e.defaultPrevented && matchesSelectAll(e)) {
        const target = (e.target instanceof HTMLElement ? e.target : document.activeElement) as HTMLElement | null
        if (target?.closest?.('[role="dialog"]')) return
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
        if (target?.isContentEditable && !target.closest('.ProseMirror')) return
        if (viewMode === 'write' && !showGdoc) {
          e.preventDefault()
          withLiveEditor(editor, (ed) => { ed.chain().focus().selectAll().run() })
          return
        }
        if (viewMode === 'html') {
          const area = pageWrapRef.current?.querySelector<HTMLTextAreaElement>('.ms-html-pre')
          if (area) {
            e.preventDefault()
            area.focus()
            area.select()
          }
          return
        }
        if (viewMode === 'skin') {
          const area = pageWrapRef.current?.querySelector<HTMLTextAreaElement>('.ms-skin-css')
          if (area) {
            e.preventDefault()
            area.focus()
            area.select()
          }
          return
        }
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editor, showGdoc, viewMode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kind = saveShortcutKind(e)
      if (!kind) return
      e.preventDefault()
      if (saveTimer.current) clearTimeout(saveTimer.current)
      if (kind === 'local') {
        void flushSave().then(() => setToast('Saved'))
        return
      }
      void (async () => {
        try {
          await flushSave()
          const provider = getStorageProviderId()
          const remote = provider === 'gdrive' || provider === 's3' || provider === 'owner'
          const folder = !!project.driveFolderId
          if (!remote && !folder) {
            setToast('Saved on this device — connect Google Drive to sync')
            saveMenuRef.current?.open()
            return
          }
          if (remote) {
            await syncEngine.syncNow()
            for (let i = 0; i < 80 && syncEngine.getStatus().kind === 'syncing'; i++) {
              await new Promise((r) => setTimeout(r, 250))
            }
            const st = syncEngine.getStatus()
            if (st.kind === 'needs-sign-in') {
              setToast('Saved on this device — connect Google Drive to sync')
              navigate('/settings')
              return
            }
            if (st.kind === 'offline') {
              setToast('You appear to be offline. Changes stay on this device.')
              return
            }
            if (st.kind === 'error') {
              setToast(friendlyGoogleError(new Error(st.message)).headline)
              return
            }
          }
          if (folder) {
            const fresh = await db.chapters.get(chapterId)
            if (!fresh) throw new Error('Chapter is missing.')
            await saveChapterToDriveFile(project, {
              ...fresh,
              content: latestJson.current || fresh.content,
            })
          }
          setToast('Saved and synced')
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (msg.includes('Pick a Drive folder')) {
            setToast(msg)
            saveMenuRef.current?.open()
            return
          }
          setToast(friendlyGoogleError(err).headline)
        }
      })()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flushSave, project, chapterId, navigate])

  useFlushOnHide(() => {
    if (pendingUnsavedJson.current == null) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    void flushSave(pendingUnsavedJson.current)
  })

  useEffect(() => () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const json = pendingUnsavedJson.current
    if (json != null) {
      ownWriteJson.current = json
      void updateChapter(chapterId, { content: json })
    }
  }, [chapterId])

  useEffect(() => {
    if (viewMode !== 'html') {
      setHtmlDraft(null)
      return
    }
    const html = tipTapToHtml(latestJson.current || chapter.content, nameById)
    setHtmlDraft(prettyPrintHtml(html))
  }, [viewMode, chapterId])

  const applyHtmlDraft = useCallback((raw: string) => {
    setHtmlDraft(raw)
    const json = htmlToTipTapJson(raw)
    latestJson.current = json
    withLiveEditor(editor, (ed) => {
      ed.commands.setContent(parseDoc(json), { emitUpdate: false })
    })
    scheduleSave(json)
  }, [editor, scheduleSave])

  const gdocError = gdocUrl.trim() && !gdocId
    ? 'Must be https://docs.google.com/document/d/<id>/…'
    : null

  void previewTick
  const liveHtml = tipTapToHtml(latestJson.current || chapter.content, nameById)
  const prettyHtml = prettyPrintHtml(liveHtml)
  const htmlViewText = htmlDraft ?? prettyHtml
  const published = buildPublishedSrcdoc({
    title: title || chapter.title || 'Chapter',
    chapterHtml: liveHtml,
    workSkinCss: skinCss,
    theme: pubTheme,
    zoom: zoom / 100,
  })

  const goChapter = (dir: -1 | 1) => {
    const next = chapters[chapterIndex + dir]
    if (!next) return
    void flushSave().then(() => navigate(`/p/${project.id}/manuscript/${next.id}`))
  }

  return (
    <>
      <div className="ms-views" role="tablist" aria-label="Story view">
        {([
          ['write', 'Write'],
          ['html', 'HTML'],
          ['published', 'As published'],
          ['skin', 'Work skin'],
        ] as const).map(([id, label]) => (
          <Button
            key={id}
            role="tab"
            aria-selected={viewMode === id}
            className={viewMode === id ? 'on' : ''}
            onClick={() => {
              if (viewMode === 'write' || viewMode === 'html') void flushSave()
              onViewMode(id)
            }}
          >
            {label}
          </Button>
        ))}
        {viewMode === 'published' && (
          <>
            <Button disabled={chapterIndex <= 0} onClick={() => goChapter(-1)}>
              <ArrowLeft size={16} /> Prev
            </Button>
            <Button
              disabled={chapterIndex < 0 || chapterIndex >= chapters.length - 1}
              onClick={() => goChapter(1)}
            >
              Next <ArrowRight size={16} />
            </Button>
            <Button
              onClick={() => setPubTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            >
              Site skin: {pubTheme}
            </Button>
          </>
        )}
        {viewMode !== 'skin' && (
          <div className="ms-page-controls" role="group" aria-label="Page layout">
            <span className="ms-check-hint">View:</span>
            <Button
              className={pagePrefs.mode === 'pageless' || narrow ? 'on' : ''}
              onClick={() => updatePagePrefs({ mode: 'pageless' })}
            >
              Pageless
            </Button>
            <Button
              className={pageMode ? 'on' : ''}
              disabled={narrow}
              title={narrow ? 'Page view needs a wider window' : undefined}
              onClick={() => updatePagePrefs({ mode: 'page' })}
            >
              Page
            </Button>
            {pageMode && (
              <>
                <Select
                  aria-label="Page size"
                  value={pagePrefs.size}
                  onChange={(e) => updatePagePrefs({ size: e.target.value as PagePrefs['size'] })}
                >
                  <option value="letter">Letter</option>
                  <option value="a4">A4</option>
                </Select>
                <Select
                  aria-label="Margins"
                  value={pagePrefs.margin}
                  onChange={(e) => updatePagePrefs({ margin: e.target.value as PagePrefs['margin'] })}
                >
                  <option value="narrow">Narrow</option>
                  <option value="normal">Normal</option>
                  <option value="wide">Wide</option>
                </Select>
                <span className="ms-check-hint">~{wordsPerPage} words/page</span>
              </>
            )}
            <div className="ms-zoom" role="group" aria-label="Zoom">
              <span className="ms-check-hint">Zoom</span>
              <Button
                className="ms-zoom-btn"
                aria-label="Zoom out"
                disabled={zoom <= ZOOM_MIN}
                onClick={() => setZoom((z) => z - ZOOM_STEP)}
              >
                <Minus size={16} />
              </Button>
              <Button
                className="ms-zoom-pct"
                aria-label={`Zoom ${zoom} percent. Reset to 100 percent`}
                title="Reset to 100%"
                onClick={() => setZoom(100)}
              >
                {zoom}%
              </Button>
              <Button
                className="ms-zoom-btn"
                aria-label="Zoom in"
                disabled={zoom >= ZOOM_MAX}
                onClick={() => setZoom((z) => z + ZOOM_STEP)}
              >
                <Plus size={16} />
              </Button>
              <div className="ms-zoom-presets">
                <Button
                  className="ms-zoom-btn"
                  aria-label="Zoom presets"
                  aria-expanded={zoomMenuOpen}
                  onClick={() => setZoomMenuOpen((o) => !o)}
                >
                  <ChevronDown size={16} />
                </Button>
                {zoomMenuOpen && (
                  <ul className="ms-zoom-menu" role="listbox" aria-label="Zoom presets">
                    {ZOOM_PRESETS.map((p) => (
                      <li key={p}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={zoom === p}
                          className={zoom === p ? 'on' : ''}
                          onClick={() => { setZoom(p); setZoomMenuOpen(false) }}
                        >
                          {p}%
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className={`ms-meta${detailsOpen ? ' ms-meta-open' : ''}`}>
        <Field label={<>Title <AlertBadge projectId={project.id} sourceId={chapterId} /></>} style={{ flex: 1 }}>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => {
              const next = title.trim() || 'Untitled chapter'
              setTitle(next)
              if (next !== chapter.title) void updateChapter(chapterId, { title: next })
            }}
          />
        </Field>
        <Button
          className="ms-details-toggle"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((o) => !o)}
        >
          Details
        </Button>
        {!inPhoneApp && <Field label="Linked Google Doc" style={{ flex: 1.2 }}>
          <Input
            value={gdocUrl}
            placeholder="https://docs.google.com/document/d/…"
            onChange={(e) => setGdocUrl(e.target.value)}
            onBlur={() => {
              const trimmed = gdocUrl.trim()
              if (!trimmed) {
                setGdocUrl('')
                if (chapter.googleDocUrl || chapter.googleDocId) {
                  void updateChapter(chapterId, {
                    googleDocUrl: undefined,
                    googleDocId: undefined,
                    googleDocTabId: undefined,
                  })
                }
                return
              }
              const parsed = parseGoogleDocUrl(trimmed)
              if (!parsed) return
              const nextUrl = googleDocEditUrl(parsed.docId, parsed.tabId)
              if (
                nextUrl !== (chapter.googleDocUrl ?? '')
                || parsed.docId !== chapter.googleDocId
                || parsed.tabId !== chapter.googleDocTabId
              ) {
                setGdocUrl(nextUrl)
                void updateChapter(chapterId, {
                  googleDocUrl: nextUrl,
                  googleDocId: parsed.docId,
                  googleDocTabId: parsed.tabId,
                })
              }
            }}
          />
          {gdocError && <span className="ms-err">{gdocError}</span>}
          {chapter.googleDocTabMissing && (
            <span className="ms-err">
              Tab missing in Google Doc
            </span>
          )}
        </Field>}
        <Field label="Story time">
          <Select
            value={chapter.eventId ?? ''}
            onChange={(e) => {
              const v = e.target.value
              void updateChapter(chapterId, { eventId: v || undefined })
            }}
          >
            <option value="">— none —</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title} ({formatStoryTime(ev.storyTime, project, 'year', ev.approximate)})
              </option>
            ))}
          </Select>
        </Field>
        <Button
          className="btn-delete"
          style={{ alignSelf: 'end' }}
          onClick={async () => {
            if (!confirm('Delete this chapter?')) return
            await deleteChapter(chapterId)
            onDeleted()
          }}
        >
          Delete
        </Button>
        {inPhoneApp && (
          <p className="phone-note">Google Docs, Drive and file downloads: {PHONE_LATER.toLowerCase()}</p>
        )}
      </div>

      {!showGdoc && viewMode === 'write' && (
        <div className="ms-toolbar" role="toolbar" aria-label="Formatting">
          <Button title="Bold" aria-label="Bold"
            className={`ms-tb-icon ${editor?.isActive('bold') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleBold().run()}><Bold size={16} /></Button>
          <Button title="Italic" aria-label="Italic"
            className={`ms-tb-icon ${editor?.isActive('italic') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic size={16} /></Button>
          <Button title="Underline" aria-label="Underline"
            className={`ms-tb-icon ${editor?.isActive('underline') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleUnderline().run()}><Underline size={16} /></Button>
          <Button title="Strikethrough" aria-label="Strikethrough"
            className={`ms-tb-icon ${editor?.isActive('strike') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleStrike().run()}><Strikethrough size={16} /></Button>
          <Button title="Link" aria-label="Link"
            className={`ms-tb-icon ${editor?.isActive('link') ? 'on' : ''}`}
            onClick={() => {
              withLiveEditor(editor, (ed) => {
                const prev = ed.getAttributes('link').href as string | undefined
                const raw = window.prompt('Link URL', prev ?? 'https://')
                if (raw === null) return
                const href = raw.trim()
                if (!href) {
                  ed.chain().focus().extendMarkRange('link').unsetLink().run()
                  return
                }
                const ok = safeUrl(href, true)
                if (!ok) return
                ed.chain().focus().extendMarkRange('link').setLink({ href: ok }).run()
              })
            }}>
            <LinkIcon size={16} />
          </Button>
          <Button title="Image" aria-label="Image"
            className="ms-tb-icon"
            onClick={() => {
              withLiveEditor(editor, (ed) => {
                const raw = window.prompt('Image URL', 'https://')
                if (raw === null) return
                const src = safeUrl(raw, false)
                if (!src) return
                const alt = window.prompt('Alt text', '') ?? ''
                ed.chain().focus().setImage({ src, alt }).run()
              })
            }}>
            <ImageIcon size={16} />
          </Button>
          <Button title="Blockquote" aria-label="Blockquote"
            className={`ms-tb-icon ${editor?.isActive('blockquote') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}>
            <Quote size={16} />
          </Button>
          <Button
            title="Click-to-open section: select the line to click and the text to hide"
            aria-label="Click-to-open section"
            className={`ms-tb-icon ${editor?.isActive('details') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleDetails().run()}>
            <ListCollapse size={16} />
          </Button>
          <Button title="Em dash (---)" aria-label="Em dash"
            className="ms-tb-icon"
            onClick={() => editor?.chain().focus().insertContent('—').run()}>—</Button>
          <Button title="Bulleted list" aria-label="Bulleted list"
            className={`ms-tb-icon ${editor?.isActive('bulletList') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}>
            <List size={16} />
          </Button>
          <Button title="Numbered list" aria-label="Numbered list"
            className={`ms-tb-icon ${editor?.isActive('orderedList') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}>
            <ListOrdered size={16} />
          </Button>
          <Button title="Align left" aria-label="Align left"
            className={`ms-tb-icon ${editor?.isActive({ textAlign: 'left' }) ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().setTextAlign('left').run()}>
            <TextAlignStart size={16} />
          </Button>
          <Button title="Center" aria-label="Center"
            className={`ms-tb-icon ${editor?.isActive({ textAlign: 'center' }) ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().setTextAlign('center').run()}>
            <TextAlignCenter size={16} />
          </Button>
          <Button title="Align right" aria-label="Align right"
            className={`ms-tb-icon ${editor?.isActive({ textAlign: 'right' }) ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().setTextAlign('right').run()}>
            <TextAlignEnd size={16} />
          </Button>
          <Button title="Justify" aria-label="Justify"
            className={`ms-tb-icon ${editor?.isActive({ textAlign: 'justify' }) ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().setTextAlign('justify').run()}>
            <TextAlignJustify size={16} />
          </Button>
          <Button 
            onClick={() => editor?.chain().focus().undo().run()}>Undo</Button>
          <Button 
            onClick={() => editor?.chain().focus().redo().run()}>Redo</Button>
          <Button
            className={checkOpen ? 'on' : ''}
            onClick={() => selectSideTab('check')}
          >
            Check
          </Button>
          <Button
            disabled={!hasSelection}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => beginComment()}
          >
            Comment
          </Button>
          <SaveMenu ref={saveMenuRef} project={project} chapter={chapter} chapters={chapters} />
          <span className="ms-save">
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : ''}
            {toast ? ` · ${toast}` : ''}
          </span>
        </div>
      )}

      {(showGdoc || viewMode !== 'write') && (
        <div className="ms-toolbar" role="toolbar" aria-label="Chapter tools">
          <Button
            className={checkOpen ? 'on' : ''}
            onClick={() => selectSideTab('check')}
          >
            Check
          </Button>
          <SaveMenu ref={saveMenuRef} project={project} chapter={chapter} chapters={chapters} />
          <span className="ms-save">
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : ''}
            {toast ? ` · ${toast}` : ''}
          </span>
        </div>
      )}

      <div
        ref={checkLayoutRef}
        className={`ms-check-layout ${panelOpen ? `ms-side-open ms-side-tab-${sideTab}` : 'ms-side-closed'}${sideResizing ? ' ms-side-resizing' : ''}`}
        style={{ ['--ms-side-width' as string]: `${sideWidth}px` }}
      >
      <div className="ms-page-wrap" ref={pageWrapRef} style={{ ['--ms-zoom' as string]: String(zoom / 100) }}>
        {showGdoc && viewMode === 'write' ? (
          <div className="ms-gdoc">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <a
                className="btn"
                href={googleDocEditUrl(gdocId!, gdocTabId)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open in Google Docs
              </a>
              <Button onClick={() => setPreferLocal(true)}>
                Use local text instead
              </Button>
            </div>
            <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
              Editing happens in Google Docs.
              {chapter.gdocSyncedAt ? ` · ${formatSyncedAgo(chapter.gdocSyncedAt)}` : ''}
            </p>
            <iframe
              title="Google Doc preview"
              src={googleDocPreviewUrl(gdocId!, gdocTabId)}
              sandbox="allow-scripts allow-same-origin allow-popups"
            />
          </div>
        ) : viewMode === 'write' ? (
          <div
            className={`ms-panel ms-page ${pageMode ? 'ms-page-sheet' : 'ms-pageless'}`}
            style={pageCss}
            onClick={(e) => {
              if (pageMode) return
              const t = e.target as HTMLElement
              if (t.closest('.ProseMirror') || t.closest('button, a, input')) return
              withLiveEditor(editor, (ed) => { ed.chain().focus('end').run() })
            }}
          >
            {gdocId && preferLocal && (
              <p style={{ marginTop: 0, fontSize: '0.78rem', color: 'var(--paper-muted)' }}>
                Local text mode.{' '}
                <Button onClick={() => setPreferLocal(false)}>
                  Show Google Doc preview
                </Button>
              </p>
            )}
            <EditorContent editor={editor} />
            {commentButton && (
              <button
                type="button"
                className="ms-comment-add"
                title="Add comment (Ctrl+Alt+M)"
                aria-label="Add comment (Ctrl+Alt+M)"
                style={{ top: commentButton.top, left: commentButton.left }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => beginComment()}
              >
                <MessageCirclePlus size={16} />
              </button>
            )}
            {pageBreaks}
          </div>
        ) : viewMode === 'html' ? (
          <div
            className={`ms-panel ms-html-view ${pageMode ? 'ms-page-sheet' : 'ms-pageless'}`}
            style={pageCss}
          >
            <Button
              onClick={() => { void navigator.clipboard?.writeText(htmlViewText) }}
            >
              Copy
            </Button>
            <p className="ms-html-hint">Unsupported tags are removed; their text is kept.</p>
            <Textarea
              className="ms-html-pre"
              spellCheck={false}
              value={htmlViewText}
              onChange={(e) => applyHtmlDraft(e.target.value)}
              aria-label="Chapter HTML"
            />
            {pageBreaks}
          </div>
        ) : viewMode === 'published' ? (
          <div
            className={`ms-panel ms-published ${pageMode ? 'ms-page-sheet' : 'ms-pageless'}`}
            style={pageCss}
          >
            {pageBreaks}
            <p className="ms-html-hint">Work skin CSS can override this zoom.</p>
            {published.removed.length > 0 && (
              <ul className="ms-skin-removed">
                {published.removed.map((r) => <li key={r}>{r}</li>)}
              </ul>
            )}
            <iframe
              title="As published"
              className="ms-published-frame"
              srcDoc={published.srcdoc}
              sandbox="allow-same-origin"
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                publishedFitStop.current?.()
                publishedFitStop.current = attachPublishedFrameFit(e.currentTarget)
              }}
            />
          </div>
        ) : (
          <WorkSkinPanel
            project={project}
            css={skinCss}
            name={skinName}
            onCssChange={setSkinCss}
            onNameChange={setSkinName}
          />
        )}
      </div>
      <div className="ms-side-gutter" role="tablist" aria-label="Side panels">
        <button
          type="button"
          role="tab"
          aria-selected={panelOpen && sideTab === 'check'}
          className={`ms-index-tab ms-index-tab-check ${panelOpen && sideTab === 'check' ? 'on' : ''}`}
          onClick={() => selectSideTab('check')}
        >
          Check
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={panelOpen && sideTab === 'comments'}
          className={`ms-index-tab ms-index-tab-comments ${panelOpen && sideTab === 'comments' ? 'on' : ''}`}
          onClick={() => selectSideTab('comments')}
        >
          Comments
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={panelOpen && sideTab === 'notes'}
          aria-keyshortcuts="Control+Alt+N Meta+Alt+N"
          title="Notes (Ctrl+Alt+N)"
          className={`ms-index-tab ms-index-tab-notes ${panelOpen && sideTab === 'notes' ? 'on' : ''}`}
          onClick={() => selectSideTab('notes')}
        >
          Notes
        </button>
      </div>
      {panelOpen && (
        <div
          className="ms-side-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize side panel"
          aria-valuemin={SIDE_WIDTH_MIN}
          aria-valuemax={Math.round(Math.max(SIDE_WIDTH_MIN, Math.min(SIDE_WIDTH_MAX, (checkLayoutRef.current?.clientWidth || window.innerWidth) * 0.6)))}
          aria-valuenow={sideWidth}
          tabIndex={0}
          onPointerDown={onSideResizeDown}
          onPointerMove={onSideResizeMove}
          onPointerUp={onSideResizeUp}
          onPointerCancel={onSideResizeUp}
          onLostPointerCapture={onSideResizeUp}
          onDoubleClick={() => applySideWidth(SIDE_WIDTH_DEFAULT)}
          onKeyDown={onSideResizeKey}
        />
      )}
      {panelOpen && sideTab === 'check' && (sideShownRef.current.check = true)}
      {panelOpen && sideTab === 'comments' && (sideShownRef.current.comments = true)}
      {panelOpen && sideTab === 'notes' && (sideShownRef.current.notes = true)}
      {sideShownRef.current.check && (
        <div
          className={`ms-side-stack${panelOpen && sideTab === 'check' ? '' : ' ms-side-stack-hidden'}`}
          onKeyDownCapture={onSidePanelKeyDown}
        >
        {collapseButton}
        <CheckPanel
          visibleIssues={check.visibleIssues}
          visibleFixed={check.visibleFixed}
          filter={check.filter}
          counts={check.counts}
          summary={check.summary}
          activeId={check.activeId}
          pasteMode={false}
          gdocSource={check.gdocSource}
          busy={check.busy}
          progress={check.progress}
          error={check.error}
          onFilter={check.setFilter}
          onSelectIssue={(id) => {
            check.setActiveId(id)
            const iss = check.visibleIssues.find((x) => x.id === id)
            if (!iss || showGdoc) return
            withLiveEditor(editor, (ed) => {
              const { doc } = ed.state
              let found: number | null = null
              doc.descendants((node, pos) => {
                if (found != null || !node.isText || !node.text) return
                const i = node.text.indexOf(iss.quote)
                if (i >= 0) found = pos + i
              })
              if (found != null) {
                ed.chain().focus().setTextSelection({ from: found, to: found + iss.quote.length }).run()
              }
            })
          }}
          onAccept={(iss) => void check.acceptIssue(iss)}
          onIgnore={(iss) => void check.ignoreIssue(iss)}
          onDone={(iss) => void check.doneIssue(iss)}
          onAcceptAllType={(t) => void check.acceptAllType(t)}
          onAddToDictionary={(w) => void check.addToDictionary(w)}
          onCopyText={(text, message) => {
            void navigator.clipboard.writeText(text).then(
              () => setToast(message),
              () => setToast('Copy failed'),
            )
          }}
          onFindInDocs={(iss) => {
            if (!gdocId) return
            window.open(googleDocEditUrl(gdocId, gdocTabId), 'fabula-gdoc')
            void navigator.clipboard.writeText(iss.quote).then(
              () => setToast('Quote copied. Search it in Docs with Ctrl+F.'),
              () => setToast('Copy failed'),
            )
          }}
          onCheck={() => void check.runGrammar()}
          onCancel={check.cancel}
        />
        </div>
      )}
      {sideShownRef.current.comments && (
        <div
          className={`ms-side-stack${panelOpen && sideTab === 'comments' ? '' : ' ms-side-stack-hidden'}`}
          onKeyDownCapture={onSidePanelKeyDown}
        >
          {collapseButton}
          <CommentsPanel
            comments={comments}
            quotes={commentQuotes}
            orphaned={orphanedComments}
            activeId={activeCommentId}
            jumpKey={commentJump}
            hideResolved={hideResolved}
            pendingQuote={pendingComment ? pendingComment.quote : null}
            pendingKey={pendingComment?.key ?? 0}
            onHideResolved={setHideResolved}
            onSaveNew={(text) => void addComment(text)}
            onCancelNew={cancelPendingComment}
            onSelect={focusComment}
            onSave={(id, text) => void updateComment(id, { text })}
            onResolve={(id, resolved) => void setCommentResolved(id, resolved)}
            onDelete={(id) => void removeComment(id)}
          />
        </div>
      )}
      {sideShownRef.current.notes && (
        <div
          className={`ms-side-stack${panelOpen && sideTab === 'notes' ? '' : ' ms-side-stack-hidden'}`}
          onKeyDownCapture={onSidePanelKeyDown}
        >
          {collapseButton}
          <NotesPanel projectId={project.id} chapterId={chapter.id} />
        </div>
      )}
      </div>

      {openMistake && editor && viewMode === 'write' && !showGdoc && (
        <MistakePopup
          editor={editor}
          open={openMistake}
          onClose={(refocus) => {
            setOpenMistake(null)
            if (refocus) withLiveEditor(editor, (ed) => ed.view.dom.focus({ preventScroll: true }))
          }}
          onFix={(fix) => {
            withLiveEditor(editor, (ed) => {
              applyMistakeFix(ed.view, openMistake, fix)
              ed.view.dom.focus({ preventScroll: true })
            })
            setOpenMistake(null)
          }}
          onIgnore={() => {
            void addIgnoredMarks(chapter.id, openMistake.mistake.keys)
            setOpenMistake(null)
            withLiveEditor(editor, (ed) => ed.view.dom.focus({ preventScroll: true }))
          }}
          onAddToDictionary={() => {
            void check.addToDictionary(openMistake.mistake.quote)
            setOpenMistake(null)
            withLiveEditor(editor, (ed) => ed.view.dom.focus({ preventScroll: true }))
          }}
        />
      )}

      <div className="ms-status">
        <span>{chapterWords} words in chapter</span>
        <span>{totalWords} words in story</span>
        {chapter.eventId && (() => {
          const ev = events.find((e) => e.id === chapter.eventId)
          return ev ? (
            <span>
              Story time: {ev.title} (
              {formatStoryTime(ev.storyTime, project, 'year', ev.approximate)})
            </span>
          ) : null
        })()}
      </div>
    </>
  )
}
