import {
  useCallback, useEffect, useMemo, useRef, useState,
  type CSSProperties, type MutableRefObject,
} from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Mention from '@tiptap/extension-mention'
import type { SuggestionProps } from '@tiptap/suggestion'
import { listCharacters } from '../../db/characters'
import {
  chapterPlainText, countChapterWords, createChapter, deleteChapter,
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
  ClassedBlockquote, ClassedHeading, ClassedParagraph, ClassSpan, StyledDiv,
} from '../../manuscript/extensions'
import { tipTapToHtml } from '../../manuscript/html'
import { prettyPrintHtml } from '../../manuscript/prettyHtml'
import { buildPublishedSrcdoc, type PublishedTheme } from '../../manuscript/published'
import { classesFromSkinCss } from '../../manuscript/sanitizeCss'
import { getGrammarSettings } from '../../editor/nlp/settings'
import { hashPlain } from '../../editor/paragraphs'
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
import SaveMenu from './SaveMenu'
import { useChapterCheck } from './useChapterCheck'
import WorkSkinPanel from './WorkSkinPanel'
import './manuscript.css'

const PASTE_ID = '__paste__'

type ViewMode = 'write' | 'html' | 'published' | 'skin'

function checkOpenKey(projectId: ID) {
  return `fabula.msCheck.${projectId}`
}

function loadCheckOpen(projectId: ID): boolean {
  try { return localStorage.getItem(checkOpenKey(projectId)) === '1' } catch { return false }
}

