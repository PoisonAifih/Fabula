import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { listCharacters } from '../../db/characters'
import { db } from '../../db/db'
import {
  createEvent, createTimeline, deleteEvent, deleteTimeline,
  listEvents, listTimelines, updateEvent, updateTimeline,
} from '../../db/timelines'
import type { Character, ID, Project, StoryEvent, Timeline } from '../../db/schema'
import { checkEvent, isPlaceholder } from '../../lib/checks'
import { monogram } from '../../lib/portrait'
import YearInput from '../../components/YearInput'
import {
  MONTH_NAMES_SHORT, datePartsToStoryTime, daysInMonth, formatStoryRange, formatStoryTime,
  fromDisplayYear, storyTimeYear, stripRangeEnd, toDisplayYear, type TimeMode,
} from '../../lib/time'
import {
  BLOCK_MIN_W, CARD_H, CARD_PAD_X, LANE_GUTTER, TRACK_INSET, computeTimeExtent,
  eventOccupancy, laneHeight, packLaneRows,
} from './extent'
import './timelines.css'

const DISPLAY_KEY = 'fabula.timeDisplay'
const PAGE_SIZE = 6
const PX_FLOOR_CAP = 4
const PX_MAX = 200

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

function stableRot(id: string) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return (Math.abs(h) % 9) - 4
}

function niceStep(span: number, widthPx = 880) {
  if (span <= 0) return 1
  const target = Math.max(6, Math.min(12, Math.round(widthPx / 110)))
  const rough = span / target
  if (!(rough > 0) || !Number.isFinite(rough)) return 1
  const mag = 10 ** Math.floor(Math.log10(rough))
  for (const m of [1, 2, 5, 10]) {
    if (m * mag >= rough) return m * mag
  }
  return 10 * mag
}

function ticks(min: number, max: number, widthPx = 880) {
  const step = niceStep(max - min, widthPx)
  const start = Math.ceil(min / step) * step
  const out: number[] = []
  const nMax = Math.ceil((max - start) / step) + 2
  for (let i = 0; i < nMax; i++) {
    const t = start + i * step
    if (t > max + 1e-9) break
    out.push(Math.round(t * 1000) / 1000)
  }
  return out
}

type AxisTick = { t: number; label: string; kind: 'year' | 'month' | 'day' }

function monthStoryTicks(
  min: number,
  max: number,
  project: Project,
  pxPerYear: number,
): AxisTick[] {
  const out: AxisTick[] = []
  const y0 = storyTimeYear(min) - 1
  const y1 = storyTimeYear(max) + 1
  const showDays = pxPerYear / 365 >= 40
  for (let y = y0; y <= y1; y++) {
    const displayY = toDisplayYear(y, project)
    for (let m = 1; m <= 12; m++) {
      const t = datePartsToStoryTime(displayY, m, 1, project)
      if (t < min - 1e-9 || t > max + 1e-9) continue
      out.push({ t, label: MONTH_NAMES_SHORT[m - 1], kind: 'month' })
      if (!showDays) continue
      const dim = daysInMonth(displayY, m)
      for (let d = 2; d <= dim; d++) {
        const dt = datePartsToStoryTime(displayY, m, d, project)
        if (dt < min - 1e-9 || dt > max + 1e-9) continue
        out.push({ t: dt, label: String(d), kind: 'day' })
      }
    }
  }
  return out
}

function minZoomFor(fitPx: number) {
  return Math.min(fitPx, PX_FLOOR_CAP)
}

