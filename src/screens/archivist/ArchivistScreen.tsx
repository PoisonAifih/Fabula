import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { listAlerts, setAlertStatus } from '../../db/alerts'
import { listChapters } from '../../db/chapters'
import { listCharacters, listRelations } from '../../db/characters'
import { updateProject } from '../../db/db'
import { listEntities } from '../../db/entities'
import { fromReference, noteLabel } from '../../db/noteView'
import { listReferences } from '../../db/references'
import { listEvents, listTimelines } from '../../db/timelines'
import type { ArchivistAlert, ID, Project } from '../../db/schema'
import { runRuleChecks } from '../../archivist/rules'
import './archivist.css'

function sourceHref(projectId: ID, id: ID, maps: {
  characters: Set<ID>
  events: Set<ID>
  chapters: Set<ID>
  entities: Set<ID>
  references: Set<ID>
  timelines: Set<ID>
}) {
  if (maps.characters.has(id)) return `/p/${projectId}/characters/${id}`
  if (maps.events.has(id)) return `/p/${projectId}/timelines/${id}`
  if (maps.chapters.has(id)) return `/p/${projectId}/manuscript/${id}`
  if (maps.references.has(id)) return `/p/${projectId}/references/${id}`
  if (maps.timelines.has(id)) return `/p/${projectId}/timelines`
  if (maps.entities.has(id)) return `/p/${projectId}/map`
  return null
}

function sourceLabel(id: ID, maps: {
  charNames: Map<ID, string>
  eventTitles: Map<ID, string>
  chapterTitles: Map<ID, string>
  entityNames: Map<ID, string>
  refTitles: Map<ID, string>
}) {
  return maps.charNames.get(id)
    ?? maps.eventTitles.get(id)
    ?? maps.chapterTitles.get(id)
    ?? maps.entityNames.get(id)
    ?? maps.refTitles.get(id)
    ?? id.slice(0, 8)
}

