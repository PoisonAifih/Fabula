import {
  useCallback, useEffect, useMemo, useRef, useState,
  type MutableRefObject,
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
import { listEntitiesByKind } from '../../db/entities'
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
import { classesFromSkinCss, sanitizeWorkSkinCss } from '../../manuscript/sanitizeCss'
import { getGrammarSettings } from '../../editor/nlp/settings'
import LinkGoogleDocDialog from './LinkGoogleDocDialog'
import WorkSkinPanel from './WorkSkinPanel'
import './manuscript.css'

type ViewMode = 'write' | 'html' | 'published' | 'skin'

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

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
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
  const chapters = useLiveQuery(() => listChapters(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const places = useLiveQuery(() => listEntitiesByKind(project.id, 'location'), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!chapterId) return { id: null as ID | null, c: null as Chapter | null }
    const c = await db.chapters.get(chapterId)
    return { id: chapterId, c: c && !c.deletedAt ? c : null }
  }, [chapterId])

  const routedReady = routed !== undefined && routed.id === (chapterId ?? null)
  const selected = !chapterId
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
  const [exportWithSkin, setExportWithSkin] = useState(true)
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

  const exportManuscript = (fmt: 'txt' | 'html') => {
    const safeTitle = (project.title || 'manuscript').replace(/[^\w\-]+/g, '_')
    if (fmt === 'txt') {
      const body = chapters.map((c, i) => {
        const head = `${i + 1}. ${c.title}`
        const text = chapterPlainText(c)
        return `${head}\n${'='.repeat(Math.min(40, head.length))}\n\n${text}`
      }).join('\n\n\n')
      downloadBlob(`${safeTitle}.txt`, new Blob([body], { type: 'text/plain;charset=utf-8' }))
      return
    }
    const sections = chapters.map((c, i) => {
      if (c.gdocText?.trim()) {
        const paras = c.gdocText.split(/\n\s*\n/).map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')
        return `<section id="workskin">\n<h1>${i + 1}. ${escapeHtml(c.title)}</h1>\n${paras}\n</section>`
      }
      const html = tipTapToHtml(c.content, nameById)
      return `<section>\n<div id="workskin"><div class="userstuff">\n<h1>${i + 1}. ${escapeHtml(c.title)}</h1>\n${html}\n</div></div>\n</section>`
    }).join('\n')
    const skin = exportWithSkin && project.workSkinCss
      ? sanitizeWorkSkinCss(project.workSkinCss).css
      : ''
    const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(project.title)}</title>
<style>
body{font-family:Georgia,serif;max-width:70ch;margin:2rem auto;line-height:1.7;color:#1a1510}
h1{font-size:1.6rem}h2{font-size:1.3rem}h3{font-size:1.15rem}
hr{border:none;text-align:center;margin:1.6em 0}hr::after{content:"❦";color:#888}
.mention{background:#f0e6c8;border-radius:3px;padding:0 3px}
blockquote{border-left:3px solid #c4a35a;padding-left:1em;color:#666;font-style:italic}
${skin}
</style></head><body>
<h1>${escapeHtml(project.title)}</h1>
${sections}
</body></html>`
    downloadBlob(`${safeTitle}.html`, new Blob([doc], { type: 'text/html;charset=utf-8' }))
  }

  if (chapterId && routedReady && !selected) {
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
          <button type="button" className="btn" onClick={() => exportManuscript('txt')} title="Export as text">
            Export .txt
          </button>
          <button type="button" className="btn" onClick={() => exportManuscript('html')} title="Export as HTML">
            Export .html
          </button>
          <label className="ms-export-skin">
            <input
              type="checkbox"
              checked={exportWithSkin}
              onChange={(e) => setExportWithSkin(e.target.checked)}
            />
            Include work skin in .html
          </label>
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
        </ul>
        {chapters.length === 0 && (
          <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
            No chapters yet. Start writing.
          </p>
        )}
      </aside>

      <div className="ms-main">
        {selected ? (
          <ChapterPane
            key={selected.id}
            project={project}
            chapter={selected}
            chapters={chapters}
            events={events}
            characters={characters}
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

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function ChapterPane({
  project, chapter, chapters, events, characters, places, nameById, nameByIdRef,
  mentionItemsRef, chapterWords, totalWords, viewMode, onViewMode, onDeleted,
}: {
  project: Project
  chapter: Chapter
  chapters: Chapter[]
  events: StoryEvent[]
  characters: Character[]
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
          <span className="ms-save">
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : ''}
          </span>
        </div>
      )}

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
          <div className="ms-panel ms-page">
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
          <div className="ms-panel ms-html-view">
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
          <div className="ms-panel ms-published">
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
                  if (h && h > 0) frame.style.height = `${h + 8}px`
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
