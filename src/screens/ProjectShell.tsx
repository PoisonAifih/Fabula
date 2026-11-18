import { Link, NavLink, Navigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, projectCounts, updateProject } from '../db/db'
import type { Project } from '../db/schema'
import YearInput from '../components/YearInput'
import CharactersScreen from './characters/CharactersScreen'
import TreesScreen from './trees/TreesScreen'
import TimelinesScreen from './timelines/TimelinesScreen'
import TimetablesScreen from './timetables/TimetablesScreen'
import { useTheme } from '../theme/useTheme'
import './ProjectShell.css'

const TABS = [
  { id: 'overview', label: 'Overview', glyph: '✦', phase: 0 },
  { id: 'characters', label: 'Characters', glyph: '☉', phase: 1 },
  { id: 'trees', label: 'Family Trees', glyph: '⚘', phase: 1 },
  { id: 'timelines', label: 'Timelines', glyph: '⧗', phase: 2 },
  { id: 'timetables', label: 'Timetables', glyph: '▦', phase: 2 },
  { id: 'map', label: 'Universe Map', glyph: '✧', phase: 3 },
  { id: 'references', label: 'References', glyph: '✉', phase: 4 },
  { id: 'manuscript', label: 'Manuscript', glyph: '✎', phase: 4 },
  { id: 'archivist', label: 'Archivist', glyph: '⚜', phase: 5 },
] as const

export default function ProjectShell() {
  const { theme, toggle } = useTheme()
  const { projectId = '', tab = 'overview' } = useParams()
  const project = useLiveQuery(() => db.projects.get(projectId), [projectId], null)

  if (project === null) return null // loading
  if (!project || project.deletedAt) return <Navigate to="/" replace />

  const current = TABS.find((t) => t.id === tab)
  if (!current) return <Navigate to={`/p/${projectId}/overview`} replace />

  return (
    <div className="shell">
      <aside className="shelf-rail">
        <Link to="/" className="rail-brand" title="Back to the library">
          <img src="./mark.png" alt="" className="rail-mark" />
        </Link>
        <Link to="/" className="back" title="Back to the library">‹ Library</Link>
        <h1 className="rail-title" title={project.title}>{project.title}</h1>
        {project.subtitle && <p className="rail-sub">{project.subtitle}</p>}

        <nav className="bookmarks" aria-label="Story sections">
          {TABS.map((t) => (
            <NavLink
              key={t.id}
              to={`/p/${projectId}/${t.id}`}
              className={() => `bookmark ${current.id === t.id ? 'on' : ''}`}
              end={t.id !== 'characters' && t.id !== 'trees' && t.id !== 'timelines' && t.id !== 'timetables'}
            >
              <span className="bookmark-glyph" aria-hidden>{t.glyph}</span>
              <span className="bookmark-label">{t.label}</span>
            </NavLink>
          ))}
        </nav>

        <button className="rail-theme btn" onClick={toggle} title="Switch theme">
          {theme === 'dark' ? 'Parchment theme' : 'Leather theme'}
        </button>
      </aside>

      <main className="workspace page">
        {current.id === 'overview' ? (
          <Overview project={project} />
        ) : current.id === 'characters' ? (
          <CharactersScreen project={project} />
        ) : current.id === 'trees' ? (
          <TreesScreen project={project} />
        ) : current.id === 'timelines' ? (
          <TimelinesScreen project={project} />
        ) : current.id === 'timetables' ? (
          <TimetablesScreen project={project} />
        ) : (
          <ComingSoon label={current.label} phase={current.phase} />
        )}
      </main>
    </div>
  )
}

