import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { listCharacters } from '../../db/characters'
import { db } from '../../db/db'
import {
  createEvent, createTimeline, deleteEventKeepChildren, deleteEventSubtree, deleteTimeline,
  descendantIdsOf, directChildrenOf, isBlockEvent, listEvents, listTimelines,
  topLevelEvents, updateEvent, updateTimeline, wouldCreateCycle,
} from '../../db/timelines'
import { listNotesForLinked } from '../../db/notes'
import { noteLabel } from '../../db/noteView'
import type { Character, ID, Project, StoryEvent, Timeline } from '../../db/schema'
import { checkChildInParent, checkEvent, isPlaceholder } from '../../lib/checks'
import { monogram } from '../../lib/portrait'
import AlertBadge from '../../components/AlertBadge'
import YearInput from '../../components/YearInput'
import {
  formatStoryRange, formatStoryTime, storyTimeYear, stripRangeEnd, type TimeMode,
} from '../../lib/time'
import {
  BLOCK_H, BLOCK_MIN_W, CARD_H, CARD_PAD_X, LANE_GUTTER, TRACK_INSET, computeTimeExtent,
  eventOccupancy, laneHeight, packLaneAtRefZoom,
} from './extent'

const ROW_DRAG_DEAD = 4
const ROW_TOUCH_MS = 300
import { buildRuler, stickyContextLabel } from './ruler'
import './timelines.css'
import { ArrowLeft, ArrowRight, ChevronRight, Hourglass, Plus, X } from 'lucide-react'
import Button from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'

const DISPLAY_KEY = 'fabula.timeDisplay'
const NESTED_KEY = 'fabula.showNested'
const PAGE_SIZE = 6
const PX_FLOOR_CAP = 4
const PX_MAX = 365 * 120
const TRACK_PX_CAP = 10_000_000
const ZOOM_STEP = 1.5

function loadDisplayMode(): TimeMode {
  try {
    const v = localStorage.getItem(DISPLAY_KEY)
    if (v === 'year' || v === 'ago') return v
  } catch { /* ignore */ }
  return 'year'
}

function saveDisplayMode(mode: TimeMode) {
  try { localStorage.setItem(DISPLAY_KEY, mode) } catch { /* ignore */ }
}

function loadShowNested(): boolean {
  try {
    const v = localStorage.getItem(NESTED_KEY)
    if (v === '0' || v === 'false') return false
    if (v === '1' || v === 'true') return true
  } catch { /* ignore */ }
  return true
}

function saveShowNested(on: boolean) {
  try { localStorage.setItem(NESTED_KEY, on ? '1' : '0') } catch { /* ignore */ }
}

function nestDepthOf(
  ev: StoryEvent,
  byId: Map<ID, StoryEvent>,
  stopAt?: ID,
): number {
  let d = 0
  let cur = ev.parentId
  const seen = new Set<ID>()
  while (cur && !seen.has(cur)) {
    if (stopAt && cur === stopAt) break
    seen.add(cur)
    const p = byId.get(cur)
    if (!p) break
    d++
    cur = p.parentId
  }
  return d
}

function stableRot(id: string) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return (Math.abs(h) % 9) - 4
}

function minZoomFor(fitPx: number) {
  return Math.min(fitPx, PX_FLOOR_CAP)
}

function maxZoomFor(span: number) {
  return Math.min(PX_MAX, TRACK_PX_CAP / Math.max(span, 1e-9))
}

function clampPx(n: number, fitPx: number, span: number) {
  return Math.min(maxZoomFor(span), Math.max(minZoomFor(fitPx), n))
}

function markerDeltaLabel(marker: number, rangeMin: number, rangeMax: number) {
  if (marker < rangeMin) {
    const d = rangeMin - marker
    const unit = Math.abs(d - 1) < 1e-9 ? 'year' : 'years'
    return `${Math.round(d * 10) / 10} ${unit} earlier`
  }
  const d = marker - rangeMax
  const unit = Math.abs(d - 1) < 1e-9 ? 'year' : 'years'
  return `${Math.round(d * 10) / 10} ${unit} later`
}