function chapterStatus(ch: Chapter): string {
  const review = ch.review
  if (!review) return 'not checked'
  const hash = hashPlain(chapterPlainText(ch))
  const visible = review.issues.filter((i) => !review.ignored.includes(i.id))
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

  const moveChapter = async (id: ID, dir: -1 | 1) => {
    const ids = chapters.map((c) => c.id)
    const i = ids.indexOf(id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    await reorderChapters(project.id, ids)
  }

  useEffect(() => {
    if (!getLinkedFileConfig(project.id)) return
    void writeLinkedNow(project.id, () => ({ project, chapters }))
  }, [chapterId])

  if (chapterId && !isPaste && routedReady && !selected) {
    return <Navigate to={`/p/${project.id}/manuscript`} replace />
  }

  return (
    <div className="ms">
      <aside className="ms-rail">
        <div className="ms-rail-head">
          <h2 className="section-label">Chapters</h2>
          <button type="button" className="btn" onClick={onNew}>+ New</button>
          <button type="button" className="btn" onClick={() => setLinkOpen(true)}>
            Link Google Doc…
          </button>
          {project.googleDoc?.id && (
            <button
              type="button"
              className="btn"
              disabled={syncBusy}
              onClick={() => void onRefreshGdoc()}
            >
              {syncBusy ? 'Refreshing…' : 'Refresh from Google Docs'}
            </button>
          )}
          <ExportMenu
            project={project}
            chapter={selected}
            chapters={chapters}
            nameById={nameById}
            includeWorkSkinDefault
          />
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
        <ul className="ms-list">
          {chapters.map((c, i) => (
            <li key={c.id} className={`ms-item ${selected?.id === c.id ? 'on' : ''}`}>
              <a
                className="ms-item-link"
                href={`#/p/${project.id}/manuscript/${c.id}`}
                onClick={(e) => {
                  e.preventDefault()
                  navigate(`/p/${project.id}/manuscript/${c.id}`)
                }}
              >
                <strong>{c.title || 'Untitled'}</strong>
                <span className="ms-item-meta">
                  {chapterWords.get(c.id) ?? 0} words
                  {c.review ? ` · ${chapterStatus(c)}` : ''}
                  {c.googleDocTabMissing ? ' · tab missing' : ''}
                </span>
              </a>
              <div className="ms-item-moves">
                <button
                  type="button" className="btn" aria-label="Move up"
                  disabled={i === 0}
                  onClick={() => moveChapter(c.id, -1)}
                >↑</button>
                <button
                  type="button" className="btn" aria-label="Move down"
                  disabled={i === chapters.length - 1}
                  onClick={() => moveChapter(c.id, 1)}
                >↓</button>
              </div>
            </li>
          ))}
          <li className={`ms-item ${isPaste ? 'on' : ''}`}>
            <button
              type="button"
              className="ms-item-link"
              style={{ background: 'transparent', border: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer', width: '100%' }}
              onClick={() => navigate(`/p/${project.id}/manuscript/${PASTE_ID}`)}
            >
              <strong>Paste text</strong>
              <span className="ms-item-meta">check only</span>
            </button>
          </li>
        </ul>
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
            <h2>Manuscript</h2>
            <p className="hand">Pick a chapter, or start a new one.</p>
            <button type="button" className="btn" onClick={onNew}>+ New chapter</button>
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
  const [styleClass, setStyleClass] = useState('')
  const [skinCss, setSkinCss] = useState(project.workSkinCss ?? '')
  const [skinName, setSkinName] = useState(project.workSkinName ?? '')
  const [checkOpen, setCheckOpen] = useState(() => loadCheckOpen(project.id))
  const [toast, setToast] = useState<string | null>(null)
  const [pagePrefs, setPagePrefs] = useState<PagePrefs>(() => loadPagePrefs())
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 700)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestJson = useRef(chapter.content)
  const chapterId = chapter.id
  const chapterIndex = chapters.findIndex((c) => c.id === chapter.id)

  useEffect(() => {
    setSkinCss(project.workSkinCss ?? '')
    setSkinName(project.workSkinName ?? '')
  }, [project.id, project.workSkinCss, project.workSkinName])

  const skinClasses = useMemo(
    () => classesFromSkinCss(skinCss),
    [skinCss],
  )

  const parsedGdoc = parseGoogleDocUrl(gdocUrl)
  const gdocId = parsedGdoc?.docId ?? null
  const gdocTabId = chapter.googleDocTabId ?? parsedGdoc?.tabId
  const showGdoc = !!gdocId && !preferLocal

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

  const updatePagePrefs = (patch: Partial<PagePrefs>) => {
    setPagePrefs((prev) => {
      const next = { ...prev, ...patch }
      savePagePrefs(next)
      return next
    })
  }

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 700)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const pageMode = !narrow && pagePrefs.mode === 'page'
  const pageCss = useMemo(() => {
    const outer = pageOuterPx(pagePrefs)
    const m = pageMarginPx(pagePrefs)
    return {
      ['--ms-page-w' as string]: `${outer.width}px`,
      ['--ms-page-h' as string]: `${outer.height}px`,
      ['--ms-page-m' as string]: `${m}px`,
    } as CSSProperties
  }, [pagePrefs])
  const wordsPerPage = estimateWordsPerPage(pagePrefs)

  const hrefForMention = useCallback((id: ID) => {
    if (characters.some((c) => c.id === id)) return `/p/${project.id}/characters/${id}`
    if (places.some((p) => p.id === id)) return `/p/${project.id}/map`
    return null
  }, [characters, places, project.id])
  const hrefForMentionRef = useRef(hrefForMention)
  hrefForMentionRef.current = hrefForMention

  const flushSave = useCallback(async (content?: string) => {
    const json = content ?? latestJson.current
    setSaveState('saving')
    await updateChapter(chapterId, { content: json })
    setSaveState('saved')
  }, [chapterId])

  const scheduleSave = useCallback((json: string) => {
    latestJson.current = json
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

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        paragraph: false,
        blockquote: false,
      }),
      ClassedParagraph,
      ClassedHeading.configure({ levels: [2, 3] }),
      ClassedBlockquote,
      ClassSpan,
      StyledDiv,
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
      attributes: {
        class: 'ms-editor',
        spellcheck: getGrammarSettings().browserSpellcheck ? 'true' : 'false',
      },
      handleClick: (_view, _pos, event) => {
        const t = event.target as HTMLElement | null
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
    },
    onUpdate: ({ editor: ed }) => {
      scheduleSave(JSON.stringify(ed.getJSON()))
    },
  }, [chapterId, scheduleSave, suggestionRender, navigate])

  useEffect(() => {
    if (!editor) return
    const apply = () => {
      const on = getGrammarSettings().browserSpellcheck
      editor.view.dom.setAttribute('spellcheck', on ? 'true' : 'false')
    }
    apply()
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'fabula.grammar.settings') apply()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [editor])

  useEffect(() => {
    if (!editor) return
    if (latestJson.current === chapter.content) return
    const local = JSON.stringify(editor.getJSON())
    if (local === chapter.content) {
      latestJson.current = chapter.content
      return
    }
    editor.commands.setContent(parseDoc(chapter.content), { emitUpdate: false })
    latestJson.current = chapter.content
  }, [chapter.content, editor])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 3500)
    return () => window.clearTimeout(t)
  }, [toast])

  // rename-safe: refresh mention DOM labels when names change
  useEffect(() => {
    if (!editor) return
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
  }, [editor, nameById])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (saveTimer.current) clearTimeout(saveTimer.current)
        void flushSave()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flushSave])

  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
  }, [])

  const gdocError = gdocUrl.trim() && !gdocId
    ? 'Must be https://docs.google.com/document/d/<id>/…'
    : null

  void previewTick
  const liveHtml = tipTapToHtml(latestJson.current || chapter.content, nameById)
  const prettyHtml = prettyPrintHtml(liveHtml)
  const published = buildPublishedSrcdoc({
    title: title || chapter.title || 'Chapter',
    chapterHtml: liveHtml,
    workSkinCss: skinCss,
    theme: pubTheme,
  })

  const applyStyleClass = () => {
    const cls = styleClass.trim()
    if (!cls || !editor) return
    const { empty } = editor.state.selection
    if (empty) {
      editor.chain().focus().updateAttributes('paragraph', { class: cls }).run()
    } else {
      editor.chain().focus().setMark('classSpan', { class: cls }).run()
    }
  }

  const goChapter = (dir: -1 | 1) => {
    const next = chapters[chapterIndex + dir]
    if (!next) return
    void flushSave().then(() => navigate(`/p/${project.id}/manuscript/${next.id}`))
  }

  return (
    <>
      <div className="ms-views" role="tablist" aria-label="Manuscript view">
        {([
          ['write', 'Write'],
          ['html', 'HTML'],
          ['published', 'As published'],
          ['skin', 'Work skin'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={viewMode === id}
            className={`btn ${viewMode === id ? 'on' : ''}`}
            onClick={() => {
              if (viewMode === 'write') void flushSave()
              onViewMode(id)
            }}
          >
            {label}
          </button>
        ))}
        {viewMode === 'published' && (
          <>
            <button type="button" className="btn" disabled={chapterIndex <= 0} onClick={() => goChapter(-1)}>
              ← Prev
            </button>
            <button
              type="button"
              className="btn"
              disabled={chapterIndex < 0 || chapterIndex >= chapters.length - 1}
              onClick={() => goChapter(1)}
            >
              Next →
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setPubTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            >
              Site skin: {pubTheme}
            </button>
          </>
        )}
        {viewMode !== 'skin' && (
          <div className="ms-page-controls" role="group" aria-label="Page layout">
            <span className="ms-check-hint">View:</span>
            <button
              type="button"
              className={`btn ${pagePrefs.mode === 'pageless' || narrow ? 'on' : ''}`}
              onClick={() => updatePagePrefs({ mode: 'pageless' })}
            >
              Pageless
            </button>
            <button
              type="button"
              className={`btn ${pageMode ? 'on' : ''}`}
              disabled={narrow}
              title={narrow ? 'Page view needs a wider window' : undefined}
              onClick={() => updatePagePrefs({ mode: 'page' })}
            >
              Page
            </button>
            {pageMode && (
              <>
                <select
                  aria-label="Page size"
                  value={pagePrefs.size}
                  onChange={(e) => updatePagePrefs({ size: e.target.value as PagePrefs['size'] })}
                >
                  <option value="letter">Letter</option>
                  <option value="a4">A4</option>
                </select>
                <select
                  aria-label="Margins"
                  value={pagePrefs.margin}
                  onChange={(e) => updatePagePrefs({ margin: e.target.value as PagePrefs['margin'] })}
                >
                  <option value="narrow">Narrow</option>
                  <option value="normal">Normal</option>
                  <option value="wide">Wide</option>
                </select>
                <span className="ms-check-hint">~{wordsPerPage} words/page</span>
              </>
            )}
          </div>
        )}
      </div>

      <div className="ms-meta">
        <label className="field" style={{ flex: 1 }}>
          <span>Title <AlertBadge projectId={project.id} sourceId={chapterId} /></span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => {
              const next = title.trim() || 'Untitled chapter'
              setTitle(next)
              if (next !== chapter.title) void updateChapter(chapterId, { title: next })
            }}
          />
        </label>
        <label className="field" style={{ flex: 1.2 }}>
          <span>Linked Google Doc</span>
          <input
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
          {gdocError && <span style={{ color: 'crimson', fontSize: '0.72rem' }}>{gdocError}</span>}
          {chapter.googleDocTabMissing && (
            <span style={{ color: 'crimson', fontSize: '0.72rem' }}>
              Tab missing in Google Doc
            </span>
          )}
        </label>
        <label className="field">
          <span>Story time</span>
          <select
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
          </select>
        </label>
        <button
          type="button"
          className="btn"
          style={{ alignSelf: 'end' }}
          onClick={async () => {
            if (!confirm('Delete this chapter?')) return
            await deleteChapter(chapterId)
            onDeleted()
          }}
        >
          Delete
        </button>
      </div>

      {!showGdoc && viewMode === 'write' && (
        <div className="ms-toolbar" role="toolbar" aria-label="Formatting">
          <button type="button" className={`btn ${editor?.isActive('bold') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleBold().run()}>Bold</button>
          <button type="button" className={`btn ${editor?.isActive('italic') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleItalic().run()}>Italic</button>
          <button type="button" className={`btn ${editor?.isActive('heading', { level: 2 }) ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>
          <button type="button" className={`btn ${editor?.isActive('heading', { level: 3 }) ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}>H3</button>
          <button type="button" className={`btn ${editor?.isActive('blockquote') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}>Quote</button>
          <button type="button" className={`btn ${editor?.isActive('bulletList') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}>• List</button>
          <button type="button" className={`btn ${editor?.isActive('orderedList') ? 'on' : ''}`}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}>1. List</button>
          <button type="button" className="btn"
            onClick={() => editor?.chain().focus().setHorizontalRule().run()}>Scene break</button>
          <label className="ms-style-wrap">
            <span className="sr-only">Style class</span>
            <input
              list={`ms-skin-classes-${chapterId}`}
              value={styleClass}
              placeholder="class…"
              onChange={(e) => setStyleClass(e.target.value)}
            />
            <datalist id={`ms-skin-classes-${chapterId}`}>
              {skinClasses.map((c) => <option key={c} value={c} />)}
            </datalist>
            <button type="button" className="btn" onClick={applyStyleClass}>Style…</button>
          </label>
          <button type="button" className="btn"
            onClick={() => editor?.chain().focus().undo().run()}>Undo</button>
          <button type="button" className="btn"
            onClick={() => editor?.chain().focus().redo().run()}>Redo</button>
          <button
            type="button"
            className={`btn ${checkOpen ? 'on' : ''}`}
            onClick={() => setCheck(!checkOpen)}
          >
            Check
          </button>
          <SaveMenu project={project} chapter={chapter} chapters={chapters} />
          <span className="ms-save">
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : ''}
            {toast ? ` · ${toast}` : ''}
          </span>
        </div>
      )}

      {(showGdoc || viewMode !== 'write') && (
        <div className="ms-toolbar" role="toolbar" aria-label="Chapter tools">
          <button
            type="button"
            className={`btn ${checkOpen ? 'on' : ''}`}
            onClick={() => setCheck(!checkOpen)}
          >
            Check
          </button>
          <SaveMenu project={project} chapter={chapter} chapters={chapters} />
        </div>
      )}

      <div className={checkOpen ? 'ms-check-layout' : 'ms-check-layout-off'}>
      <div className="ms-page-wrap">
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
              <button type="button" className="btn" onClick={() => setPreferLocal(true)}>
                Use local text instead
              </button>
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
            style={pageMode ? pageCss : undefined}
            onClick={(e) => {
              if (pageMode) return
              const t = e.target as HTMLElement
              if (t.closest('.ProseMirror') || t.closest('button, a, input')) return
              editor?.chain().focus('end').run()
            }}
          >
            {gdocId && preferLocal && (
              <p style={{ marginTop: 0, fontSize: '0.78rem', color: 'var(--paper-muted)' }}>
                Local text mode.{' '}
                <button type="button" className="btn" onClick={() => setPreferLocal(false)}>
                  Show Google Doc preview
                </button>
              </p>
            )}
            <EditorContent editor={editor} />
          </div>
        ) : viewMode === 'html' ? (
          <div
            className={`ms-panel ms-html-view ${pageMode ? 'ms-page-sheet' : 'ms-pageless'}`}
            style={pageMode ? pageCss : undefined}
          >
            <button
              type="button"
              className="btn"
              onClick={() => { void navigator.clipboard?.writeText(prettyHtml) }}
            >
              Copy
            </button>
            <pre className="ms-html-pre">{prettyHtml || '<!-- empty -->'}</pre>
          </div>
        ) : viewMode === 'published' ? (
          <div
            className={`ms-panel ms-published ${pageMode ? 'ms-page-sheet' : 'ms-pageless'}`}
            style={pageMode ? pageCss : undefined}
          >
            {published.removed.length > 0 && (
              <ul className="ms-skin-removed">
                {published.removed.map((r) => <li key={r}>{r}</li>)}
              </ul>
            )}
            <iframe
              title="As published"
              className="ms-published-frame"
              srcDoc={published.srcdoc}
              sandbox=""
              onLoad={(e) => {
                const frame = e.currentTarget
                try {
                  const doc = frame.contentDocument
                  const h = doc?.documentElement?.scrollHeight
                    ?? doc?.body?.scrollHeight
                  if (!h || h <= 0) return
                  const fill = !frame.closest('.ms-page-sheet')
                  const min = fill ? (frame.parentElement?.clientHeight ?? 0) : 0
                  frame.style.height = `${Math.max(h + 8, min)}px`
                } catch { /* */ }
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
      {checkOpen && (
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
            if (iss && editor && !showGdoc) {
              const { doc } = editor.state
              let found: number | null = null
              doc.descendants((node, pos) => {
                if (found != null || !node.isText || !node.text) return
                const i = node.text.indexOf(iss.quote)
                if (i >= 0) found = pos + i
              })
              if (found != null) {
                editor.chain().focus().setTextSelection({ from: found, to: found + iss.quote.length }).run()
              }
            }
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
      )}
      </div>

      <div className="ms-status">
        <span>{chapterWords} words in chapter</span>
        <span>{totalWords} words in manuscript</span>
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
