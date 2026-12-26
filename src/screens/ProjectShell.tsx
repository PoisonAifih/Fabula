import AccountChip from '../components/AccountChip'
import { Link, NavLink, Navigate, useLocation, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, projectCounts, updateProject } from '../db/db'
import type { Project } from '../db/schema'
import YearInput from '../components/YearInput'
import SyncPill from '../components/SyncPill'
import CharactersScreen from './characters/CharactersScreen'
import TreesScreen from './trees/TreesScreen'
import TimelinesScreen from './timelines/TimelinesScreen'
import TimetablesScreen from './timetables/TimetablesScreen'
import MapScreen from './map/MapScreen'
import ReferencesScreen from './references/ReferencesScreen'
import ManuscriptScreen from './manuscript/ManuscriptScreen'
import ArchivistScreen from './archivist/ArchivistScreen'
import { listChapters, countChapterWords } from '../db/chapters'
import { listOpenAlerts } from '../db/alerts'
import {
  BackupError, backupFilename, downloadBackup, exportProject,
} from '../lib/backup'
import { settingsLinkState } from '../lib/navBack'
import { inPhoneApp } from '../lib/phoneApp'
import { useTheme } from '../theme/useTheme'
import './ProjectShell.css'

const TABS = [
  { id: 'overview', label: 'Overview', glyph: '✦', phase: 0 },
  { id: 'characters', label: 'Characters', glyph: '☉', phase: 1 },
  { id: 'trees', label: 'Family Trees', glyph: '⚘', phase: 1 },
  { id: 'timelines', label: 'Timelines', glyph: '⧗', phase: 2 },
  { id: 'timetables', label: 'Timetables', glyph: '▦', phase: 2 },
  { id: 'map', label: 'Universe Map', glyph: '✧', phase: 3 },
  { id: 'references', label: 'Notes', glyph: '✉', phase: 4 },
  { id: 'manuscript', label: 'Editor', glyph: '✎', phase: 4 },
  { id: 'archivist', label: 'Archivist', glyph: '⚜', phase: 5 },
] as const

export default function ProjectShell() {
  const { cycle, label: themeName, switchHint } = useTheme()
  const location = useLocation()
  const { projectId = '', tab = 'overview', entityId } = useParams()
  const project = useLiveQuery(() => db.projects.get(projectId), [projectId], null)
  const openAlerts = useLiveQuery(() => listOpenAlerts(projectId), [projectId], [])

  if (project === null) return null // loading
  if (!project || project.deletedAt) return <Navigate to="/" replace />

  if (tab === 'editor') {
    const to = entityId
      ? `/p/${projectId}/manuscript/${entityId}`
      : `/p/${projectId}/manuscript`
    return <Navigate to={to} replace />
  }

  const current = TABS.find((t) => t.id === tab)
  if (!current) return <Navigate to={`/p/${projectId}/overview`} replace />

  return (
    <div className="shell">
      <aside className="shelf-rail">
        <div className="rail-account"><AccountChip /></div>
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
              end={t.id !== 'characters' && t.id !== 'trees' && t.id !== 'timelines' && t.id !== 'timetables' && t.id !== 'map' && t.id !== 'references' && t.id !== 'manuscript'}
            >
              <span className="bookmark-glyph" aria-hidden>{t.glyph}</span>
              <span className="bookmark-label">
                {t.label}
                {t.id === 'archivist' && openAlerts.length > 0 ? ` (${openAlerts.length})` : ''}
              </span>
            </NavLink>
          ))}
        </nav>

        <div className="rail-foot">
          <SyncPill className="rail-theme" />
          {!inPhoneApp && <button
            type="button"
            className="rail-theme btn"
            onClick={async () => {
              try {
                const data = await exportProject(project.id)
                downloadBackup(data, backupFilename(project.title, data.exportedAt))
              } catch (e) {
                alert(e instanceof BackupError ? e.message : 'Export failed.')
              }
            }}
          >
            Export this story
          </button>}
          <Link
            to="/settings"
            state={settingsLinkState(location.pathname, location.search)}
            className="rail-theme btn"
            title="Settings"
          >
            ⚙ Settings
          </Link>
          <button className="rail-theme btn" onClick={cycle} title={switchHint} aria-label={switchHint}>
            {themeName} theme
          </button>
        </div>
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
        ) : current.id === 'map' ? (
          <MapScreen project={project} />
        ) : current.id === 'references' ? (
          <ReferencesScreen project={project} />
        ) : current.id === 'manuscript' ? (
          <ManuscriptScreen project={project} />
        ) : (
          <ArchivistScreen project={project} />
        )}
      </main>
    </div>
  )
}

type LedgerRow = { label: string; value: number | string | undefined; to?: string; note?: string; stamp?: boolean }

