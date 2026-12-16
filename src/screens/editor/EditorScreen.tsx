import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  chapterPlainText, extractGoogleDocId, listChapters, tipTapToPlain, updateChapter,
} from '../../db/chapters'
import { listCharacters } from '../../db/characters'
import { updateProject } from '../../db/db'
import { listEntities } from '../../db/entities'
import type {
  Chapter, EditorIssue, EditorIssueType, Project,
} from '../../db/schema'
import { applyIssueToTipTapJson, quoteStillPresent } from '../../editor/apply'
import { checkGrammar } from '../../editor/grammar'
import { buildKnownWords } from '../../editor/nlp/knownWords'
import {
  hashPlain, paragraphsFromTipTapJson,
} from '../../editor/paragraphs'
import { resolveIssuesAgainstPlain } from '../../gdocs/resolve'
import { formatSyncedAgo, gdocsUserMessage, refreshChapterFromGdoc } from '../../gdocs/sync'
import { googleDocEditUrl, googleDocPreviewUrl, parseGoogleDocUrl } from '../../gdocs/url'
import ExportMenu from '../../export/ExportMenu'
import SaveMenu from './SaveMenu'
import './editor.css'

const PASTE_ID = '__paste__'
const GDOC_WINDOW = 'fabula-gdoc'
const TYPE_ORDER: EditorIssueType[] = [
  'grammar', 'spelling', 'punctuation', 'style', 'clarity', 'mechanical',
]
type Filter = 'all' | EditorIssueType
type GdocView = 'synced' | 'live'
type Mark = { start: number; end: number; issue: EditorIssue }

function chapterStatus(ch: Chapter): string {
  const review = ch.review
  if (!review) return 'not checked'
  const hash = hashPlain(chapterPlainText(ch))
  const visible = review.issues.filter((i) => !review.ignored.includes(i.id))
  if (hash !== review.hash) return 'changed since check'
  if (visible.length === 0) return 'clean'
  return `${visible.length} issue${visible.length === 1 ? '' : 's'}`
}

function splitParagraphs(text: string) {
  return text.split(/\n\s*\n/).map((t, index) => ({ index, text: t }))
}

function highlightParagraph(
  text: string,
  issues: EditorIssue[],
  activeId: string | null,
  onClick: (id: string) => void,
) {
  if (!issues.length) return text
  const marks: Mark[] = []
  for (const iss of issues) {
    const start = text.indexOf(iss.quote)
    if (start < 0) continue
    marks.push({ start, end: start + iss.quote.length, issue: iss })
  }
  marks.sort((a, b) => a.start - b.start || b.end - a.end)
  const picked: Mark[] = []
  let cursor = 0
  for (const m of marks) {
    if (m.start < cursor) continue
    picked.push(m)
    cursor = m.end
  }
  if (!picked.length) return text
  const nodes: ReactNode[] = []
  let i = 0
  for (const m of picked) {
    if (m.start > i) nodes.push(text.slice(i, m.start))
    nodes.push(
      <span
        key={m.issue.id}
        id={`hl-${m.issue.id}`}
        className={`ed-hl ${m.issue.type}${activeId === m.issue.id ? ' on' : ''}`}
        onClick={(e) => { e.stopPropagation(); onClick(m.issue.id) }}
      >
        {text.slice(m.start, m.end)}
      </span>,
    )
    i = m.end
  }
  if (i < text.length) nodes.push(text.slice(i))
  return nodes
}

function snippetDiff(quote: string, replacement: string) {
  if (replacement === quote) {
    return <span className="ed-diff"><del>{quote}</del></span>
  }
  return (
    <span className="ed-diff">
      <del>{quote}</del>
      <ins>{replacement}</ins>
    </span>
  )
}