export default function TimelinesScreen({ project }: { project: Project }) {
  const { entityId: eventId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const focusId = searchParams.get('in') || undefined
  const timelines = useLiveQuery(() => listTimelines(project.id), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!eventId) return { id: null as ID | null, ev: null as StoryEvent | null }
    const ev = await db.events.get(eventId)
    return { id: eventId, ev: ev && !ev.deletedAt ? ev : null }
  }, [eventId])

  const [display, setDisplay] = useState<TimeMode>(loadDisplayMode)
  const [showNested, setShowNested] = useState(loadShowNested)
  const [view, setView] = useState<'strip' | 'binder'>('strip')
  const [hidden, setHidden] = useState<Set<ID>>(new Set())
  const [addedId, setAddedId] = useState<ID | null>(null)
  const [draft, setDraft] = useState<{
    timelineId: ID
    storyTime: number
    shape: 'marker' | 'block'
    parentId?: ID
  } | null>(null)
  const [pxPerYear, setPxPerYear] = useState(24)
  const [fitKey, setFitKey] = useState(0)
  const [forceNow, setForceNow] = useState(false)
  const [forceAnchor, setForceAnchor] = useState(false)
  const stripCtl = useRef<{ zoom: (factor: number) => void } | null>(null)

  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const evById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events])
  const tlById = useMemo(() => new Map(timelines.map((t) => [t.id, t])), [timelines])
  const focusBlock = focusId ? evById.get(focusId) : undefined
  const focusValid = !!(focusBlock && isBlockEvent(focusBlock))

  const visible = timelines.filter((t) => !hidden.has(t.id))
  const laneEvents = useMemo(() => {
    if (focusValid && focusBlock) {
      if (!showNested) return directChildrenOf(focusBlock.id, events)
      const ids = descendantIdsOf(focusBlock.id, events)
      return events.filter((e) => ids.has(e.id))
    }
    const pool = events.filter((e) => !hidden.has(e.timelineId))
    if (showNested) return pool
    return topLevelEvents(events).filter((e) => !hidden.has(e.timelineId))
  }, [events, focusValid, focusBlock, hidden, showNested])

  const crumbs = useMemo(() => {
    if (!focusValid || !focusBlock) return [] as StoryEvent[]
    const chain: StoryEvent[] = []
    let cur: StoryEvent | undefined = focusBlock
    const seen = new Set<ID>()
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      chain.unshift(cur)
      cur = cur.parentId ? evById.get(cur.parentId) : undefined
    }
    return chain
  }, [focusValid, focusBlock, evById])

  const requestFit = () => {
    setForceNow(false)
    setForceAnchor(false)
    setFitKey((k) => k + 1)
  }

  const focusKey = focusValid && focusId ? focusId : 'root'

  const timelinesPath = (event?: ID | null, inId: ID | null | undefined = focusValid ? focusId : undefined) => {
    const base = event
      ? `/p/${project.id}/timelines/${event}`
      : `/p/${project.id}/timelines`
    const q = inId ? `?in=${inId}` : ''
    return `${base}${q}`
  }

  const goToFocus = useCallback((inId: ID | undefined) => {
    setDraft(null)
    setForceNow(false)
    setForceAnchor(false)
    setPxPerYear(24)
    setFitKey((k) => k + 1)
    if (inId) navigate(`/p/${project.id}/timelines?in=${inId}`)
    else navigate(`/p/${project.id}/timelines`)
  }, [navigate, project.id])

  const enterBlock = (id: ID) => {
    goToFocus(id)
  }

  const exitFocus = useCallback(() => {
    if (!focusValid || !focusBlock) return
    const up = focusBlock.parentId
    if (up && evById.get(up) && isBlockEvent(evById.get(up)!)) goToFocus(up)
    else goToFocus(undefined)
  }, [focusValid, focusBlock, evById, goToFocus])

  useEffect(() => {
    if (!focusId) return
    if (focusValid) return
    navigate(`/p/${project.id}/timelines`, { replace: true })
  }, [focusId, focusValid, navigate, project.id])

  // Browser Back / any focus-level change: drop deep zoom so the remounted strip can fit.
  useEffect(() => {
    setDraft(null)
    setForceNow(false)
    setForceAnchor(false)
    setPxPerYear(24)
  }, [focusKey])

  useEffect(() => {
    if (!focusValid) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      // Leaving the block would drop an unsaved new event.
      if (draft && t?.closest('.tl-editor')) return
      e.preventDefault()
      exitFocus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusValid, exitFocus, draft])

  const routedReady = routed !== undefined && routed.id === (eventId ?? null)
  const routedEvent = routedReady ? routed.ev : undefined
  const selected: StoryEvent | null = !eventId
    ? null
    : (routedEvent ?? events.find((e) => e.id === eventId) ?? null)

  // Opening an event ends the draft. Only when one arrives: a new draft may start
  // while the previous event is still on its way out of the address.
  const selectedId = selected?.id
  useEffect(() => {
    if (selectedId) setDraft(null)
  }, [selectedId])

  if (routedReady && eventId && routed.ev === null && !draft) {
    return <Navigate to={timelinesPath()} replace />
  }

  const setMode = (mode: TimeMode) => {
    setDisplay(mode)
    saveDisplayMode(mode)
  }

  const setNested = (on: boolean) => {
    setShowNested(on)
    saveShowNested(on)
  }

  const openEvent = (id: ID) => {
    setDraft(null)
    setAddedId(null)
    navigate(timelinesPath(id))
  }

  const closeEditor = () => {
    setDraft(null)
    navigate(timelinesPath())
  }

  const moveTimeline = async (id: ID, dir: -1 | 1) => {
    const i = timelines.findIndex((t) => t.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= timelines.length) return
    const next = [...timelines]
    ;[next[i], next[j]] = [next[j], next[i]]
    await Promise.all(next.map((t, order) => updateTimeline(t.id, { order })))
  }

  const eventTimes = (list: StoryEvent[]) =>
    list.flatMap((e) => {
      if (e.endTime == null) return [e.storyTime]
      return [e.storyTime, stripRangeEnd(e.endTime, { month: e.endMonth, day: e.endDay })]
    })

  const draftStoryTime = () => {
    if (focusValid && focusBlock) {
      const now = project.presentTime
      if (now >= focusBlock.storyTime && now <= (focusBlock.endTime ?? focusBlock.storyTime)) return now
      return focusBlock.storyTime
    }
    const extent = computeTimeExtent(
      eventTimes(laneEvents),
      project.presentTime,
      { forceNow, forceAnchor, anchor: 0 },
    )
    const now = project.presentTime
    if (now >= extent.min && now <= extent.max) return now
    return Math.round(((extent.min + extent.max) / 2) * 10) / 10
  }

  const startDraft = async (shape: 'marker' | 'block' = 'marker', timelineId?: ID) => {
    if (focusValid && focusBlock) {
      setDraft({
        timelineId: focusBlock.timelineId,
        storyTime: draftStoryTime(),
        shape,
        parentId: focusBlock.id,
      })
      navigate(timelinesPath())
      return
    }
    let tid = timelineId
    if (!tid) {
      if (timelines.length === 0) {
        const created = await createTimeline(project.id, 'Timeline 1')
        tid = created.id
      } else {
        tid = visible[0]?.id ?? timelines[0]?.id
      }
    }
    if (!tid) return
    setDraft({ timelineId: tid, storyTime: draftStoryTime(), shape })
    navigate(timelinesPath())
  }

  const focusLane: Timeline | null = focusValid && focusBlock
    ? {
      ...(tlById.get(focusBlock.timelineId) ?? {
        id: focusBlock.timelineId,
        projectId: project.id,
        name: focusBlock.title,
        color: '#9e3b2a',
        order: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
      name: focusBlock.title,
    }
    : null

  return (
    <div className={`timelines ${selected || draft ? 'has-editor' : ''}`}>
      <div className="tl-top">
        <div className="tl-top-row">
          <h2 className="section-label"><Hourglass size={20} /> Timelines</h2>
          {!focusValid && (
            <Button
              onClick={async () => {
                await createTimeline(project.id, `Timeline ${timelines.length + 1}`)
              }}
            >
              <Plus size={16} /> New timeline
            </Button>
          )}
          <div className="tl-split">
            <Button variant="primary" onClick={() => startDraft('marker')}><Plus size={16} /> Marker</Button>
            <Button variant="primary" onClick={() => startDraft('block')}><Plus size={16} /> Block</Button>
          </div>
          <div className="tl-top-group">
            <span className="tl-toggle-label">Display as</span>
            <div className="tl-seg">
              <button type="button" className={display === 'year' ? 'on' : ''} onClick={() => setMode('year')}>Year</button>
              <button type="button" className={display === 'ago' ? 'on' : ''} onClick={() => setMode('ago')}>Years ago</button>
            </div>
          </div>
          <div className="tl-top-group">
            <span className="tl-toggle-label">View</span>
            <div className="tl-seg">
              <button type="button" className={view === 'strip' ? 'on' : ''} onClick={() => setView('strip')}>Strip</button>
              <button type="button" className={view === 'binder' ? 'on' : ''} onClick={() => setView('binder')}>Binder</button>
            </div>
            <span className="tl-toggle-label">Nested</span>
            <div className="tl-seg">
              <button type="button" className={showNested ? 'on' : ''} onClick={() => setNested(true)}>Show</button>
              <button type="button" className={!showNested ? 'on' : ''} onClick={() => setNested(false)}>Hide</button>
            </div>
          </div>
          {view === 'strip' && timelines.length > 0 && (
            <div className="tl-top-group">
              <Button onClick={() => stripCtl.current?.zoom(ZOOM_STEP)}>Zoom in</Button>
              <Button onClick={() => stripCtl.current?.zoom(1 / ZOOM_STEP)}>Zoom out</Button>
              <Button onClick={requestFit}>Fit</Button>
              <Button
                onClick={() => {
                  const targets = laneEvents.filter((e) => e.row != null)
                  if (targets.length === 0) return
                  if (!confirm(`Reset rows for ${targets.length} event${targets.length === 1 ? '' : 's'}?`)) return
                  void Promise.all(targets.map((e) => updateEvent(e.id, { row: undefined })))
                }}
              >
                Reset rows
              </Button>
              <span className="hint">Ctrl + scroll to zoom · Alt + scroll to pan</span>
            </div>
          )}
        </div>

        {focusValid ? (
          <nav className="tl-crumbs" aria-label="Nested timeline">
            <Button className="tl-back" onClick={exitFocus}>
              <ArrowLeft size={16} /> Back
            </Button>
            <button type="button" className="tl-crumb" onClick={() => goToFocus(undefined)}>
              All timelines
            </button>
            {crumbs.map((c, i) => {
              const last = i === crumbs.length - 1
              const label = `${c.title} (${formatStoryRange(
                c.storyTime, c.endTime, project, display, c.approximate,
                { month: c.startMonth, day: c.startDay },
                { month: c.endMonth, day: c.endDay },
              )})`
              return (
                <span key={c.id} className="tl-crumb-wrap">
                  <ChevronRight className="tl-crumb-sep" size={14} />
                  {last ? (
                    <span className="tl-crumb on">{label}</span>
                  ) : (
                    <button
                      type="button"
                      className="tl-crumb"
                      onClick={() => goToFocus(c.id)}
                    >
                      {label}
                    </button>
                  )}
                </span>
              )
            })}
          </nav>
        ) : timelines.length === 0 ? (
          <p className="hand empty-hint">No timelines inked yet.</p>
        ) : (
          <ul className="tl-chips">
            {timelines.map((t) => (
              <li key={t.id} className={`tl-chip-item ${hidden.has(t.id) ? 'is-hidden' : ''}`}>
                <label className="tl-vis" title="Visible">
                  <input
                    type="checkbox"
                    checked={!hidden.has(t.id)}
                    onChange={() => {
                      setHidden((prev) => {
                        const next = new Set(prev)
                        if (next.has(t.id)) next.delete(t.id)
                        else next.add(t.id)
                        return next
                      })
                    }}
                  />
                  <span className="tl-dot" style={{ background: t.color }} />
                </label>
                <Input
                  className="tl-name"
                  defaultValue={t.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim()
                    if (name && name !== t.name) updateTimeline(t.id, { name })
                    else e.target.value = t.name
                  }}
                />
                <Button className="tl-icon" title="Move left" onClick={() => moveTimeline(t.id, -1)}><ArrowLeft size={16} /></Button>
                <Button className="tl-icon" title="Move right" onClick={() => moveTimeline(t.id, 1)}><ArrowRight size={16} /></Button>
                <Button
                  className="tl-icon"
                  title="Add marker on this timeline"
                  onClick={() => startDraft('marker', t.id)}
                >
                  <Plus size={16} />
                </Button>
                <Input
                  type="color"
                  className="tl-color"
                  value={t.color}
                  title="Color"
                  onChange={(e) => updateTimeline(t.id, { color: e.target.value })}
                />
                <Button
                  variant="danger" className="tl-icon"
                  title="Delete"
                  onClick={async () => {
                    if (!confirm(`Delete timeline "${t.name}" and its events?`)) return
                    await deleteTimeline(t.id)
                  }}
                >
                  <X size={16} />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="tl-body">
        <div className="tl-main">
          {timelines.length === 0 && !focusValid ? (
            <div className="coming">
              <h2>Timelines</h2>
              <p className="hand">Add a timeline, or press + Marker / + Block to start one.</p>
            </div>
          ) : view === 'strip' ? (
            <StripView
              key={focusKey}
              project={project}
              timelines={focusLane ? [focusLane] : visible}
              events={laneEvents}
              allEvents={events}
              focusParent={focusValid ? focusBlock : undefined}
              showNested={showNested}
              charactersById={byId}
              display={display}
              pxPerYear={pxPerYear}
              setPxPerYear={setPxPerYear}
              fitKey={fitKey}
              ctlRef={stripCtl}
              forceNow={forceNow}
              forceAnchor={forceAnchor}
              onForceNow={() => setForceNow(true)}
              onForceAnchor={() => setForceAnchor(true)}
              selectedId={eventId}
              onSelect={openEvent}
              onDeselect={closeEditor}
              onEnterBlock={enterBlock}
            />
          ) : (
            <BinderView
              project={project}
              events={laneEvents}
              timelinesById={tlById}
              charactersById={byId}
              display={display}
              selectedId={eventId}
              onSelect={openEvent}
            />
          )}
        </div>

        {(selected || draft) && (
          <EventEditor
            // Keyed by the loaded event, not the address: the form reads its values once,
            // so it must not mount for a new id before that event has arrived.
            key={selected?.id ?? `draft-${draft?.timelineId}-${draft?.storyTime}-${draft?.shape}-${draft?.parentId ?? ''}`}
            project={project}
            event={selected ?? null}
            draft={selected ? null : draft}
            timelines={timelines}
            events={events}
            characters={characters}
            display={display}
            focusId={focusValid ? focusId : undefined}
            onClose={closeEditor}
            justAdded={!!selected && selected.id === addedId}
            onCreated={(id) => { setAddedId(id); navigate(timelinesPath(id)) }}
            onAddAnother={(shape, timelineId) => { void startDraft(shape, timelineId) }}
            onDeleted={closeEditor}
            onEnterBlock={enterBlock}
          />
        )}
      </div>
    </div>
  )
}

function StripView({
  project, timelines, events, allEvents, focusParent, showNested, charactersById, display, pxPerYear, setPxPerYear, fitKey,
  ctlRef, forceNow, forceAnchor, onForceNow, onForceAnchor, selectedId, onSelect, onDeselect, onEnterBlock,
}: {
  project: Project
  timelines: Timeline[]
  events: StoryEvent[]
  allEvents: StoryEvent[]
  focusParent?: StoryEvent
  showNested: boolean
  charactersById: Map<ID, Character>
  display: TimeMode
  pxPerYear: number
  setPxPerYear: (n: number | ((p: number) => number)) => void
  fitKey: number
  ctlRef: { current: { zoom: (factor: number) => void } | null }
  forceNow: boolean
  forceAnchor: boolean
  onForceNow: () => void
  onForceAnchor: () => void
  selectedId?: string
  onSelect: (id: ID) => void
  onDeselect: () => void
  onEnterBlock: (id: ID) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const lanesRef = useRef<HTMLDivElement>(null)
  const userZoomed = useRef(false)
  const pendingScroll = useRef<number | null>(null)
  const [viewW, setViewW] = useState(880)
  const [scrollLeft, setScrollLeft] = useState(0)
  type RowDrag = {
    id: ID
    startClientY: number
    originRow: number
    currentRow: number
    timelineId: ID
    targetTimelineId: ID
    canChangeLane: boolean
    active: boolean
    armed: boolean
    pointerId: number
    el: HTMLElement
  }
  const [drag, setDrag] = useState<RowDrag | null>(null)
  const sessionRef = useRef<RowDrag | null>(null)
  const touchTimer = useRef<number | null>(null)
  const suppressClick = useRef(false)
  const times = useMemo(() => {
    const fromKids = events.flatMap((e) => {
      if (e.endTime == null) return [e.storyTime]
      return [e.storyTime, stripRangeEnd(e.endTime, { month: e.endMonth, day: e.endDay })]
    })
    if (!focusParent) return fromKids
    const pEnd = stripRangeEnd(focusParent.endTime ?? focusParent.storyTime, {
      month: focusParent.endMonth, day: focusParent.endDay,
    })
    return [...fromKids, focusParent.storyTime, pEnd]
  }, [events, focusParent])
  const extent = useMemo(
    () => computeTimeExtent(
      times,
      project.presentTime,
      focusParent
        ? { forceNow: false, forceAnchor: false, anchor: 0, pad: false }
        : { forceNow, forceAnchor, anchor: 0, pad: true },
    ),
    [times, project.presentTime, forceNow, forceAnchor, focusParent],
  )
  const { min, max } = extent
  const span = Math.max(max - min, 1e-9)
  const plotWidth = Math.max(span * pxPerYear, 240)
  const trackWidth = plotWidth + TRACK_INSET * 2
  const contentWidth = trackWidth + CARD_PAD_X
  const canvasWidth = LANE_GUTTER + contentWidth
  const widthBucket = Math.max(100, Math.floor(viewW / 100) * 100)
  const refFitPx = useMemo(() => {
    const chrome = 24 + CARD_PAD_X + LANE_GUTTER + TRACK_INSET * 2
    const avail = Math.max(widthBucket - chrome, 160)
    return Math.round((avail / span) * 1e6) / 1e6
  }, [widthBucket, span])

  const laneLayouts = useMemo(() => {
    const out = new Map<string, { rows: number; rowOf: number[] }>()
    for (const tl of timelines) {
      const laneEv = events.filter((e) => e.timelineId === tl.id)
      const idToIndex = new Map(laneEv.map((e, i) => [e.id, i]))
      out.set(tl.id, packLaneAtRefZoom(
        laneEv.map((e) => ({
          storyTime: e.storyTime,
          endTime: e.endTime != null
            ? stripRangeEnd(e.endTime, { month: e.endMonth, day: e.endDay })
            : null,
          title: e.title,
          parentIndex: e.parentId != null && idToIndex.has(e.parentId)
            ? idToIndex.get(e.parentId)!
            : null,
          preferredRow: e.row != null && e.row >= 0 ? e.row : undefined,
          createdAt: e.createdAt,
        })),
        refFitPx,
        min,
      ))
    }
    return out
  }, [timelines, events, refFitPx, min, focusParent?.id])

  const viewWindow = useMemo(() => {
    const plotLeft = LANE_GUTTER + TRACK_INSET
    const t0 = min + ((scrollLeft - plotLeft) / plotWidth) * span
    const t1 = min + ((scrollLeft + viewW - plotLeft) / plotWidth) * span
    const pad = Math.max(t1 - t0, span * 0.05)
    return {
      lo: Math.max(min, Math.min(t0, t1) - pad),
      hi: Math.min(max, Math.max(t0, t1) + pad),
      edge: Math.max(min, Math.min(max, Math.min(t0, t1))),
    }
  }, [scrollLeft, viewW, min, max, plotWidth, span])

  const ruler = useMemo(
    () => buildRuler(min, max, pxPerYear, project, {
      viewMin: viewWindow.lo,
      viewMax: viewWindow.hi,
      widthPx: viewW,
    }),
    [min, max, pxPerYear, project, viewWindow.lo, viewWindow.hi, viewW],
  )
  const stickyLabel = stickyContextLabel(viewWindow.edge, ruler.mode, project)

  const measureFitPx = useCallback(() => {
    const el = scroller.current
    if (!el || el.clientWidth < 40) return null
    const chrome = 24 + CARD_PAD_X + LANE_GUTTER + TRACK_INSET * 2
    const avail = Math.max(el.clientWidth - chrome, 160)
    return avail / span
  }, [span])

  const fitToWidth = useCallback(() => {
    const fitPx = measureFitPx()
    if (fitPx == null) return false
    setPxPerYear(clampPx(fitPx, fitPx, span))
    pendingScroll.current = 0
    return true
  }, [measureFitPx, setPxPerYear, span])
  const fitRef = useRef(fitToWidth)
  fitRef.current = fitToWidth

  const zoomAt = useCallback((factor: number, clientX?: number) => {
    const el = scroller.current
    const fitPx = measureFitPx()
    if (!el || fitPx == null) return
    const next = clampPx(pxPerYear * factor, fitPx, span)
    if (Math.abs(next - pxPerYear) < 1e-12) return
    userZoomed.current = true
    const rect = el.getBoundingClientRect()
    const anchor = clientX ?? rect.left + el.clientWidth / 2
    const viewOffset = anchor - rect.left
    const contentX = el.scrollLeft + viewOffset
    const prePlot = LANE_GUTTER + TRACK_INSET
    const newContentX = prePlot + (contentX - prePlot) * (next / pxPerYear)
    pendingScroll.current = newContentX - viewOffset
    setPxPerYear(next)
  }, [measureFitPx, pxPerYear, setPxPerYear, span])

  useLayoutEffect(() => {
    if (pendingScroll.current == null) return
    const el = scroller.current
    if (el) el.scrollLeft = pendingScroll.current
    pendingScroll.current = null
  })

  useEffect(() => {
    ctlRef.current = { zoom: (factor) => zoomAt(factor) }
    return () => { ctlRef.current = null }
  }, [ctlRef, zoomAt])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const sync = () => {
      setViewW(el.clientWidth)
      setScrollLeft(el.scrollLeft)
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    el.addEventListener('scroll', sync, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', sync)
    }
  }, [])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault()
        const delta = e.deltaY > 0 ? 0.85 : 1.18
        zoomAt(delta, e.clientX)
        return
      }
      if (!e.altKey) return
      e.preventDefault()
      let dx = e.deltaX + e.deltaY
      if (e.deltaMode === 1) dx *= 16
      else if (e.deltaMode === 2) dx *= el.clientWidth
      el.scrollLeft += dx
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  // Remount + focus change: always fit once layout is ready.
  useEffect(() => {
    userZoomed.current = false
    let cancelled = false
    const run = () => {
      if (cancelled) return
      if (fitRef.current()) return
      window.requestAnimationFrame(run)
    }
    const t = window.setTimeout(() => {
      window.requestAnimationFrame(run)
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [min, max, focusParent?.id])

  useEffect(() => {
    if (fitKey === 0) return
    userZoomed.current = false
    fitRef.current()
  }, [fitKey])

  useEffect(() => {
    if (!drag?.active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      clearTouchTimer()
      const s = sessionRef.current
      if (s?.active) {
        try { s.el.releasePointerCapture(s.pointerId) } catch { /* ignore */ }
      }
      sessionRef.current = null
      setDrag(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drag?.active])

  const clearTouchTimer = () => {
    if (touchTimer.current != null) {
      window.clearTimeout(touchTimer.current)
      touchTimer.current = null
    }
  }

  const laneAtPoint = (clientY: number) => {
    const root = lanesRef.current
    if (!root) return null
    const lanes = root.querySelectorAll<HTMLElement>('[data-timeline-id]')
    for (const lane of lanes) {
      const r = lane.getBoundingClientRect()
      if (clientY >= r.top && clientY <= r.bottom) {
        return { id: lane.dataset.timelineId!, el: lane }
      }
    }
    let best: { id: string; el: HTMLElement; dist: number } | null = null
    for (const lane of lanes) {
      const r = lane.getBoundingClientRect()
      const mid = (r.top + r.bottom) / 2
      const dist = Math.abs(clientY - mid)
      if (!best || dist < best.dist) best = { id: lane.dataset.timelineId!, el: lane, dist }
    }
    return best ? { id: best.id, el: best.el } : null
  }

  const rowAtPoint = (clientY: number, laneEl: HTMLElement) => {
    const r = laneEl.getBoundingClientRect()
    const y = clientY - r.top - 8
    return Math.max(0, Math.round(y / CARD_H))
  }

  const commitDrag = async (state: RowDrag) => {
    const ev = allEvents.find((e) => e.id === state.id)
    if (!ev) return
    const patch: Partial<StoryEvent> = { row: state.currentRow }
    if (state.canChangeLane && state.targetTimelineId !== state.timelineId) {
      patch.timelineId = state.targetTimelineId
    }
    const delta = state.currentRow - state.originRow
    await updateEvent(state.id, patch)
    if (delta !== 0) {
      const desc = descendantIdsOf(state.id, allEvents)
      const updates: Promise<unknown>[] = []
      for (const e of allEvents) {
        if (!desc.has(e.id) || e.row == null) continue
        updates.push(updateEvent(e.id, { row: Math.max(0, e.row + delta) }))
      }
      if (updates.length) await Promise.all(updates)
    }
  }

  const activateDrag = (state: RowDrag) => {
    if (state.active) return state
    clearTouchTimer()
    suppressClick.current = true
    try { state.el.setPointerCapture(state.pointerId) } catch { /* ignore */ }
    const next = { ...state, active: true }
    sessionRef.current = next
    setDrag(next)
    return next
  }

  const onEventPointerDown = (
    e: ReactPointerEvent,
    ev: StoryEvent,
    originRow: number,
  ) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('.strip-nest-badge') || target.closest('.wax-seal')) return
    suppressClick.current = false
    clearTouchTimer()
    const start: RowDrag = {
      id: ev.id,
      startClientY: e.clientY,
      originRow,
      currentRow: originRow,
      timelineId: ev.timelineId,
      targetTimelineId: ev.timelineId,
      canChangeLane: !ev.parentId,
      active: false,
      armed: e.pointerType !== 'touch',
      pointerId: e.pointerId,
      el: e.currentTarget as HTMLElement,
    }
    sessionRef.current = start

    if (e.pointerType === 'touch') {
      touchTimer.current = window.setTimeout(() => {
        touchTimer.current = null
        const s = sessionRef.current
        if (s && s.id === ev.id) s.armed = true
      }, ROW_TOUCH_MS)
    }
  }

  const onEventPointerMove = (e: ReactPointerEvent) => {
    const state = sessionRef.current
    if (!state || state.id !== (e.currentTarget as HTMLElement).dataset.eventId) return
    const dy = e.clientY - state.startClientY
    let next = state
    if (!next.active) {
      if (!next.armed) return
      if (Math.abs(dy) < ROW_DRAG_DEAD) return
      next = activateDrag(next)
    }
    const hit = laneAtPoint(e.clientY)
    if (hit) {
      next = {
        ...next,
        currentRow: rowAtPoint(e.clientY, hit.el),
        targetTimelineId: next.canChangeLane ? hit.id : next.targetTimelineId,
      }
    } else {
      next = {
        ...next,
        currentRow: Math.max(0, next.originRow + Math.round(dy / CARD_H)),
      }
    }
    sessionRef.current = next
    setDrag(next)
  }

  const onEventPointerUp = (_e: ReactPointerEvent, ev: StoryEvent) => {
    clearTouchTimer()
    const state = sessionRef.current
    if (!state || state.id !== ev.id) {
      sessionRef.current = null
      setDrag(null)
      return
    }
    if (state.active) {
      suppressClick.current = true
      try { state.el.releasePointerCapture(state.pointerId) } catch { /* ignore */ }
      sessionRef.current = null
      void commitDrag(state).finally(() => setDrag(null))
      return
    }
    sessionRef.current = null
    setDrag(null)
  }

  const onEventPointerCancel = () => {
    clearTouchTimer()
    const s = sessionRef.current
    if (s?.active) {
      try { s.el.releasePointerCapture(s.pointerId) } catch { /* ignore */ }
    }
    sessionRef.current = null
    setDrag(null)
  }

  const onEventClick = (e: ReactMouseEvent, id: ID) => {
    if (suppressClick.current) {
      suppressClick.current = false
      e.preventDefault()
      e.stopPropagation()
      return
    }
    onSelect(id)
  }

  const xOf = (t: number) => TRACK_INSET + ((t - min) / span) * plotWidth

  const nowLabel = formatStoryTime(project.presentTime, project, 'year')
  const anchorLabel = formatStoryTime(0, project, 'year')
  const showNowPill = !extent.includesNow
  const showAnchorPill = !extent.includesAnchor
  const nowLeft = project.presentTime < min
  const anchorLeft = 0 < min
  const samePoint = Math.abs(project.presentTime - 0) < 1e-9
  const mergePills = showNowPill && showAnchorPill && (samePoint || nowLeft === anchorLeft)
  const pillLeft = samePoint ? nowLeft : (showNowPill ? nowLeft : anchorLeft)

  return (
    <div className="strip">
      {(showNowPill || showAnchorPill) && (
        <div className="strip-offrange">
          {mergePills ? (
            <button
              type="button"
              className={`strip-pill ${pillLeft ? 'left' : 'right'}`}
              onClick={() => { onForceNow(); onForceAnchor() }}
              title="Show Now and anchor on the strip"
            >
              {pillLeft ? <ArrowLeft size={12} /> : <ArrowRight size={12} />} Now / {anchorLabel}
              {' · '}
              {markerDeltaLabel(
                pillLeft
                  ? Math.min(project.presentTime, 0)
                  : Math.max(project.presentTime, 0),
                min,
                max,
              )}
            </button>
          ) : (
            <>
              {showNowPill && (
                <button
                  type="button"
                  className={`strip-pill ${nowLeft ? 'left' : 'right'}`}
                  onClick={onForceNow}
                  title="Show Now on the strip"
                >
                  {nowLeft ? <ArrowLeft size={12} /> : <ArrowRight size={12} />} Now · {nowLabel}
                  {' · '}
                  {markerDeltaLabel(project.presentTime, min, max)}
                </button>
              )}
              {showAnchorPill && (
                <button
                  type="button"
                  className={`strip-pill ${anchorLeft ? 'left' : 'right'}`}
                  onClick={onForceAnchor}
                  title="Show anchor on the strip"
                >
                  {anchorLeft ? <ArrowLeft size={12} /> : <ArrowRight size={12} />} {anchorLabel}
                  {' · '}
                  {markerDeltaLabel(0, min, max)}
                </button>
              )}
            </>
          )}
        </div>
      )}
      <div className="strip-scroll" ref={scroller}>
        <div className="strip-canvas" style={{ width: canvasWidth }}>
          <div className={`strip-axis-row mode-${ruler.mode}`}>
            <div className="strip-gutter-spacer" aria-hidden />
            <div className="strip-axis" style={{ width: trackWidth }}>
              {ruler.mode !== 'year' && (
                <div className="strip-axis-context">
                  <span className="strip-sticky-ctx">{stickyLabel}</span>
                  {ruler.context.map((tick) => (
                    <span
                      key={`ctx-${tick.t}`}
                      className="strip-tick is-context"
                      style={{ left: xOf(tick.t) }}
                    >
                      {tick.label}
                    </span>
                  ))}
                </div>
              )}
              <div className="strip-axis-fine">
                {ruler.fine.map((tick) => (
                  <span
                    key={`fine-${tick.kind}-${tick.t}`}
                    className={`strip-tick is-${tick.kind} ${tick.major ? 'is-major' : ''}`}
                    style={{ left: xOf(tick.t) }}
                  >
                    <i />
                    {tick.label}
                  </span>
                ))}
              </div>
              {extent.includesAnchor && (
                <span className="strip-marker anchor" style={{ left: xOf(0) }} title={project.anchorLabel || 'Anchor'}>
                  <b>{anchorLabel}</b>
                </span>
              )}
              {extent.includesNow && (
                <span
                  className="strip-marker now"
                  style={{ left: xOf(project.presentTime) }}
                  title="Now"
                >
                  <b>{project.calendarYear != null ? nowLabel : 'Now'}</b>
                </span>
              )}
            </div>
          </div>

          {timelines.length === 0 ? (
            <p className="hand empty-hint">All timelines are hidden.</p>
          ) : (
            <div className="strip-lanes" ref={lanesRef}>
              {timelines.map((tl) => {
                const laneEvents = events.filter((e) => e.timelineId === tl.id)
                const idToIndex = new Map(laneEvents.map((e, i) => [e.id, i]))
                const packed = laneLayouts.get(tl.id) ?? { rows: 1, rowOf: laneEvents.map(() => 0) }
                const occ = laneEvents.map((e) => {
                  const x0 = xOf(e.storyTime)
                  const x1 = e.endTime != null
                    ? xOf(stripRangeEnd(e.endTime, { month: e.endMonth, day: e.endDay }))
                    : undefined
                  return eventOccupancy(x0, x1, e.title)
                })
                const dragExtra = drag?.active && drag.targetTimelineId === tl.id
                  ? Math.max(0, drag.currentRow + 1 - packed.rows)
                  : 0
                const height = laneHeight(packed.rows + dragExtra)
                const allById = new Map(allEvents.map((e) => [e.id, e]))
                const laneHot = !!(drag?.active && drag.canChangeLane && drag.targetTimelineId === tl.id
                  && drag.targetTimelineId !== drag.timelineId)
                return (
                  <div
                    key={tl.id}
                    className={`strip-lane ${laneHot ? 'drag-target' : ''}`}
                    data-timeline-id={tl.id}
                    style={{
                      ['--lane-color' as string]: tl.color,
                      width: canvasWidth,
                      height,
                      minHeight: height,
                    }}
                  >
                    <div className="strip-lane-gutter" title={tl.name}>
                      <span>{tl.name}</span>
                    </div>
                    <div
                      className="strip-lane-track"
                      style={{ width: contentWidth }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('.strip-event-wrap')) return
                        onDeselect()
                      }}
                    >
                      {ruler.fine.map((tick) => (
                        <span
                          key={`g-${tl.id}-${tick.t}`}
                          className={`strip-gridline ${tick.major ? 'is-major' : ''}`}
                          style={{ left: xOf(tick.t) }}
                          aria-hidden
                        />
                      ))}
                      {focusParent && (
                        <div
                          className="strip-parent-band"
                          style={{
                            left: xOf(focusParent.storyTime),
                            width: Math.max(
                              BLOCK_MIN_W,
                              xOf(stripRangeEnd(
                                focusParent.endTime ?? focusParent.storyTime,
                                { month: focusParent.endMonth, day: focusParent.endDay },
                              )) - xOf(focusParent.storyTime),
                            ),
                          }}
                          aria-hidden
                        />
                      )}
                      {showNested && laneEvents.map((ev, i) => {
                        if (!ev.parentId) return null
                        const pi = idToIndex.get(ev.parentId)
                        if (pi == null) return null
                        const parentRow = packed.rowOf[pi] ?? 0
                        const childRow = packed.rowOf[i] ?? 0
                        if (childRow <= parentRow) return null
                        const x0 = xOf(ev.storyTime)
                        const top = 8 + parentRow * CARD_H + BLOCK_H - 4
                        const bot = 8 + childRow * CARD_H
                        const h = Math.max(bot - top, 0)
                        if (h < 2) return null
                        return (
                          <span
                            key={`link-${ev.id}`}
                            className="strip-nest-link"
                            style={{ left: x0, top, height: h }}
                            aria-hidden
                          />
                        )
                      })}
                      {drag?.active && drag.targetTimelineId === tl.id && (
                        <span
                          className="strip-row-guide"
                          style={{ top: 8 + drag.currentRow * CARD_H + BLOCK_H / 2 }}
                          aria-hidden
                        />
                      )}
                      {laneEvents.map((ev, i) => {
                        const parentEv = ev.parentId ? allById.get(ev.parentId) : undefined
                        const outWarns = checkChildInParent(ev, parentEv ?? focusParent)
                        const warns = [
                          ...checkEvent(ev, charactersById, project),
                          ...outWarns,
                        ]
                        const packedRow = packed.rowOf[i] ?? 0
                        const dragging = drag?.active && drag.id === ev.id
                        const row = dragging ? drag.currentRow : packedRow
                        const slot = occ[i]
                        const x0 = xOf(ev.storyTime)
                        const isBlock = slot.kind === 'block'
                        const x1 = isBlock && ev.endTime != null
                          ? xOf(stripRangeEnd(ev.endTime, { month: ev.endMonth, day: ev.endDay }))
                          : x0
                        const barW = isBlock ? Math.max(x1 - x0, BLOCK_MIN_W) : 0
                        const startParts = { month: ev.startMonth, day: ev.startDay }
                        const endParts = { month: ev.endMonth, day: ev.endDay }
                        const rangeText = formatStoryRange(
                          ev.storyTime, ev.endTime, project, display, ev.approximate,
                          startParts, endParts,
                        )
                        const tip = `${ev.title} · ${rangeText}`
                        const top = 8 + row * CARD_H
                        const nested = descendantIdsOf(ev.id, allEvents).size
                        const kids = isBlock ? directChildrenOf(ev.id, allEvents) : []
                        const depth = nestDepthOf(ev, allById, focusParent?.id)
                        const nestCls = depth > 0 ? `is-nested nest-d${Math.min(depth, 4)}` : ''
                        const outCls = outWarns.length > 0 ? 'is-out-of-parent' : ''
                        const dragCls = dragging ? 'is-dragging' : ''
                        const ptr = {
                          'data-event-id': ev.id,
                          onPointerDown: (e: ReactPointerEvent) => onEventPointerDown(e, ev, packedRow),
                          onPointerMove: onEventPointerMove,
                          onPointerUp: (e: ReactPointerEvent) => onEventPointerUp(e, ev),
                          onPointerCancel: onEventPointerCancel,
                        }
                        if (!isBlock) {
                          return (
                            <div
                              key={ev.id}
                              className={`strip-event-wrap is-marker ${nestCls} ${outCls} ${dragCls} ${ev.id === selectedId ? 'on' : ''}`}
                              style={{ left: x0, top }}
                              {...ptr}
                            >
                              <button
                                type="button"
                                className="strip-pin"
                                title={tip}
                                onClick={(e) => onEventClick(e, ev.id)}
                              >
                                <span className="strip-pin-stem" aria-hidden />
                                <span className="strip-pin-head" aria-hidden />
                                <span className="strip-pin-label">
                                  <strong>{ev.title}</strong>
                                  <em>{rangeText}</em>
                                </span>
                                {warns.length > 0 && (
                                  <span className="wax-seal" title={warns.join('\n')}>{warns.length}</span>
                                )}
                              </button>
                            </div>
                          )
                        }
                        return (
                          <div
                            key={ev.id}
                            className={`strip-event-wrap is-block ${slot.titleOutside ? 'title-out' : ''} ${nestCls} ${outCls} ${dragCls} ${ev.id === selectedId ? 'on' : ''}`}
                            style={{ left: x0, top }}
                            {...ptr}
                          >
                            <button
                              type="button"
                              className="strip-block"
                              title={tip}
                              style={{ width: barW }}
                              onClick={(e) => onEventClick(e, ev.id)}
                              onDoubleClick={(e) => {
                                e.preventDefault()
                                if (suppressClick.current) return
                                onEnterBlock(ev.id)
                              }}
                            >
                              <span className="strip-block-fill">
                                {!slot.titleOutside && (
                                  <span className="strip-block-inner">
                                    <strong>{ev.title}</strong>
                                    {barW >= 72 && <em>{rangeText}</em>}
                                  </span>
                                )}
                                {kids.length > 0 && (
                                  <span className="strip-child-ticks" aria-hidden>
                                    {kids.map((k) => {
                                      const rel = (k.storyTime - ev.storyTime)
                                        / Math.max((ev.endTime ?? ev.storyTime) - ev.storyTime, 1e-9)
                                      const pct = Math.min(100, Math.max(0, rel * 100))
                                      return <i key={k.id} style={{ left: `${pct}%` }} />
                                    })}
                                  </span>
                                )}
                              </span>
                              {nested > 0 && (
                                <span
                                  className="strip-nest-badge"
                                  title="Open as timeline"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onEnterBlock(ev.id)
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.stopPropagation()
                                      e.preventDefault()
                                      onEnterBlock(ev.id)
                                    }
                                  }}
                                  role="button"
                                  tabIndex={0}
                                >
                                  <ChevronRight size={12} />{nested}
                                </span>
                              )}
                              {warns.length > 0 && (
                                <span className="wax-seal" title={warns.join('\n')}>{warns.length}</span>
                              )}
                            </button>
                            {slot.titleOutside && (
                              <button
                                type="button"
                                className="strip-block-out"
                                title={tip}
                                style={{ left: barW + 6 }}
                                onClick={(e) => onEventClick(e, ev.id)}
                              >
                                <strong>{ev.title}</strong>
                                <em>{rangeText}</em>
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function BinderView({
  project, events, timelinesById, charactersById, display, selectedId, onSelect,
}: {
  project: Project
  events: StoryEvent[]
  timelinesById: Map<ID, Timeline>
  charactersById: Map<ID, Character>
  display: TimeMode
  selectedId?: string
  onSelect: (id: ID) => void
}) {
  const [page, setPage] = useState(0)
  const sorted = events
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const safePage = Math.min(page, pages - 1)
  const slice = sorted.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  useEffect(() => {
    if (page > pages - 1) setPage(Math.max(0, pages - 1))
  }, [page, pages])

  if (sorted.length === 0) {
    return (
      <div className="coming">
        <h2>Binder</h2>
        <p className="hand">No events on these pages yet.</p>
      </div>
    )
  }

  return (
    <div className="binder">
      <div className="binder-nav">
        <Button disabled={safePage <= 0} onClick={() => setPage((p) => p - 1)}>Prev</Button>
        <span className="binder-page">page {safePage + 1} / {pages}</span>
        <Button disabled={safePage >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</Button>
      </div>
      <div className="binder-grid">
        {slice.map((ev, i) => {
          const tl = timelinesById.get(ev.timelineId)
          const warns = checkEvent(ev, charactersById, project)
          const rot = stableRot(ev.id)
          const n = safePage * PAGE_SIZE + i + 1
          return (
            <button
              key={ev.id}
              type="button"
              className={`polaroid ${ev.id === selectedId ? 'on' : ''}`}
              style={{ transform: `rotate(${rot}deg)` }}
              onClick={() => onSelect(ev.id)}
            >
              <span className="polaroid-tape" aria-hidden />
              <span className="polaroid-num">{n}</span>
              <span className="polaroid-tab" style={{ background: tl?.color ?? 'var(--accent)' }} title={tl?.name} />
              <span className="polaroid-body">
                <strong>{ev.title}</strong>
                <em className="polaroid-when">
                  <span className={`polaroid-kind ${ev.endTime != null ? 'is-block' : 'is-marker'}`} aria-hidden />
                  {formatStoryRange(
                    ev.storyTime, ev.endTime, project, display, ev.approximate,
                    { month: ev.startMonth, day: ev.startDay },
                    { month: ev.endMonth, day: ev.endDay },
                  )}
                </em>
                <span className="polaroid-monos">
                  {ev.characterIds.slice(0, 4).map((id) => {
                    const c = charactersById.get(id)
                    return c ? <span key={id}>{monogram(c.name)}</span> : null
                  })}
                </span>
              </span>
              {warns.length > 0 && (
                <span className="wax-seal" title={warns.join('\n')}>{warns.length}</span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function EventReferences({ projectId, eventId }: { projectId: ID; eventId: ID }) {
  const refs = useLiveQuery(
    () => listNotesForLinked(projectId, eventId),
    [projectId, eventId],
    [],
  )
  if (refs.length === 0) return null
  return (
    <Field label="Linked notes" as="div">
      <div className="tl-ref-chips">
        {refs.map((r) => (
          <Link key={r.id} to={`/p/${projectId}/references/${r.id}`} className="tl-chip">
            {noteLabel(r)}
          </Link>
        ))}
      </div>
    </Field>
  )
}

function EventEditor({
  project, event, draft, timelines, events, characters, display, focusId,
  justAdded, onClose, onCreated, onAddAnother, onDeleted, onEnterBlock,
}: {
  project: Project
  event: StoryEvent | null
  draft: { timelineId: ID; storyTime: number; shape: 'marker' | 'block'; parentId?: ID } | null
  timelines: Timeline[]
  events: StoryEvent[]
  characters: Character[]
  display: TimeMode
  focusId?: ID
  onClose: () => void
  /** This event was added a moment ago from the same panel. */
  justAdded: boolean
  onCreated: (id: ID) => void
  onAddAnother: (shape: 'marker' | 'block', timelineId: ID) => void
  onDeleted: () => void
  onEnterBlock: (id: ID) => void
}) {
  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const evById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events])
  const [title, setTitle] = useState(event?.title ?? 'Untitled')
  const [timelineId, setTimelineId] = useState(event?.timelineId ?? draft?.timelineId ?? timelines[0]?.id ?? '')
  const [parentId, setParentId] = useState<ID | undefined>(event?.parentId ?? draft?.parentId)
  const [inputMode, setInputMode] = useState<TimeMode>(display)
  const initialShape: 'marker' | 'block' = event
    ? (event.endTime != null ? 'block' : 'marker')
    : (draft?.shape ?? 'marker')
  const [shape, setShape] = useState<'marker' | 'block'>(initialShape)
  const startT = event?.storyTime ?? draft?.storyTime ?? 0
  const [storyTime, setStoryTime] = useState(startT)
  const [endTime, setEndTime] = useState<number | undefined>(
    event?.endTime ?? (initialShape === 'block' ? startT + 1 : undefined),
  )
  const [startMonth, setStartMonth] = useState<number | undefined>(event?.startMonth)
  const [startDay, setStartDay] = useState<number | undefined>(event?.startDay)
  const [endMonth, setEndMonth] = useState<number | undefined>(event?.endMonth)
  const [endDay, setEndDay] = useState<number | undefined>(event?.endDay)
  const [approximate, setApproximate] = useState(event?.approximate ?? false)
  const [notes, setNotes] = useState(event?.notes ?? '')
  const [characterIds, setCharacterIds] = useState<ID[]>(event?.characterIds ?? [])
  const [charQuery, setCharQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const startParts = { month: startMonth, day: startDay }
  const endParts = { month: endMonth, day: endDay }
  const rangeError = shape === 'block'
    ? (endTime == null
      ? 'Until is required'
      : endTime <= storyTime
        ? 'Until must be after From'
        : null)
    : null
  const savedEnd = shape === 'marker' || rangeError ? undefined : endTime
  const preview = formatStoryRange(
    storyTime, savedEnd, project, display, approximate, startParts,
    shape === 'block' ? endParts : undefined,
  )
  const duration = savedEnd != null
    ? Math.round((savedEnd - storyTime) * 10) / 10
    : null
  const nestedCount = event ? descendantIdsOf(event.id, events).size : 0
  const parentEvent = parentId ? evById.get(parentId) : undefined
  const parentOptions = events.filter((e) => {
    if (!isBlockEvent(e)) return false
    if (e.timelineId !== timelineId) return false
    if (event && (e.id === event.id || wouldCreateCycle(event.id, e.id, events))) return false
    return true
  })
  const warnings = [
    ...checkEvent(
      { storyTime, endTime: savedEnd, approximate, characterIds },
      byId,
      project,
    ),
    ...checkChildInParent({ storyTime, endTime: savedEnd }, parentEvent),
  ]

  const clearEndPrecision = () => {
    setEndMonth(undefined)
    setEndDay(undefined)
  }

  const setShapeMode = (next: 'marker' | 'block') => {
    if (next === shape) return
    setShape(next)
    if (next === 'marker') {
      setEndTime(undefined)
      clearEndPrecision()
      if (event) {
        void updateEvent(event.id, {
          endTime: undefined, endMonth: undefined, endDay: undefined,
        })
      }
      return
    }
    const until = storyTimeYear(storyTime) + 1
    setEndTime(until)
    clearEndPrecision()
    if (event) {
      void updateEvent(event.id, {
        endTime: until, endMonth: undefined, endDay: undefined,
      })
    }
  }

  const persist = async (patch?: Partial<StoryEvent>) => {
    if (!timelineId || rangeError) return false
    setSaving(true)
    let adding = false
    try {
      const startPrec = {
        startMonth: startMonth,
        startDay: startMonth != null ? startDay : undefined,
      }
      const endPrec = shape === 'block' && savedEnd != null
        ? {
          endMonth: endMonth,
          endDay: endMonth != null ? endDay : undefined,
        }
        : { endMonth: undefined, endDay: undefined }
      if (event) {
        await updateEvent(event.id, {
          title: title.trim() || 'Untitled',
          timelineId,
          storyTime,
          endTime: savedEnd,
          parentId,
          ...startPrec,
          ...endPrec,
          approximate,
          notes,
          characterIds,
          ...patch,
        })
      } else {
        const created = await createEvent({
          projectId: project.id,
          timelineId,
          title: title.trim() || 'Untitled',
          storyTime,
          endTime: savedEnd,
          startMonth: startPrec.startMonth,
          startDay: startPrec.startDay,
          endMonth: endPrec.endMonth,
          endDay: endPrec.endDay,
          parentId: parentId ?? focusId,
          approximate,
          notes,
          characterIds,
        })
        // Stay busy until the panel switches to the new event, so it can't be added twice.
        adding = true
        onCreated(created.id)
      }
      return true
    } finally {
      if (!adding) setSaving(false)
    }
  }

  const filtered = characters
    .filter((c) => {
      if (characterIds.includes(c.id)) return false
      const q = charQuery.trim().toLowerCase()
      if (!q) return true
      return c.name.toLowerCase().includes(q) || c.aliases.some((a) => a.toLowerCase().includes(q))
    })
    .slice()
    .sort((a, b) => Number(isPlaceholder(a)) - Number(isPlaceholder(b)) || a.name.localeCompare(b.name))

  // A new event is only stored on "Add", so ask before dropping what was typed.
  const leave = () => {
    const typed = (title.trim() && title !== 'Untitled') || notes.trim() || characterIds.length > 0
    if (event || !typed || confirm('Discard this new event?')) onClose()
  }

  return (
    <div className="tl-editor-veil" onClick={leave}>
      <aside
        className="tl-editor parchment-card"
        onClick={(e) => e.stopPropagation()}
        onChange={() => setSaved(false)}
      >
        <div className="tl-editor-head">
          <h2>
            {event ? `Edit ${shape}` : `New ${shape}`}
            {event && <AlertBadge projectId={project.id} sourceId={event.id} />}
          </h2>
          <Button onClick={leave}>Close</Button>
        </div>

        {event && justAdded && (
          <div className="tl-added" role="status">
            <span>Added. You are now editing it.</span>
            <Button onClick={() => onAddAnother(shape, timelineId)}>Add another</Button>
          </div>
        )}

        <Field label="Title">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { if (event) persist() }}
          />
        </Field>

        <Field label="Timeline">
          <Select
            value={timelineId}
            onChange={(e) => {
              const next = e.target.value
              setTimelineId(next)
              if (parentId) {
                const p = evById.get(parentId)
                if (p && p.timelineId !== next) setParentId(undefined)
              }
              if (event) {
                void updateEvent(event.id, {
                  timelineId: next,
                  ...(parentId && evById.get(parentId)?.timelineId !== next
                    ? { parentId: undefined }
                    : {}),
                })
              }
            }}
          >
            {timelines.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>

        <Field label="Part of">
          <Select
            value={parentId ?? ''}
            onChange={(e) => {
              const v = e.target.value || undefined
              setParentId(v)
              if (v) {
                const p = evById.get(v)
                if (p) setTimelineId(p.timelineId)
              }
              if (event) {
                void updateEvent(event.id, { parentId: v }).catch(() => {
                  setParentId(event.parentId)
                })
              }
            }}
          >
            <option value="">None (top level)</option>
            {parentOptions.map((b) => (
              <option key={b.id} value={b.id}>{b.title}</option>
            ))}
          </Select>
        </Field>

        {event && (
          <Field label="Row" as="div" className="tl-row-field">
            <div className="tl-row-ctrl">
              <span className="hint">
                {event.row == null ? 'Auto' : event.row}
              </span>
              {event.row != null && (
                <Button
                  className="linkish"
                  onClick={() => void updateEvent(event.id, { row: undefined })}
                >
                  Reset to auto
                </Button>
              )}
            </div>
          </Field>
        )}

        {event && shape === 'block' && (
          <div className="tl-nest-actions">
            <p className="tl-contains">Contains {nestedCount} event{nestedCount === 1 ? '' : 's'}</p>
            <Button onClick={() => onEnterBlock(event.id)}>
              Open as timeline
            </Button>
          </div>
        )}

        <div className="tl-time-block">
          <div className="tl-seg tl-shape-seg">
            <button type="button" className={shape === 'marker' ? 'on' : ''} onClick={() => setShapeMode('marker')}>
              Marker · one year
            </button>
            <button type="button" className={shape === 'block' ? 'on' : ''} onClick={() => setShapeMode('block')}>
              Block · start → end
            </button>
          </div>
          <div className="tl-time-row">
            <div className="tl-seg">
              <button type="button" className={inputMode === 'year' ? 'on' : ''} onClick={() => setInputMode('year')}>Year</button>
              <button type="button" className={inputMode === 'ago' ? 'on' : ''} onClick={() => setInputMode('ago')}>Years ago</button>
            </div>
            {shape === 'marker' ? (
              <Field label={inputMode === 'year' ? 'Year' : 'Years ago'}>
                <YearInput
                  value={storyTime}
                  project={project}
                  mode={inputMode}
                  showPrecision={inputMode === 'year'}
                  month={startMonth}
                  day={startDay}
                  onChange={(v) => setStoryTime(v ?? 0)}
                  onPrecisionChange={(p) => {
                    setStartMonth(p.month)
                    setStartDay(p.day)
                  }}
                  onCommit={(v, parts) => {
                    if (!event) return
                    const st = v ?? 0
                    setStoryTime(st)
                    const sm = parts?.month
                    const sd = parts?.month != null ? parts.day : undefined
                    setStartMonth(sm)
                    setStartDay(sd)
                    void updateEvent(event.id, {
                      storyTime: st,
                      startMonth: sm,
                      startDay: sd,
                      endTime: undefined,
                      endMonth: undefined,
                      endDay: undefined,
                    })
                  }}
                />
              </Field>
            ) : (
              <>
                <Field label={inputMode === 'year' ? 'From' : 'From (years ago)'}>
                  <YearInput
                    value={storyTime}
                    project={project}
                    mode={inputMode}
                    showPrecision={inputMode === 'year'}
                    month={startMonth}
                    day={startDay}
                    onChange={(v) => setStoryTime(v ?? 0)}
                    onPrecisionChange={(p) => {
                      setStartMonth(p.month)
                      setStartDay(p.day)
                    }}
                    onCommit={(v, parts) => {
                      if (!event) return
                      const st = v ?? 0
                      setStoryTime(st)
                      const sm = parts?.month
                      const sd = parts?.month != null ? parts.day : undefined
                      setStartMonth(sm)
                      setStartDay(sd)
                      const end = endTime != null && endTime > st ? endTime : storyTimeYear(st) + 1
                      setEndTime(end)
                      void updateEvent(event.id, {
                        storyTime: st,
                        startMonth: sm,
                        startDay: sd,
                        endTime: end,
                      })
                    }}
                  />
                </Field>
                <Field label={inputMode === 'year' ? 'Until' : 'Until (years ago)'}>
                  <YearInput
                    value={endTime}
                    project={project}
                    mode={inputMode}
                    showPrecision={inputMode === 'year'}
                    month={endMonth}
                    day={endDay}
                    onChange={(v) => setEndTime(v)}
                    onPrecisionChange={(p) => {
                      setEndMonth(p.month)
                      setEndDay(p.day)
                    }}
                    onCommit={(v, parts) => {
                      if (!event) return
                      setEndTime(v)
                      const em = parts?.month
                      const ed = parts?.month != null ? parts.day : undefined
                      setEndMonth(em)
                      setEndDay(ed)
                      if (v == null || v <= storyTime) return
                      void updateEvent(event.id, {
                        endTime: v,
                        endMonth: em,
                        endDay: ed,
                      })
                    }}
                  />
                </Field>
              </>
            )}
            <label className="tl-approx">
              <input
                type="checkbox"
                checked={approximate}
                onChange={(e) => {
                  setApproximate(e.target.checked)
                  if (event) updateEvent(event.id, { approximate: e.target.checked })
                }}
              />
              Approximate
            </label>
          </div>
          {rangeError && <p className="tl-range-error" role="alert">{rangeError}</p>}
          {shape === 'block' && duration != null && !rangeError && (
            <p className="tl-duration">{duration === 1 ? '1 year' : `${duration} years`}</p>
          )}
          <p className="tl-preview">{preview}</p>
        </div>

        <Field label="Notes">
          <Textarea
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => { if (event) persist({ notes }) }}
          />
        </Field>

        {event && <EventReferences projectId={project.id} eventId={event.id} />}

        <div className="tl-chars">
          <span className="field"><span>Linked characters</span></span>
          <div className="tl-char-chips">
            {characterIds.map((id) => {
              const c = byId.get(id)
              if (!c) return null
              return (
                <button
                  key={id}
                  type="button"
                  className="tl-chip"
                  onClick={() => {
                    const next = characterIds.filter((x) => x !== id)
                    setCharacterIds(next)
                    if (event) updateEvent(event.id, { characterIds: next })
                  }}
                >
                  {c.name} <X size={14} />
                </button>
              )
            })}
          </div>
          <Field label="Search characters" hideLabel>
            <Input
              value={charQuery}
              onChange={(e) => setCharQuery(e.target.value)}
              placeholder="Search characters…"
            />
          </Field>
          {charQuery.trim() && (
            <ul className="tl-char-pick">
              {filtered.slice(0, 8).map((c) => (
                <li key={c.id}>
                  <Button
                    className={isPlaceholder(c) ? 'tl-char-placeholder' : ''}
                    onClick={() => {
                      const next = [...characterIds, c.id]
                      setCharacterIds(next)
                      setCharQuery('')
                      if (event) updateEvent(event.id, { characterIds: next })
                    }}
                  >
                    {c.name}{isPlaceholder(c) ? ' · placeholder' : ''}
                  </Button>
                </li>
              ))}
              {filtered.length === 0 && <li className="hand empty-hint">No matches.</li>}
            </ul>
          )}
        </div>

        {warnings.length > 0 && (
          <ul className="tl-warnings" role="alert">
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        )}

        {saved && <p className="tl-saved hand" role="status">Changes saved.</p>}

        <div className="card-actions">
          {event ? (
            <Button
              variant="danger"
              onClick={async () => {
                if (!confirm(`Delete event "${event.title}"?`)) return
                const n = descendantIdsOf(event.id, events).size
                if (n > 0) {
                  const delAll = confirm(
                    `Delete the ${n} event${n === 1 ? '' : 's'} inside too?\n\nOK = Delete all\nCancel = Keep them (move up a level)`,
                  )
                  if (delAll) await deleteEventSubtree(event.id)
                  else await deleteEventKeepChildren(event.id)
                } else {
                  await deleteEventKeepChildren(event.id)
                }
                onDeleted()
              }}
            >
              Delete
            </Button>
          ) : (
            <Button onClick={leave}>Cancel</Button>
          )}
          {!event && (
            <Button variant="primary" disabled={saving || !timelineId || !!rangeError} onClick={() => persist()}>
              Add {shape}
            </Button>
          )}
          {event && (
            <Button variant="primary" disabled={saving || !!rangeError} onClick={async () => { if (await persist()) setSaved(true) }}>
              Save changes
            </Button>
          )}
        </div>
      </aside>
    </div>
  )
}