function Overview({ project }: { project: Project }) {
  const counts = useLiveQuery(() => projectCounts(project.id), [project.id])
  const chapters = useLiveQuery(() => listChapters(project.id), [project.id], [])
  const manuscriptWords = chapters.reduce((n, c) => n + countChapterWords(c), 0)
  const base = `/p/${project.id}`
  const groups: { heading: string; rows: LedgerRow[] }[] = [
    {
      heading: 'Cast & world',
      rows: [
        {
          label: 'Characters',
          value: counts?.characters,
          to: `${base}/characters`,
          note: (counts?.placeholders ?? 0) > 0 ? `+ ${counts!.placeholders} placeholders` : undefined,
        },
        { label: 'Places', value: counts?.places, to: `${base}/map` },
        { label: 'Factions', value: counts?.factions, to: `${base}/map` },
        { label: 'Items', value: counts?.items, to: `${base}/map` },
        { label: 'Family trees', value: counts?.trees, to: `${base}/trees` },
        { label: 'Map boards', value: counts?.boards, to: `${base}/map` },
      ],
    },
    {
      heading: 'Time & plot',
      rows: [
        { label: 'Timelines', value: counts?.timelines, to: `${base}/timelines` },
        { label: 'Events', value: counts?.events, to: `${base}/timelines` },
        { label: 'Timetables', value: counts?.timetables, to: `${base}/timetables` },
        { label: 'Notes', value: counts?.notes, to: `${base}/references` },
        {
          label: 'Open warnings',
          value: counts?.alerts,
          to: `${base}/archivist`,
          stamp: (counts?.alerts ?? 0) > 0,
        },
      ],
    },
    {
      heading: 'Editor',
      rows: [
        { label: 'Chapters', value: counts?.chapters, to: `${base}/manuscript` },
      ],
    },
  ]

  return (
    <div className="overview notebook">
      <div className="nb-spread" aria-label="Project notebook">
        <svg className="nb-clip" viewBox="0 0 40 70" aria-hidden="true" focusable="false">
          <path
            d="M12 8c0-4 4-6 8-6s8 2 8 6v14c0 2-1 3-2 3H14c-1 0-2-1-2-3V8z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
          />
          <path d="M10 22h20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M14 22v40M26 22v40" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <div className="nb-tape" aria-hidden="true" />

        <section className="nb-page nb-left">
          <p className="nb-page-label">Title page</p>
          <div className="nb-title-fields">
            <label className="nb-line">
              <span>Title</span>
              <input
                className="nb-title-input"
                defaultValue={project.title}
                onBlur={(e) => e.target.value.trim() && updateProject(project.id, { title: e.target.value.trim() })}
              />
            </label>
            <label className="nb-line">
              <span>Subtitle</span>
              <input
                defaultValue={project.subtitle ?? ''}
                onBlur={(e) => updateProject(project.id, { subtitle: e.target.value.trim() || undefined })}
              />
            </label>
            <label className="nb-line">
              <span>Anchor event (year 0)</span>
              <input
                defaultValue={project.anchorLabel}
                onBlur={(e) => updateProject(project.id, { anchorLabel: e.target.value.trim() || 'Year 0' })}
              />
            </label>
            <label className="nb-line">
              <span>
                {project.calendarYear != null
                  ? "Story's present (calendar year)"
                  : "Story's present (years after anchor)"}
              </span>
              <YearInput
                key={`present-${project.calendarYear ?? 's'}-${project.eraBeforeLabel ?? ''}-${project.eraLabel ?? ''}`}
                value={project.presentTime}
                project={project}
                mode="year"
                onChange={(v) => updateProject(project.id, { presentTime: v ?? 0 })}
              />
            </label>
            <fieldset className="nb-stamp-field">
              <legend>Calendar</legend>
              <label className={`nb-stamp ${project.calendarYear == null ? 'on' : ''}`}>
                <input
                  type="radio"
                  name={`cal-${project.id}`}
                  checked={project.calendarYear == null}
                  onChange={() => updateProject(project.id, {
                    calendarYear: undefined,
                    eraLabel: undefined,
                    eraBeforeLabel: undefined,
                    eraLabelMode: undefined,
                  })}
                />
                <span>Story years</span>
              </label>
              <label className={`nb-stamp ${project.calendarYear != null ? 'on' : ''}`}>
                <input
                  type="radio"
                  name={`cal-${project.id}`}
                  checked={project.calendarYear != null}
                  onChange={() => {
                    if (project.calendarYear != null) return
                    updateProject(project.id, { calendarYear: project.presentTime })
                  }}
                />
                <span>Calendar years</span>
              </label>
            </fieldset>
            {project.calendarYear != null && (
              <div className="nb-era">
                <EraSettings project={project} />
              </div>
            )}
          </div>
        </section>

        <section className="nb-page nb-right">
          <p className="nb-page-label">Ledger</p>
          {groups.map((g) => (
            <div key={g.heading} className="nb-toc-group">
              <h3 className="nb-toc-head">{g.heading}</h3>
              <ul className="nb-toc">
                {g.rows.map((row) => {
                  const inner = (
                    <>
                      <span className="nb-toc-label">
                        {row.label}
                        {row.stamp ? <span className="nb-warn-stamp" aria-hidden>!</span> : null}
                      </span>
                      <span className="nb-toc-dots" aria-hidden />
                      <span className="nb-toc-count">
                        {row.value ?? '–'}
                        {row.note ? <em className="nb-toc-note">{row.note}</em> : null}
                      </span>
                    </>
                  )
                  return (
                    <li key={row.label} className={row.stamp ? 'nb-toc-warn' : undefined}>
                      {row.to ? (
                        <Link className="nb-toc-row" to={row.to}>{inner}</Link>
                      ) : (
                        <div className="nb-toc-row">{inner}</div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
          <p className="nb-footnote">
            Story words · <strong>{manuscriptWords}</strong>
          </p>
        </section>
      </div>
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