export default function EditorScreen({ project }: { project: Project }) {
  const { entityId } = useParams()
  const navigate = useNavigate()
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const entities = useLiveQuery(() => listEntities(project.id), [project.id], [])
  const chapters = useLiveQuery(() => listChapters(project.id), [project.id])

  const isPaste = entityId === PASTE_ID
  const chapterList = chapters ?? []
  const chapter = !entityId || isPaste
    ? null
    : chapterList.find((c) => c.id === entityId) ?? null

  const [pasteText, setPasteText] = useState('')
  const [issues, setIssues] = useState<EditorIssue[]>([])
  const [ignored, setIgnored] = useState<string[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [gdocView, setGdocView] = useState<GdocView>('synced')
  const [forcePaste, setForcePaste] = useState(false)
  const [frameKey, setFrameKey] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const listRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  const gdocId = chapter
    ? chapter.googleDocId
      ?? (chapter.googleDocUrl ? extractGoogleDocId(chapter.googleDocUrl) : null)
    : null
  const gdocTabId = chapter
    ? chapter.googleDocTabId
      ?? (chapter.googleDocUrl ? parseGoogleDocUrl(chapter.googleDocUrl)?.tabId : undefined)
    : undefined
  const isGdoc = !!chapter && !!gdocId
  const gdocSource = isGdoc && !forcePaste
  const useGdocSynced = gdocSource && gdocView === 'synced'
  const useGdocLive = gdocSource && gdocView === 'live'
  const pasteMode = isPaste || (isGdoc && forcePaste)
  const canPersist = !!chapter && !pasteMode
  const gdocText = gdocSource && chapter ? chapterPlainText(chapter) : ''

  // Load review
  useEffect(() => {
    if (!chapter?.review) {
      setIssues([])
      setIgnored([])
      return
    }
    setIgnored(chapter.review.ignored)
    setIssues(chapter.review.issues)
  }, [chapter?.id, chapter?.review?.at, chapter?.review?.hash])

  // Reset gdoc state
  useEffect(() => {
    setForcePaste(false)
    setGdocView('synced')
    setToast(null)
  }, [chapter?.id])

  // Toast timeout
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 3500)
    return () => window.clearTimeout(t)
  }, [toast])

  const paras = useMemo(() => {
    if (pasteMode) return splitParagraphs(pasteText)
    if (gdocSource) return splitParagraphs(gdocText)
    if (!chapter) return []
    return paragraphsFromTipTapJson(chapter.content)
  }, [pasteMode, pasteText, gdocSource, gdocText, chapter])

  const resolved = useMemo(() => {
    if (!gdocSource || !gdocText) return null
    return resolveIssuesAgainstPlain(issues.filter((i) => !ignored.includes(i.id)), gdocText)
  }, [gdocSource, gdocText, issues, ignored])

  const fixedIds = useMemo(() => new Set(resolved?.fixedIds ?? []), [resolved])

  const openIssues = useMemo(
    () => issues.filter((i) => !ignored.includes(i.id) && !fixedIds.has(i.id)),
    [issues, ignored, fixedIds],
  )

  const fixedIssues = useMemo(
    () => issues.filter((i) => !ignored.includes(i.id) && fixedIds.has(i.id)),
    [issues, ignored, fixedIds],
  )

  const visibleIssues = useMemo(() => {
    return openIssues
      .filter((i) => filter === 'all' || i.type === filter)
      .map((i) => {
        if (!pasteMode && !gdocSource) {
          const stale = chapter ? !quoteStillPresent(chapter.content, i.p, i.quote) : false
          return { ...i, stale }
        }
        if (paras[i.p]?.text.includes(i.quote)) return { ...i, stale: false }
        const moved = gdocSource ? paras.findIndex((p) => p.text.includes(i.quote)) : -1
        if (moved >= 0) return { ...i, p: moved, stale: false }
        return { ...i, stale: true }
      })
  }, [openIssues, filter, chapter, pasteMode, gdocSource, paras])

  const visibleFixed = useMemo(
    () => fixedIssues.filter((i) => filter === 'all' || i.type === filter),
    [fixedIssues, filter],
  )

  const counts = useMemo(() => {
    const c: Partial<Record<EditorIssueType | 'all', number>> = { all: 0 }
    for (const i of openIssues) {
      c.all = (c.all ?? 0) + 1
      c[i.type] = (c[i.type] ?? 0) + 1
    }
    return c
  }, [openIssues])

  const summary = useMemo(() => {
    const total = counts.all ?? 0
    if (total === 0 && fixedIssues.length === 0) return 'No suggestions'
    const parts = [`${total} suggestion${total === 1 ? '' : 's'}`]
    for (const t of TYPE_ORDER) {
      if (counts[t]) parts.push(`${counts[t]} ${t}`)
    }
    if (fixedIssues.length) parts.push(`${fixedIssues.length} fixed`)
    return parts.join(' · ')
  }, [counts, fixedIssues.length])

  const selectIssue = (id: string) => {
    setActiveId(id)
    document.getElementById(`hl-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    listRefs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const persistReview = async (nextIssues: EditorIssue[], nextIgnored: string[]) => {
    if (!chapter || !canPersist) return
    await updateChapter(chapter.id, {
      review: {
        hash: hashPlain(chapterPlainText(chapter)),
        at: Date.now(),
        issues: nextIssues,
        ignored: nextIgnored,
      },
    })
  }

  const copyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setToast(message)
    } catch {
      setToast('Copy failed')
    }
  }

  const findInDocs = async (iss: EditorIssue) => {
    if (!gdocId) return
    window.open(googleDocEditUrl(gdocId, gdocTabId), GDOC_WINDOW)
    await copyText(iss.quote, 'Quote copied. Search it in Docs with Ctrl+F.')
  }

  const refreshFromDocs = async () => {
    if (!chapter || !gdocSource) return
    setSyncing(true)
    setError(null)
    try {
      const text = await refreshChapterFromGdoc(chapter)
      const open = issues.filter((i) => !ignored.includes(i.id) && !fixedIds.has(i.id))
      const after = resolveIssuesAgainstPlain(open, text)
      const newlyFixed = open.length - after.remaining.length
      setFrameKey((k) => k + 1)
      setToast(newlyFixed > 0
        ? `Refreshed. ${newlyFixed} fixed in Docs ✓`
        : 'Refreshed from Google Docs')
    } catch (err) {
      setError(gdocsUserMessage(err))
    } finally {
      setSyncing(false)
    }
  }

  const knownWords = useMemo(
    () => buildKnownWords({
      characters,
      entities,
      dictionary: project.dictionary,
    }),
    [characters, entities, project.dictionary],
  )

  const addToDictionary = async (word: string) => {
    const w = word.trim()
    if (!w) return
    const prev = project.dictionary ?? []
    if (prev.some((x) => x.toLowerCase() === w.toLowerCase())) return
    await updateProject(project.id, { dictionary: [...prev, w] })
    setIssues((list) => list.filter((i) => i.type !== 'spelling' || i.quote.toLowerCase() !== w.toLowerCase()))
    setToast(`Added “${w}” to dictionary`)
  }

  const runGrammar = async () => {
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setError(null)
    setProgress(null)
    try {
      const result = await checkGrammar({
        contentJson: chapter?.content ?? '{"type":"doc","content":[]}',
        pastedPlain: pasteMode ? pasteText : gdocSource ? gdocText : undefined,
        knownWords,
        signal: ctrl.signal,
        onProgress: (done, total) => setProgress(`${done} / ${total}`),
        onStatus: (msg) => setProgress(msg),
      })
      if (!result.ok) {
        setError(result.error)
        setProgress(null)
        if (result.issues.length) {
          setIssues(result.issues)
          setIgnored([])
        }
        return
      }
      setIssues(result.issues)
      setIgnored([])
      if (canPersist) {
        await persistReview(result.issues, [])
      }
      if (result.issues.length === 0) {
        setProgress('Local checks: clean')
      } else {
        setProgress(null)
      }
    } finally {
      setBusy(false)
    }
  }

  const acceptIssue = async (iss: EditorIssue & { stale?: boolean }) => {
    if (!chapter || pasteMode || gdocSource || iss.stale) return
    const applied = applyIssueToTipTapJson(chapter.content, iss.p, iss.quote, iss.replacement)
    if (!applied.ok) return
    const nextIssues = issues.filter((x) => x.id !== iss.id)
    await updateChapter(chapter.id, {
      content: applied.content,
      review: {
        hash: hashPlain(tipTapToPlain(applied.content)),
        at: Date.now(),
        issues: nextIssues,
        ignored,
      },
    })
    setIssues(nextIssues)
  }

  const ignoreIssue = async (iss: EditorIssue) => {
    const nextIgnored = [...ignored, iss.id]
    setIgnored(nextIgnored)
    if (canPersist) await persistReview(issues, nextIgnored)
  }

  const doneIssue = async (iss: EditorIssue) => {
    const nextIssues = issues.filter((x) => x.id !== iss.id)
    setIssues(nextIssues)
    if (canPersist) await persistReview(nextIssues, ignored)
    setToast('Marked done')
  }

  const acceptAllType = async (type: EditorIssueType) => {
    if (!chapter || pasteMode || gdocSource) return
    let content = chapter.content
    const remaining = [...issues]
    for (const iss of issues) {
      if (iss.type !== type || ignored.includes(iss.id)) continue
      const applied = applyIssueToTipTapJson(content, iss.p, iss.quote, iss.replacement)
      if (!applied.ok) continue
      content = applied.content
      const idx = remaining.findIndex((x) => x.id === iss.id)
      if (idx >= 0) remaining.splice(idx, 1)
    }
    await updateChapter(chapter.id, {
      content,
      review: {
        hash: hashPlain(tipTapToPlain(content)),
        at: Date.now(),
        issues: remaining,
        ignored,
      },
    })
    setIssues(remaining)
  }

  if (entityId && !isPaste && chapters && !chapter) {
    return <Navigate to={`/p/${project.id}/editor`} replace />
  }

  const checkText = pasteMode ? pasteText : gdocText
  const needsText = pasteMode || gdocSource
  const syncedAgo = chapter ? formatSyncedAgo(chapter.gdocSyncedAt) : null

  const renderParagraphs = (empty: string) => (
    <div className="ed-page">
      {paras.map((p) => {
        const paraIssues = visibleIssues.filter((i) => i.p === p.index && !i.stale)
        return (
          <p key={p.index} className="ed-para">
            {highlightParagraph(p.text, paraIssues, activeId, selectIssue)}
          </p>
        )
      })}
      {(paras.length === 0 || (needsText && !checkText.trim())) && <p className="hand">{empty}</p>}
    </div>
  )

  const cardRef = (id: string) => (el: HTMLDivElement | null) => {
    if (el) listRefs.current.set(id, el)
    else listRefs.current.delete(id)
  }

  return (
    <div className="ed">
      <aside className="ed-rail">
        <h2 className="section-label">Chapters</h2>
        <ul className="ed-list">
          {chapterList.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={`ed-item ${chapter?.id === c.id ? 'on' : ''}`}
                onClick={() => navigate(`/p/${project.id}/editor/${c.id}`)}
              >
                <strong>{c.title || 'Untitled'}</strong>
                <span className="ed-item-meta">{chapterStatus(c)}</span>
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className={`ed-item ${isPaste ? 'on' : ''}`}
              onClick={() => navigate(`/p/${project.id}/editor/${PASTE_ID}`)}
            >
              <strong>Paste text</strong>
              <span className="ed-item-meta">check only</span>
            </button>
          </li>
        </ul>
      </aside>

      <div className="ed-main">
        {!entityId ? (
          <div className="coming" style={{ padding: '2rem' }}>
            <h2>Editor</h2>
            <p className="hand">Pick a chapter, or paste text to check.</p>
          </div>
        ) : (
          <>
            <h2 className="section-label" style={{ margin: '0 0 0.5rem' }}>Grammar & style</h2>

            <div className="ed-toolbar">
              <span className="ed-hint">Local spelling and grammar (offline).</span>
              <button
                type="button"
                className="btn primary"
                disabled={busy || (!chapter && !isPaste) || (needsText && !checkText.trim())}
                onClick={() => void runGrammar()}
              >
                {busy ? 'Checking…' : pasteMode ? 'Check text' : 'Check chapter'}
              </button>
              {!isPaste && (
                <>
                  <ExportMenu project={project} chapter={chapter} chapters={chapterList} />
                  <SaveMenu project={project} chapter={chapter} chapters={chapterList} />
                </>
              )}
              {busy && (
                <button type="button" className="btn" onClick={() => abortRef.current?.abort()}>
                  Cancel
                </button>
              )}
              {progress && <span className="ed-progress">{progress}</span>}
              {error && <span className="ed-hint" style={{ color: '#9e3b2a' }}>{error}</span>}
              {isGdoc && (
                <div className="ed-gdoc-bar">
                  {gdocSource && (
                    <>
                      <button
                        type="button"
                        className="btn"
                        disabled={syncing}
                        onClick={() => void refreshFromDocs()}
                      >
                        {syncing ? 'Refreshing…' : 'Refresh from Google Docs'}
                      </button>
                      <div className="ed-view-toggle" role="group" aria-label="Chapter view">
                        <button
                          type="button"
                          className={`btn ${gdocView === 'synced' ? 'on' : ''}`}
                          onClick={() => setGdocView('synced')}
                        >
                          Synced text
                        </button>
                        <button
                          type="button"
                          className={`btn ${gdocView === 'live' ? 'on' : ''}`}
                          onClick={() => setGdocView('live')}
                        >
                          Live Doc
                        </button>
                      </div>
                      {syncedAgo && <span className="ed-progress">{syncedAgo}</span>}
                      {chapter?.googleDocTabMissing && (
                        <span className="ed-hint" style={{ color: '#9e3b2a' }}>
                          Tab missing in Google Doc
                        </span>
                      )}
                    </>
                  )}
                  <button type="button" className="btn" onClick={() => setForcePaste((v) => !v)}>
                    {forcePaste ? 'Use Google Doc' : 'Paste text instead'}
                  </button>
                  {toast && <span className="ed-progress" role="status">{toast}</span>}
                </div>
              )}
            </div>

            <div className="ed-body">
              <div className="ed-read">
                {pasteMode ? (
                  <>
                    <textarea
                      className="ed-paste"
                      value={pasteText}
                      placeholder="Paste text here…"
                      onChange={(e) => setPasteText(e.target.value)}
                    />
                    {issues.length > 0 && (
                      <div style={{ marginTop: 16 }}>{renderParagraphs('')}</div>
                    )}
                  </>
                ) : useGdocLive && gdocId ? (
                  <iframe
                    key={frameKey}
                    className="ed-gdoc-frame"
                    title={chapter?.title || 'Google Doc'}
                    src={googleDocPreviewUrl(gdocId, gdocTabId)}
                  />
                ) : useGdocSynced ? (
                  renderParagraphs('Not synced yet. Refresh from Google Docs.')
                ) : (
                  renderParagraphs('Empty chapter.')
                )}
              </div>

              <aside className="ed-side">
                <div className="ed-summary" role="status">{summary}</div>
                <div className="ed-filters">
                  {(['all', ...TYPE_ORDER] as Filter[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`btn ${filter === t ? 'on' : ''}`}
                      onClick={() => setFilter(t)}
                    >
                      {t}{counts[t] ? ` (${counts[t]})` : ''}
                    </button>
                  ))}
                </div>
                {filter !== 'all' && filter !== 'mechanical' && !pasteMode && !gdocSource && (
                  <button type="button" className="btn" onClick={() => void acceptAllType(filter)}>
                    Accept all {filter}
                  </button>
                )}
                {visibleIssues.length === 0 && visibleFixed.length === 0 && (
                  <p className="hand" style={{ fontSize: '0.85rem' }}>No issues in this filter.</p>
                )}
                {visibleIssues.map((iss) => (
                  <div
                    key={iss.id}
                    role="button"
                    tabIndex={0}
                    ref={cardRef(iss.id)}
                    className={`ed-issue${activeId === iss.id ? ' on' : ''}${iss.stale ? ' stale' : ''}`}
                    onClick={() => selectIssue(iss.id)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        selectIssue(iss.id)
                      }
                    }}
                  >
                    <span className="ed-issue-type">{iss.type}{iss.stale ? ' · stale' : ''}</span>
                    <span className="ed-hint">{iss.why}</span>
                    {snippetDiff(iss.quote, iss.stale ? iss.quote : iss.replacement)}
                    <span className="ed-issue-actions">
                      {gdocSource ? (
                        <>
                          <button
                            type="button"
                            className="btn"
                            onClick={(e) => { e.stopPropagation(); void copyText(iss.replacement, 'Fix copied') }}
                          >
                            Copy fix
                          </button>
                          <button
                            type="button"
                            className="btn"
                            onClick={(e) => { e.stopPropagation(); void findInDocs(iss) }}
                          >
                            Find in Docs
                          </button>
                          <button
                            type="button"
                            className="btn"
                            onClick={(e) => { e.stopPropagation(); void doneIssue(iss) }}
                          >
                            Done
                          </button>
                        </>
                      ) : !pasteMode && (
                        <button
                          type="button"
                          className="btn"
                          disabled={!!iss.stale}
                          onClick={(e) => { e.stopPropagation(); void acceptIssue(iss) }}
                        >
                          Accept
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn"
                        onClick={(e) => { e.stopPropagation(); void ignoreIssue(iss) }}
                      >
                        Ignore
                      </button>
                      {iss.type === 'spelling' && (
                        <button
                          type="button"
                          className="btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            void addToDictionary(iss.quote).then(() => void ignoreIssue(iss))
                          }}
                        >
                          Add to dictionary
                        </button>
                      )}
                    </span>
                  </div>
                ))}
                {visibleFixed.map((iss) => (
                  <div key={iss.id} className="ed-issue fixed">
                    <span className="ed-issue-type">{iss.type}</span>
                    <span className="ed-hint">Fixed in Docs ✓</span>
                    {snippetDiff(iss.quote, iss.replacement)}
                  </div>
                ))}
              </aside>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
