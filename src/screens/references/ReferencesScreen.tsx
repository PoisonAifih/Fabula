import { useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { listCharacters } from '../../db/characters'
import { db } from '../../db/db'
import { listEntities } from '../../db/entities'
import {
  createReference, defaultTitleFromUrl, deleteReference, faviconUrl,
  listReferences, parseSafeHttpUrl, updateReference,
} from '../../db/references'
import { listEvents } from '../../db/timelines'
import type {
  Character, Entity, ID, Project, Reference, StoryEvent,
} from '../../db/schema'
import { isPlaceholder } from '../../lib/checks'
import { clippingStyleFor } from './clipping'
import './references.css'

function hostOf(url: string) {
  try { return new URL(url).hostname } catch { return url }
}

function Favicon({ url }: { url: string }) {
  const [broken, setBroken] = useState(false)
  const parsed = parseSafeHttpUrl(url)
  if (!parsed || broken) {
    return <span className="ref-favicon" aria-hidden><span className="glyph">✉</span></span>
  }
  return (
    <span className="ref-favicon" aria-hidden>
      <img src={faviconUrl(parsed)} alt="" onError={() => setBroken(true)} />
    </span>
  )
}

export default function ReferencesScreen({ project }: { project: Project }) {
  const { entityId: refId } = useParams()
  const navigate = useNavigate()
  const refs = useLiveQuery(() => listReferences(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const entities = useLiveQuery(() => listEntities(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!refId) return { id: null as ID | null, r: null as Reference | null }
    const r = await db.references.get(refId)
    return { id: refId, r: r && !r.deletedAt ? r : null }
  }, [refId])

  const [q, setQ] = useState('')
  const [tag, setTag] = useState('')
  const [linked, setLinked] = useState('')
  const [adding, setAdding] = useState(false)

  const routedReady = routed !== undefined && routed.id === (refId ?? null)
  const selected = !refId
    ? null
    : ((routedReady ? routed.r : null) ?? refs.find((r) => r.id === refId) ?? null)

  const allTags = useMemo(() => {
    const s = new Set<string>()
    for (const r of refs) for (const t of r.tags) s.add(t)
    return [...s].sort((a, b) => a.localeCompare(b))
  }, [refs])

  const labelById = useMemo(() => {
    const m = new Map<ID, { label: string; href: string }>()
    for (const c of characters) {
      m.set(c.id, { label: c.name, href: `/p/${project.id}/characters/${c.id}` })
    }
    for (const e of events) {
      m.set(e.id, { label: e.title, href: `/p/${project.id}/timelines/${e.id}` })
    }
    for (const e of entities) {
      m.set(e.id, { label: e.name, href: `/p/${project.id}/map` })
    }
    return m
  }, [characters, events, entities, project.id])

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase()
    return refs.filter((r) => {
      if (tag && !r.tags.includes(tag)) return false
      if (linked && !r.linkedIds.includes(linked)) return false
      if (!qq) return true
      return (
        r.title.toLowerCase().includes(qq)
        || r.note.toLowerCase().includes(qq)
        || r.url.toLowerCase().includes(qq)
        || r.tags.some((t) => t.toLowerCase().includes(qq))
      )
    })
  }, [refs, q, tag, linked])

  if (routedReady && refId && routed.r === null) {
    return <Navigate to={`/p/${project.id}/references`} replace />
  }

  return (
    <div className="refs">
      <aside className="refs-rail">
        <div className="refs-rail-head">
          <h2 className="section-label"><em>✉</em> References</h2>
          <button type="button" className="btn" onClick={() => setAdding(true)}>+ Add link</button>
        </div>
        <div className="refs-filters">
          <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">All tags</option>
            {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={linked} onChange={(e) => setLinked(e.target.value)}>
            <option value="">Any linked entity</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>Char: {c.name}</option>
            ))}
            {events.map((e) => (
              <option key={e.id} value={e.id}>Event: {e.title}</option>
            ))}
            {entities.map((e) => (
              <option key={e.id} value={e.id}>{e.kind}: {e.name}</option>
            ))}
          </select>
        </div>
        {filtered.length === 0 ? (
          <p className="hand empty-hint">No clippings yet.</p>
        ) : (
          <ul className="refs-list">
            {filtered.map((r) => (
              <li key={r.id}>
                <Link
                  to={`/p/${project.id}/references/${r.id}`}
                  className={`refs-item ${r.id === refId ? 'on' : ''}`}
                  title={r.url}
                >
                  <span className="refs-item-title">{r.title}</span>
                  <span className="refs-item-meta">{hostOf(r.url)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="refs-main">
        {selected ? (
          <RefEditor
            key={selected.id}
            refRow={selected}
            characters={characters}
            events={events}
            entities={entities}
            labelById={labelById}
            onDeleted={() => navigate(`/p/${project.id}/references`)}
          />
        ) : (
          <div className="refs-scrapbook">
            {filtered.length === 0 ? (
              <div className="coming">
                <h2>References</h2>
                <p className="hand">Paste a URL to pin a clipping.</p>
              </div>
            ) : filtered.map((r) => {
              const clip = clippingStyleFor(r.id)
              return (
                <Link
                  key={r.id}
                  to={`/p/${project.id}/references/${r.id}`}
                  className={`ref-card ${r.id === refId ? 'on' : ''} fastener-${clip.fastener}`}
                  title={r.url}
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
                      <div className="ref-card-head">
                        <Favicon url={r.url} />
                        <div className="ref-card-meta">
                          <strong className="ref-card-title" title={r.url}>{r.title}</strong>
                          <div className="domain" title={r.url}>{hostOf(r.url)}</div>
                        </div>
                      </div>
                      {r.note && <p className="ref-note">{r.note}</p>}
                      {r.tags.length > 0 && (
                        <div className="ref-tags">
                          {r.tags.map((t) => <span key={t} className="ref-tag">{t}</span>)}
                        </div>
                      )}
                      {r.linkedIds.length > 0 && (
                        <div className="ref-links">
                          {r.linkedIds.map((id) => {
                            const hit = labelById.get(id)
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
        <AddRefForm
          onCancel={() => setAdding(false)}
          onSubmit={async (url) => {
            const r = await createReference(project.id, { url })
            setAdding(false)
            navigate(`/p/${project.id}/references/${r.id}`)
          }}
        />
      )}
    </div>
  )
}

function RefEditor({
  refRow, characters, events, entities, labelById, onDeleted,
}: {
  refRow: Reference
  characters: Character[]
  events: StoryEvent[]
  entities: Entity[]
  labelById: Map<ID, { label: string; href: string }>
  onDeleted: () => void
}) {
  const [title, setTitle] = useState(refRow.title)
  const [url, setUrl] = useState(refRow.url)
  const [note, setNote] = useState(refRow.note)
  const [tagsText, setTagsText] = useState(refRow.tags.join(', '))
  const [linkedIds, setLinkedIds] = useState<ID[]>(refRow.linkedIds)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [pickQ, setPickQ] = useState('')

  const persist = async (patch?: Partial<Reference>) => {
    try {
      await updateReference(refRow.id, {
        title: title.trim() || defaultTitleFromUrl(parseSafeHttpUrl(url) ?? new URL(refRow.url)),
        url,
        note,
        tags: tagsText.split(',').map((s) => s.trim()).filter(Boolean),
        linkedIds,
        ...patch,
      })
      setUrlError(null)
    } catch (e) {
      setUrlError(e instanceof Error ? e.message : 'Invalid URL')
    }
  }

  const picks = useMemo(() => {
    const qq = pickQ.trim().toLowerCase()
    const rows: { id: ID; label: string; kind: string }[] = [
      ...characters.map((c) => ({
        id: c.id,
        label: c.name + (isPlaceholder(c) ? ' (placeholder)' : ''),
        kind: 'character',
        ph: !!c.placeholder,
      })),
      ...events.map((e) => ({ id: e.id, label: e.title, kind: 'event', ph: false })),
      ...entities.map((e) => ({ id: e.id, label: e.name, kind: e.kind, ph: false })),
    ]
    rows.sort((a, b) => Number((a as { ph?: boolean }).ph) - Number((b as { ph?: boolean }).ph)
      || a.label.localeCompare(b.label))
    return rows.filter((r) => !qq || r.label.toLowerCase().includes(qq) || r.kind.includes(qq))
  }, [characters, events, entities, pickQ])

  const safe = parseSafeHttpUrl(refRow.url)

  return (
    <div className="ref-editor">
      <div className="ref-editor-head">
        <h2 className="section-label"><em>✉</em> Clipping</h2>
        <button
          type="button"
          className="btn danger-ghost"
          onClick={async () => {
            if (!confirm(`Delete reference "${refRow.title}"?`)) return
            await deleteReference(refRow.id)
            onDeleted()
          }}
        >
          Delete
        </button>
      </div>

      <div className="ref-card-head">
        <Favicon url={refRow.url} />
        {safe && (
          <a className="ref-open" href={safe.toString()} target="_blank" rel="noopener noreferrer">
            Open link ↗
          </a>
        )}
      </div>

      <label className="field">
        <span>Title</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void persist()}
        />
      </label>
      <label className="field">
        <span>URL</span>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={() => void persist()}
        />
        {urlError && <p className="tl-range-error" role="alert">{urlError}</p>}
      </label>
      <label className="field">
        <span>Note</span>
        <textarea
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => void persist()}
        />
      </label>
      <label className="field">
        <span>Tags (comma separated)</span>
        <input
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
          onBlur={() => void persist()}
        />
      </label>

      <div className="field">
        <span>Linked</span>
        <div className="ref-links" style={{ marginTop: 6 }}>
          {linkedIds.map((id) => {
            const hit = labelById.get(id)
            return (
              <button
                key={id}
                type="button"
                className="ref-chip"
                onClick={() => {
                  const next = linkedIds.filter((x) => x !== id)
                  setLinkedIds(next)
                  void updateReference(refRow.id, { linkedIds: next })
                }}
              >
                {hit?.label ?? id} ×
              </button>
            )
          })}
        </div>
        <input
          placeholder="Add character / event / place…"
          value={pickQ}
          onChange={(e) => setPickQ(e.target.value)}
          style={{ marginTop: 8 }}
        />
        <ul className="ref-link-pick">
          {picks.filter((p) => !linkedIds.includes(p.id)).slice(0, 12).map((p) => (
            <li key={p.id}>
              <span className="grow">{p.kind}: {p.label}</span>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const next = [...linkedIds, p.id]
                  setLinkedIds(next)
                  void updateReference(refRow.id, { linkedIds: next })
                }}
              >
                Link
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function AddRefForm({
  onCancel, onSubmit,
}: {
  onCancel: () => void
  onSubmit: (url: string) => void | Promise<void>
}) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="map-veil" onClick={onCancel}>
      <form
        className="parchment-card map-veil-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!parseSafeHttpUrl(url)) {
            setError('Only http(s) URLs are allowed')
            return
          }
          setBusy(true)
          try {
            await onSubmit(url)
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save')
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="map-veil-head">
          <h2>Add reference</h2>
          <button type="button" className="btn" onClick={onCancel}>Close</button>
        </div>
        <label className="field">
          <span>Paste URL</span>
          <input
            autoFocus
            value={url}
            placeholder="https://…"
            onChange={(e) => { setUrl(e.target.value); setError(null) }}
          />
        </label>
        {error && <p className="tl-range-error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={!url.trim() || busy}>
          Pin clipping
        </button>
      </form>
    </div>
  )
}