function clampPx(n: number, fitPx: number) {
  return Math.min(PX_MAX, Math.max(minZoomFor(fitPx), n))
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
  const navigate = useNavigate()
  const timelines = useLiveQuery(() => listTimelines(project.id), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!eventId) return { id: null as ID | null, ev: null as StoryEvent | null }
    const ev = await db.events.get(eventId)
    return { id: eventId, ev: ev && !ev.deletedAt ? ev : null }
  }, [eventId])

  const [display, setDisplay] = useState<TimeMode>(loadDisplayMode)
  const [view, setView] = useState<'strip' | 'binder'>('strip')
  const [hidden, setHidden] = useState<Set<ID>>(new Set())
  const [draft, setDraft] = useState<{ timelineId: ID; storyTime: number; shape: 'marker' | 'block' } | null>(null)
  const [pxPerYear, setPxPerYear] = useState(24)
  const [fitKey, setFitKey] = useState(0)
  const [forceNow, setForceNow] = useState(false)
  const [forceAnchor, setForceAnchor] = useState(false)
  const stripCtl = useRef<{ zoom: (factor: number) => void } | null>(null)

  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const tlById = useMemo(() => new Map(timelines.map((t) => [t.id, t])), [timelines])
  const visible = timelines.filter((t) => !hidden.has(t.id))
  const visibleEvents = events.filter((e) => !hidden.has(e.timelineId))

  const requestFit = () => {
    setForceNow(false)
    setForceAnchor(false)
    setFitKey((k) => k + 1)
  }

  const routedReady = routed !== undefined && routed.id === (eventId ?? null)
  const routedEvent = routedReady ? routed.ev : undefined
  const selected: StoryEvent | null = !eventId
    ? null
    : (routedEvent ?? events.find((e) => e.id === eventId) ?? null)

  useEffect(() => {
    if (draft && selected) setDraft(null)
  }, [draft, selected])

  if (routedReady && eventId && routed.ev === null && !draft) {
    return <Navigate to={`/p/${project.id}/timelines`} replace />
  }

  const setMode = (mode: TimeMode) => {
    setDisplay(mode)
    saveDisplayMode(mode)
  }

  const openEvent = (id: ID) => {
    setDraft(null)
    navigate(`/p/${project.id}/timelines/${id}`)
  }

  const closeEditor = () => {
    setDraft(null)
    navigate(`/p/${project.id}/timelines`)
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
    const extent = computeTimeExtent(
      eventTimes(visibleEvents),
      project.presentTime,
      { forceNow, forceAnchor, anchor: 0 },
    )
    const now = project.presentTime
    if (now >= extent.min && now <= extent.max) return now
    return Math.round(((extent.min + extent.max) / 2) * 10) / 10
  }

  const startDraft = async (shape: 'marker' | 'block' = 'marker', timelineId?: ID) => {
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
    navigate(`/p/${project.id}/timelines`)
  }

  return (
    <div className={`timelines ${selected || draft ? 'has-editor' : ''}`}>
      <div className="tl-top">
        <div className="tl-top-row">
          <h2 className="section-label"><em>⧗</em> Timelines</h2>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await createTimeline(project.id, `Timeline ${timelines.length + 1}`)
            }}
          >
            + New timeline
          </button>
          <div className="tl-split">
            <button type="button" className="btn primary" onClick={() => startDraft('marker')}>+ Marker</button>
            <button type="button" className="btn primary" onClick={() => startDraft('block')}>+ Block</button>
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
          </div>
          {view === 'strip' && timelines.length > 0 && (
            <div className="tl-top-group">
              <button type="button" className="btn" onClick={() => stripCtl.current?.zoom(1.25)}>Zoom in</button>
              <button type="button" className="btn" onClick={() => stripCtl.current?.zoom(1 / 1.25)}>Zoom out</button>
              <button type="button" className="btn" onClick={requestFit}>Fit</button>
              <span className="hint">Ctrl + scroll to zoom</span>
            </div>
          )}
        </div>

        {timelines.length === 0 ? (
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
                <input
                  className="tl-name"
                  defaultValue={t.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim()
                    if (name && name !== t.name) updateTimeline(t.id, { name })
                    else e.target.value = t.name
                  }}
                />
                <button type="button" className="btn tl-icon" title="Move left" onClick={() => moveTimeline(t.id, -1)}>←</button>
                <button type="button" className="btn tl-icon" title="Move right" onClick={() => moveTimeline(t.id, 1)}>→</button>
                <button
                  type="button"
                  className="btn tl-icon"
                  title="Add marker on this timeline"
                  onClick={() => startDraft('marker', t.id)}
                >
                  +
                </button>
                <input
                  type="color"
                  className="tl-color"
                  value={t.color}
                  title="Color"
                  onChange={(e) => updateTimeline(t.id, { color: e.target.value })}
                />
                <button
                  type="button"
                  className="btn tl-icon danger-ghost"
                  title="Delete"
                  onClick={async () => {
                    if (!confirm(`Delete timeline "${t.name}" and its events?`)) return
                    await deleteTimeline(t.id)
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="tl-body">
        <div className="tl-main">
          {timelines.length === 0 ? (
            <div className="coming">
              <h2>Timelines</h2>
              <p className="hand">Add a timeline, or press + Marker / + Block to start one.</p>
            </div>
          ) : view === 'strip' ? (
            <StripView
              project={project}
              timelines={visible}
              events={visibleEvents}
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
            />
          ) : (
            <BinderView
              project={project}
              events={visibleEvents}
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
            key={eventId ?? `draft-${draft?.timelineId}-${draft?.storyTime}-${draft?.shape}`}
            project={project}
            event={selected ?? null}
            draft={selected ? null : draft}
            timelines={timelines}
            characters={characters}
            display={display}
            onClose={closeEditor}
            onCreated={(id) => {
              navigate(`/p/${project.id}/timelines/${id}`)
            }}
            onDeleted={closeEditor}
          />
        )}
      </div>
    </div>
  )
}

function StripView({
  project, timelines, events, charactersById, display, pxPerYear, setPxPerYear, fitKey,
  ctlRef, forceNow, forceAnchor, onForceNow, onForceAnchor, selectedId, onSelect, onDeselect,
}: {
  project: Project
  timelines: Timeline[]
  events: StoryEvent[]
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
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const userZoomed = useRef(false)
  const pendingScroll = useRef<number | null>(null)
  const [viewW, setViewW] = useState(880)
  const times = useMemo(
    () => events.flatMap((e) => {
      if (e.endTime == null) return [e.storyTime]
      return [e.storyTime, stripRangeEnd(e.endTime, { month: e.endMonth, day: e.endDay })]
    }),
    [events],
  )
  const extent = useMemo(
    () => computeTimeExtent(times, project.presentTime, { forceNow, forceAnchor, anchor: 0 }),
    [times, project.presentTime, forceNow, forceAnchor],
  )
  const { min, max } = extent
  const span = Math.max(max - min, 1)
  const plotWidth = Math.max(span * pxPerYear, 240)
  const trackWidth = plotWidth + TRACK_INSET * 2
  const contentWidth = trackWidth + CARD_PAD_X
  const canvasWidth = LANE_GUTTER + contentWidth
  const axisTicks: AxisTick[] = (() => {
    if (pxPerYear >= 400) return monthStoryTicks(min, max, project, pxPerYear)
    const years = project.calendarYear != null
      ? ticks(toDisplayYear(min, project), toDisplayYear(max, project), viewW)
        .map((d) => fromDisplayYear(d, project))
      : ticks(min, max, viewW)
    return years.map((t) => ({
      t,
      label: formatStoryTime(t, project, display),
      kind: 'year' as const,
    }))
  })()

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
    setPxPerYear(clampPx(fitPx, fitPx))
    pendingScroll.current = 0
    return true
  }, [measureFitPx, setPxPerYear])
  const fitRef = useRef(fitToWidth)
  fitRef.current = fitToWidth

  const zoomAt = useCallback((factor: number, clientX?: number) => {
    const el = scroller.current
    const fitPx = measureFitPx()
    if (!el || fitPx == null) return
    const next = clampPx(pxPerYear * factor, fitPx)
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
  }, [measureFitPx, pxPerYear, setPxPerYear])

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
    const syncW = () => setViewW(el.clientWidth)
    syncW()
    const ro = new ResizeObserver(syncW)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const delta = e.deltaY > 0 ? 0.9 : 1.1
      zoomAt(delta, e.clientX)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  useEffect(() => {
    if (userZoomed.current) return
    const t = window.setTimeout(() => { fitRef.current() }, 80)
    return () => window.clearTimeout(t)
  }, [min, max, project.calendarYear, project.presentTime])

  useEffect(() => {
    if (fitKey === 0) return
    userZoomed.current = false
    fitRef.current()
  }, [fitKey])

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
              {pillLeft ? '←' : '→'} Now / {anchorLabel}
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
                  {nowLeft ? '←' : '→'} Now · {nowLabel}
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
                  {anchorLeft ? '←' : '→'} {anchorLabel}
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
          <div className="strip-axis-row">
            <div className="strip-gutter-spacer" aria-hidden />
            <div className="strip-axis" style={{ width: trackWidth }}>
              {axisTicks.map((tick) => (
                <span
                  key={`${tick.kind}-${tick.t}`}
                  className={`strip-tick is-${tick.kind}`}
                  style={{ left: xOf(tick.t) }}
                >
                  <i />
                  {tick.label}
                </span>
              ))}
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
            <div className="strip-lanes">
              {timelines.map((tl) => {
                const laneEvents = events.filter((e) => e.timelineId === tl.id)
                const occ = laneEvents.map((e) => {
                  const x0 = xOf(e.storyTime)
                  const x1 = e.endTime != null
                    ? xOf(stripRangeEnd(e.endTime, { month: e.endMonth, day: e.endDay }))
                    : undefined
                  return eventOccupancy(x0, x1, e.title)
                })
                const packed = packLaneRows(occ)
                const height = laneHeight(packed.rows)
                return (
                  <div
                    key={tl.id}
                    className="strip-lane"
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
                      {laneEvents.map((ev, i) => {
                        const warns = checkEvent(ev, charactersById, project)
                        const row = packed.rowOf[i] ?? 0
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
                        if (!isBlock) {
                          return (
                            <div
                              key={ev.id}
                              className={`strip-event-wrap is-marker ${ev.id === selectedId ? 'on' : ''}`}
                              style={{ left: x0, top }}
                            >
                              <button
                                type="button"
                                className="strip-pin"
                                title={tip}
                                onClick={() => onSelect(ev.id)}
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
                            className={`strip-event-wrap is-block ${slot.titleOutside ? 'title-out' : ''} ${ev.id === selectedId ? 'on' : ''}`}
                            style={{ left: x0, top, width: barW }}
                          >
                            <button
                              type="button"
                              className="strip-block"
                              title={tip}
                              style={{ width: barW }}
                              onClick={() => onSelect(ev.id)}
                            >
                              <span className="strip-block-fill">
                                {!slot.titleOutside && (
                                  <span className="strip-block-inner">
                                    <strong>{ev.title}</strong>
                                    {barW >= 72 && <em>{rangeText}</em>}
                                  </span>
                                )}
                              </span>
                              {slot.titleOutside && (
                                <span className="strip-block-out">
                                  <strong>{ev.title}</strong>
                                  <em>{rangeText}</em>
                                </span>
                              )}
                              {warns.length > 0 && (
                                <span className="wax-seal" title={warns.join('\n')}>{warns.length}</span>
                              )}
                            </button>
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
        <button type="button" className="btn" disabled={safePage <= 0} onClick={() => setPage((p) => p - 1)}>Prev</button>
        <span className="binder-page">page {safePage + 1} / {pages}</span>
        <button type="button" className="btn" disabled={safePage >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</button>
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

function EventEditor({
  project, event, draft, timelines, characters, display, onClose, onCreated, onDeleted,
}: {
  project: Project
  event: StoryEvent | null
  draft: { timelineId: ID; storyTime: number; shape: 'marker' | 'block' } | null
  timelines: Timeline[]
  characters: Character[]
  display: TimeMode
  onClose: () => void
  onCreated: (id: ID) => void
  onDeleted: () => void
}) {
  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const [title, setTitle] = useState(event?.title ?? 'Untitled')
  const [timelineId, setTimelineId] = useState(event?.timelineId ?? draft?.timelineId ?? timelines[0]?.id ?? '')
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
  const warnings = checkEvent(
    { storyTime, endTime: savedEnd, approximate, characterIds },
    byId,
    project,
  )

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
    if (!timelineId || rangeError) return
    setSaving(true)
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
          approximate,
          notes,
          characterIds,
        })
        onCreated(created.id)
      }
    } finally {
      setSaving(false)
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

  return (
    <div className="tl-editor-veil" onClick={onClose}>
      <aside className="tl-editor parchment-card" onClick={(e) => e.stopPropagation()}>
        <div className="tl-editor-head">
          <h2>{event ? 'Event' : 'New event'}</h2>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>

        <label className="field">
          <span>Title</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { if (event) persist() }}
          />
        </label>

        <label className="field">
          <span>Timeline</span>
          <select
            value={timelineId}
            onChange={(e) => {
              setTimelineId(e.target.value)
              if (event) updateEvent(event.id, { timelineId: e.target.value })
            }}
          >
            {timelines.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>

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
              <label className="field">
                <span>{inputMode === 'year' ? 'Year' : 'Years ago'}</span>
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
              </label>
            ) : (
              <>
                <label className="field">
                  <span>{inputMode === 'year' ? 'From' : 'From (years ago)'}</span>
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
                </label>
                <label className="field">
                  <span>{inputMode === 'year' ? 'Until' : 'Until (years ago)'}</span>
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
                </label>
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

        <label className="field">
          <span>Notes</span>
          <textarea
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => { if (event) persist({ notes }) }}
          />
        </label>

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
                  {c.name} ×
                </button>
              )
            })}
          </div>
          <label className="field">
            <span className="sr-only">Search characters</span>
            <input
              value={charQuery}
              onChange={(e) => setCharQuery(e.target.value)}
              placeholder="Search characters…"
            />
          </label>
          {charQuery.trim() && (
            <ul className="tl-char-pick">
              {filtered.slice(0, 8).map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className={`btn ${isPlaceholder(c) ? 'tl-char-placeholder' : ''}`}
                    onClick={() => {
                      const next = [...characterIds, c.id]
                      setCharacterIds(next)
                      setCharQuery('')
                      if (event) updateEvent(event.id, { characterIds: next })
                    }}
                  >
                    {c.name}{isPlaceholder(c) ? ' · placeholder' : ''}
                  </button>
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

        <div className="card-actions">
          {event ? (
            <button
              type="button"
              className="btn danger-ghost"
              onClick={async () => {
                if (!confirm(`Delete event "${event.title}"?`)) return
                await deleteEvent(event.id)
                onDeleted()
              }}
            >
              Delete
            </button>
          ) : (
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          )}
          {!event && (
            <button type="button" className="btn primary" disabled={saving || !timelineId || !!rangeError} onClick={() => persist()}>
              Create event
            </button>
          )}
          {event && (
            <button type="button" className="btn primary" disabled={saving || !!rangeError} onClick={() => persist()}>
              Save
            </button>
          )}
        </div>
      </aside>
    </div>
  )
}