function Overview({ project }: { project: Project }) {
  const counts = useLiveQuery(() => projectCounts(project.id), [project.id])
  const stats: [string, number | undefined][] = [
    ['Family trees', counts?.trees],
    ['Timelines', counts?.timelines],
    ['Events', counts?.events],
    ['Timetables', counts?.timetables],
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
            <span>
              {project.calendarYear != null
                ? 'Story\'s present (calendar year)'
                : 'Story\'s present (years after anchor)'}
            </span>
            <YearInput
              key={`present-${project.calendarYear ?? 's'}-${project.eraBeforeLabel ?? ''}-${project.eraLabel ?? ''}`}
              value={project.presentTime}
              project={project}
              mode="year"
              onChange={(v) => updateProject(project.id, { presentTime: v ?? 0 })}
            />
          </label>
          <div className="field calendar-field">
            <span>Calendar</span>
            <div className="calendar-seg">
              <button
                type="button"
                className={project.calendarYear == null ? 'on' : ''}
                onClick={() => updateProject(project.id, {
                  calendarYear: undefined,
                  eraLabel: undefined,
                  eraBeforeLabel: undefined,
                  eraLabelMode: undefined,
                })}
              >
                Story years
              </button>
              <button
                type="button"
                className={project.calendarYear != null ? 'on' : ''}
                onClick={() => {
                  if (project.calendarYear != null) return
                  updateProject(project.id, { calendarYear: project.presentTime })
                }}
              >
                Calendar years
              </button>
            </div>
          </div>
          {project.calendarYear != null && (
            <EraSettings project={project} />
          )}
        </div>
      </section>

      <section>
        <h2 className="section-label"><em>02</em> Ledger</h2>
        <dl className="ledger">
          <div>
            <dt>Characters</dt>
            <dd>
              {counts?.characters ?? '–'}
              {(counts?.placeholders ?? 0) > 0 && (
                <span className="ledger-note"> + {counts!.placeholders} placeholders</span>
              )}
            </dd>
          </div>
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

type EraStyle = 'plain' | 'bce' | 'bc' | 'custom'

function detectEraStyle(project: Project): EraStyle {
  const before = project.eraBeforeLabel
  const after = project.eraLabel
  if (!before && !after) return 'plain'
  if (before === 'BCE' && after === 'CE') return 'bce'
  if (before === 'BC' && after === 'AD') return 'bc'
  return 'custom'
}

function EraSettings({ project }: { project: Project }) {
  const style = detectEraStyle(project)
  const onlyOld = (project.eraLabelMode ?? 'always') === 'auto'

  const setStyle = (next: EraStyle) => {
    if (next === 'plain') {
      updateProject(project.id, {
        eraLabel: undefined,
        eraBeforeLabel: undefined,
        eraLabelMode: undefined,
      })
      return
    }
    if (next === 'bce') {
      updateProject(project.id, {
        eraBeforeLabel: 'BCE',
        eraLabel: 'CE',
        eraLabelMode: 'auto',
      })
      return
    }
    if (next === 'bc') {
      updateProject(project.id, {
        eraBeforeLabel: 'BC',
        eraLabel: 'AD',
        eraLabelMode: 'auto',
      })
      return
    }
    updateProject(project.id, {
      eraBeforeLabel: project.eraBeforeLabel || 'BC',
      eraLabel: project.eraLabel || 'AD',
      eraLabelMode: project.eraLabelMode ?? 'always',
    })
  }

  return (
    <>
      <label className="field">
        <span>Year 0 ({project.anchorLabel || 'anchor'}) =</span>
        <input
          key={`cal-${project.calendarYear}`}
          type="number"
          defaultValue={project.calendarYear}
          onBlur={(e) => {
            const n = Number(e.target.value)
            if (!Number.isFinite(n)) return
            updateProject(project.id, { calendarYear: n })
          }}
        />
      </label>
      <label className="field">
        <span>Era style</span>
        <select
          value={style}
          onChange={(e) => setStyle(e.target.value as EraStyle)}
        >
          <option value="plain">Plain numbers (use minus)</option>
          <option value="bce">BCE / CE</option>
          <option value="bc">BC / AD</option>
          <option value="custom">Custom…</option>
        </select>
      </label>
      {style !== 'plain' && (
        <label className="field checkbox-field">
          <span>Only label old years</span>
          <input
            type="checkbox"
            checked={onlyOld}
            onChange={(e) => updateProject(project.id, {
              eraLabelMode: e.target.checked ? 'auto' : 'always',
            })}
          />
        </label>
      )}
      {style === 'custom' && (
        <>
          <label className="field">
            <span>Era label</span>
            <input
              key={`era-${project.eraLabel ?? ''}`}
              defaultValue={project.eraLabel ?? ''}
              placeholder="AD, CE, ABY…"
              onBlur={(e) => updateProject(project.id, {
                eraLabel: e.target.value.trim() || undefined,
              })}
            />
          </label>
          <label className="field">
            <span>Before-era label</span>
            <input
              key={`era-before-${project.eraBeforeLabel ?? ''}`}
              defaultValue={project.eraBeforeLabel ?? ''}
              placeholder="BC, BCE, BBY…"
              onBlur={(e) => updateProject(project.id, {
                eraBeforeLabel: e.target.value.trim() || undefined,
              })}
            />
          </label>
        </>
      )}
    </>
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