export default function ArchivistScreen({ project }: { project: Project }) {
  const alerts = useLiveQuery(() => listAlerts(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const relations = useLiveQuery(() => listRelations(project.id), [project.id], [])
  const timelines = useLiveQuery(() => listTimelines(project.id), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const entities = useLiveQuery(() => listEntities(project.id), [project.id], [])
  const chapters = useLiveQuery(() => listChapters(project.id), [project.id], [])
  const references = useLiveQuery(() => listReferences(project.id), [project.id], [])

  const [status, setStatus] = useState<'all' | ArchivistAlert['status']>('open')
  const [severity, setSeverity] = useState<'all' | ArchivistAlert['severity']>('all')
  const [notes, setNotes] = useState(project.archivistNotes ?? '')
  const [lastRun, setLastRun] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setNotes(project.archivistNotes ?? '')
  }, [project.archivistNotes])

  const maps = useMemo(() => ({
    characters: new Set(characters.map((c) => c.id)),
    events: new Set(events.map((e) => e.id)),
    chapters: new Set(chapters.map((c) => c.id)),
    entities: new Set(entities.map((e) => e.id)),
    references: new Set(references.map((r) => r.id)),
    timelines: new Set(timelines.map((t) => t.id)),
    charNames: new Map(characters.map((c) => [c.id, c.name])),
    eventTitles: new Map(events.map((e) => [e.id, e.title])),
    chapterTitles: new Map(chapters.map((c) => [c.id, c.title])),
    entityNames: new Map(entities.map((e) => [e.id, e.name])),
    refTitles: new Map(references.map((r) => [r.id, noteLabel(fromReference(r))])),
  }), [characters, events, chapters, entities, references, timelines])

  const filtered = useMemo(() => {
    return alerts
      .filter((a) => (status === 'all' ? true : a.status === status))
      .filter((a) => (severity === 'all' ? true : a.severity === severity))
      .filter((a) => (a.kind ?? 'rule') === 'rule')
      .sort((a, b) => {
        const rank = { critical: 0, warning: 1, info: 2 }
        const sr = rank[a.severity] - rank[b.severity]
        if (sr) return sr
        return b.updatedAt - a.updatedAt
      })
  }, [alerts, status, severity])

  const saveNotes = (value: string) => {
    setNotes(value)
    if (noteTimer.current) clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => {
      void updateProject(project.id, { archivistNotes: value.trim() || undefined })
    }, 600)
  }

  const runRules = async () => {
    setBusy(true)
    try {
      await runRuleChecks({ project, characters, relations, events })
      setLastRun(Date.now())
    } finally {
      setBusy(false)
    }
  }

  const askNote = (label: string) => {
    const v = window.prompt(`${label} (optional note)`, '')
    return v === null ? null : v
  }

  return (
    <div className="arch">
      <aside className="arch-rail">
        <h2 className="section-label">Filters</h2>
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="open">Open</option>
            <option value="all">All</option>
            <option value="intentional">Intentional</option>
            <option value="dismissed">Dismissed</option>
            <option value="fixed">Fixed</option>
          </select>
        </label>
        <label className="field">
          <span>Severity</span>
          <select value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)}>
            <option value="all">All</option>
            <option value="critical">Critical</option>
            <option value="warning">Warning</option>
            <option value="info">Info</option>
          </select>
        </label>
      </aside>

      <div className="arch-main">
        <div className="arch-head">
          <h2 className="section-label" style={{ margin: 0, flex: 1 }}>
            Continuity checks (rules)
          </h2>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void runRules()}>
            {busy ? 'Checking…' : 'Run rule checks'}
          </button>
          <span className="arch-meta">
            {lastRun ? `Last run ${new Date(lastRun).toLocaleString()}` : 'Not run yet'}
            {' · '}
            {alerts.filter((a) => a.status === 'open' && (a.kind ?? 'rule') === 'rule').length} open
          </span>
        </div>

        <p className="hand" style={{ margin: '8px 16px 0', fontSize: '0.82rem' }}>
          Offline checks for timelines, ages, and relation consistency.
        </p>

        <div className="arch-notes">
          <label className="field" style={{ margin: 0 }}>
            <span>Continuity notes</span>
            <textarea
              value={notes}
              placeholder="Canon facts and rulings…"
              onChange={(e) => saveNotes(e.target.value)}
            />
          </label>
        </div>

        <div className="arch-list">
          {filtered.length === 0 && (
            <p className="hand">No rule alerts for these filters.</p>
          )}

          {filtered.map((a) => (
            <article key={a.id} className="arch-card">
              <div className="arch-card-top">
                <span className={`arch-seal ${a.severity}`} title={a.severity} aria-hidden />
                <div>
                  <h3>{a.title}</h3>
                  <p className="detail">{a.detail}</p>
                </div>
              </div>
              {a.fix && <p className="arch-fix">Suggested fix: {a.fix}</p>}
              {a.note && <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>Note: {a.note}</p>}
              <div className="arch-chips">
                <span className="arch-chip">{a.kind ?? 'rule'}</span>
                <span className="arch-chip">{a.status}</span>
                {a.sourceIds.map((id) => {
                  const href = sourceHref(project.id, id, maps)
                  const label = sourceLabel(id, maps)
                  return href ? (
                    <Link key={id} className="arch-chip" to={href}>{label}</Link>
                  ) : (
                    <span key={id} className="arch-chip">{label}</span>
                  )
                })}
              </div>
              <div className="arch-actions">
                {a.status === 'open' && (
                  <>
                    <button type="button" className="btn" onClick={() => void setAlertStatus(a.id, 'fixed')}>
                      Mark fixed
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        const n = askNote('Mark intentional')
                        if (n === null) return
                        void setAlertStatus(a.id, 'intentional', n)
                      }}
                    >
                      Intentional
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        const n = askNote('Dismiss')
                        if (n === null) return
                        void setAlertStatus(a.id, 'dismissed', n)
                      }}
                    >
                      Dismiss
                    </button>
                  </>
                )}
                {a.status !== 'open' && (
                  <button type="button" className="btn" onClick={() => void setAlertStatus(a.id, 'open')}>
                    Reopen
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
