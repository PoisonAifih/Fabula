import { Link, NavLink, Navigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, projectCounts, updateProject } from '../db/db'
import type { Project } from '../db/schema'
import './ProjectShell.css'

const TABS = [
  { id: 'overview', label: 'Overview', glyph: '✦', phase: 0 },
  { id: 'characters', label: 'Characters', glyph: '☉', phase: 1 },
  { id: 'trees', label: 'Family Trees', glyph: '⚘', phase: 1 },
  { id: 'timelines', label: 'Timelines', glyph: '⧗', phase: 2 },
  { id: 'map', label: 'Universe Map', glyph: '✧', phase: 3 },
  { id: 'references', label: 'References', glyph: '✉', phase: 4 },
  { id: 'manuscript', label: 'Manuscript', glyph: '✎', phase: 4 },
  { id: 'archivist', label: 'Archivist', glyph: '⚜', phase: 5 },
] as const

export default function ProjectShell() {
  const { projectId = '', tab = 'overview' } = useParams()
  const project = useLiveQuery(() => db.projects.get(projectId), [projectId], null)

  if (project === null) return null // loading
  if (!project || project.deletedAt) return <Navigate to="/" replace />

  const current = TABS.find((t) => t.id === tab)
  if (!current) return <Navigate to={`/p/${projectId}/overview`} replace />

  return (
    <div className="shell">
      <header className="shell-head">
        <Link to="/" className="back" title="Back to shelf">‹ Shelf</Link>
        <h1>{project.title}</h1>
      </header>

      <nav className="tabs" aria-label="Story sections">
        {TABS.map((t) => (
          <NavLink key={t.id} to={`/p/${projectId}/${t.id}`} className={({ isActive }) => `tab ${isActive ? 'on' : ''}`}>
            <span className="tab-glyph" aria-hidden>{t.glyph}</span>
            {t.label}
          </NavLink>
        ))}
      </nav>

      <article className="journal">
        <div className="page">
          {current.id === 'overview' ? <Overview project={project} /> : <ComingSoon label={current.label} phase={current.phase} />}
        </div>
      </article>
    </div>
  )
}

function Overview({ project }: { project: Project }) {
  const counts = useLiveQuery(() => projectCounts(project.id), [project.id])
  const stats: [string, number | undefined][] = [
    ['Characters', counts?.characters],
    ['Family trees', counts?.trees],
    ['Timelines', counts?.timelines],
    ['Events', counts?.events],
    ['Map boards', counts?.boards],
    ['References', counts?.references],
    ['Chapters', counts?.chapters],
    ['Open warnings', counts?.alerts],
  ]

  return (
    <div className="overview">
      <section>
        <h2 className="section-label"><em>01</em> Title page</h2>
        <div className="title-fields">
          <label className="field">
            <span>Title</span>
            <input defaultValue={project.title} onBlur={(e) => e.target.value.trim() && updateProject(project.id, { title: e.target.value.trim() })} />
          </label>
          <label className="field">
            <span>Subtitle</span>
            <input defaultValue={project.subtitle ?? ''} onBlur={(e) => updateProject(project.id, { subtitle: e.target.value.trim() || undefined })} />
          </label>
          <label className="field">
            <span>Anchor event (year 0)</span>
            <input defaultValue={project.anchorLabel} onBlur={(e) => updateProject(project.id, { anchorLabel: e.target.value.trim() || 'Year 0' })} />
          </label>
          <label className="field">
            <span>Story's present (years after anchor)</span>
            <input
              type="number"
              defaultValue={project.presentTime}
              onBlur={(e) => updateProject(project.id, { presentTime: Number(e.target.value) || 0 })}
            />
          </label>
        </div>
      </section>

      <section>
        <h2 className="section-label"><em>02</em> Ledger</h2>
        <dl className="ledger">
          {stats.map(([label, n]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{n ?? '–'}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}

function ComingSoon({ label, phase }: { label: string; phase: number }) {
  return (
    <div className="coming">
      <h2>{label}</h2>
      <p className="hand">These pages are still blank. Arriving in phase {phase}.</p>
    </div>
  )
}
