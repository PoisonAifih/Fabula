import { useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { listChapters } from '../../db/chapters'
import { listCharacters } from '../../db/characters'
import { listEntities } from '../../db/entities'
import { getNoteItem, listNotes } from '../../db/notes'
import { belongsLabel, filterNotes, noteLabel, type NoteItem } from '../../db/noteView'
import { createReference } from '../../db/references'
import { listEvents } from '../../db/timelines'
import type { Chapter, Project } from '../../db/schema'
import { isPlaceholder } from '../../lib/checks'
import AddNoteForm from './AddNoteForm'
import { clippingStyleFor } from './clipping'
import Favicon from './Favicon'
import type { LinkOption } from './LinkedPicker'
import NoteEditor from './NoteEditor'
import './references.css'

function hostOf(url: string) {
  try { return new URL(url).hostname } catch { return url }
}

export default function ReferencesScreen({ project }: { project: Project }) {
  const { entityId: noteId } = useParams()
  const navigate = useNavigate()
  const loaded = useLiveQuery(() => listNotes(project.id), [project.id])
  const loadedChapters = useLiveQuery(() => listChapters(project.id), [project.id])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const entities = useLiveQuery(() => listEntities(project.id), [project.id], [])
  const routed = useLiveQuery(async () => ({
    id: noteId,
    item: noteId ? await getNoteItem(project.id, noteId) : null,
  }), [project.id, noteId])

  const [q, setQ] = useState('')
  const [tag, setTag] = useState('')
  const [linked, setLinked] = useState('')
  const [scope, setScope] = useState('')
  const [adding, setAdding] = useState(false)

  const notes = useMemo(() => loaded ?? [], [loaded])
  // Until chapters are read, no note may be called "Deleted chapter".
  const chapters: Chapter[] = loadedChapters ?? []
  const whereOf = (n: NoteItem) => (loadedChapters ? belongsLabel(n.chapterId, chapters) : '')

  const routedReady = routed !== undefined && routed.id === noteId
  const selected = !noteId
    ? null
    : ((routedReady ? routed.item : null) ?? notes.find((n) => n.id === noteId) ?? null)

  const allTags = useMemo(
    () => [...new Set(notes.flatMap((n) => n.tags))].sort((a, b) => a.localeCompare(b)),
    [notes],
  )

  const options = useMemo<LinkOption[]>(() => [
    ...characters.map((c) => ({
      id: c.id,
      label: c.name + (isPlaceholder(c) ? ' (placeholder)' : ''),
      kind: 'character',
      last: !!c.placeholder,
    })),
    ...events.map((e) => ({ id: e.id, label: e.title, kind: 'event', last: false })),
    ...entities.map((e) => ({
      id: e.id, label: e.name, kind: e.kind === 'note' ? 'card' : e.kind, last: false,
    })),
  ].sort((a, b) => Number(a.last) - Number(b.last) || a.label.localeCompare(b.label)),
  [characters, events, entities])

  const filtered = useMemo(
    () => filterNotes(notes, { q, tag, linked, scope }),
    [notes, q, tag, linked, scope],
  )

  if (routedReady && noteId && routed.item === null) {
    return <Navigate to={`/p/${project.id}/references`} replace />
  }

  const emptyHint = notes.length === 0 ? 'No notes yet.' : 'No notes match.'

  return (
    <div className="refs">
      <aside className="refs-rail">
        <div className="refs-rail-head">
          <h2 className="section-label"><em>✉</em> Notes</h2>
          <button type="button" className="btn" onClick={() => setAdding(true)}>+ Add note</button>
        </div>
        <div className="refs-filters">
          <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Belongs to" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">All notes</option>
            <option value="story">Whole story</option>
            {chapters.map((c) => <option key={c.id} value={c.id}>{c.title || 'Untitled chapter'}</option>)}
          </select>
          <select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">All tags</option>
            {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Characters, events and places" value={linked} onChange={(e) => setLinked(e.target.value)}>
            <option value="">Anything attached</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>Char: {c.name}</option>
            ))}
            {events.map((e) => (
              <option key={e.id} value={e.id}>Event: {e.title}</option>
            ))}
            {entities.map((e) => (
              <option key={e.id} value={e.id}>{e.kind === 'note' ? 'card' : e.kind}: {e.name}</option>
            ))}
          </select>
        </div>
        {filtered.length === 0 ? (
          <p className="hand empty-hint">{emptyHint}</p>
        ) : (
          <ul className="refs-list">
            {filtered.map((n) => (
              <li key={n.id}>
                <Link
                  to={`/p/${project.id}/references/${n.id}`}
                  className={`refs-item ${n.id === noteId ? 'on' : ''}`}
                  title={n.url || noteLabel(n)}
                >
                  <span className="refs-item-title">{noteLabel(n)}</span>
                  <span className="refs-item-meta">
                    {[whereOf(n), n.url && hostOf(n.url)].filter(Boolean).join(' · ')}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="refs-main">
        {selected ? (
          <NoteEditor
            key={selected.id}
            item={selected}
            chapters={chapters}
            options={options}
            onDeleted={() => navigate(`/p/${project.id}/references`)}
          />
        ) : (
          <div className="refs-scrapbook">
            {filtered.length === 0 ? (
              <div className="coming">
                <h2>Notes</h2>
                <p className="hand">
                  {notes.length === 0 ? 'Write your first note.' : emptyHint}
                </p>
              </div>
            ) : filtered.map((n) => {
              const clip = clippingStyleFor(n.id)
              return (
                <Link
                  key={n.id}
                  to={`/p/${project.id}/references/${n.id}`}
                  className={`ref-card fastener-${clip.fastener}`}
                  title={n.url || noteLabel(n)}
                  style={{
                    ['--tilt' as string]: String(clip.tilt),
                    ['--fastener-angle' as string]: `${clip.fastenerAngle}deg`,
                  }}
                >
                  <span className={`ref-fastener ref-fastener-${clip.fastener}`} aria-hidden="true" />
                  <div className="ref-card-drop">
                    <div
                      className={`ref-card-paper tone-${clip.tone}`}
                      style={{ clipPath: clip.clipPath }}
                    >
                      <div className="ref-where">{whereOf(n)}</div>
                      {(n.title || n.url || !n.body) && (
                        <div className="ref-card-head">
                          {n.url && <Favicon key={n.url} url={n.url} />}
                          <div className="ref-card-meta">
                            <strong className="ref-card-title">{noteLabel(n)}</strong>
                            {n.url && <div className="domain" title={n.url}>{hostOf(n.url)}</div>}
                          </div>
                        </div>
                      )}
                      {n.body && <p className="ref-note">{n.body}</p>}
                      {n.tags.length > 0 && (
                        <div className="ref-tags">
                          {n.tags.map((t) => <span key={t} className="ref-tag">{t}</span>)}
                        </div>
                      )}
                      {n.linkedIds.length > 0 && (
                        <div className="ref-links">
                          {n.linkedIds.map((id) => {
                            const hit = options.find((o) => o.id === id)
                            return hit
                              ? <span key={id} className="ref-chip">{hit.label}</span>
                              : null
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>

      {adding && (
        <AddNoteForm
          chapters={chapters}
          options={options}
          defaultChapterId={scope === 'story' ? '' : scope}
          onCancel={() => setAdding(false)}
          onSubmit={async (input) => {
            const r = await createReference(project.id, input)
            setAdding(false)
            navigate(`/p/${project.id}/references/${r.id}`)
          }}
        />
      )}
    </div>
  )
}
