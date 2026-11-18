import type { Project } from '../db/schema'

export type TimeMode = 'year' | 'ago'

type CalendarProject = Pick<
  Project,
  'presentTime' | 'calendarYear' | 'eraLabel' | 'eraBeforeLabel' | 'eraLabelMode'
>

export type EraParts = { year: number; before: boolean }

function fmtNum(n: number) {
  if (!Number.isFinite(n)) return '0'
  if (Number.isInteger(n)) return String(n)
  const t = Math.round(n * 10) / 10
  return Number.isInteger(t) ? String(t) : t.toFixed(1)
}

function eraMode(project: CalendarProject): 'always' | 'auto' {
  return project.eraLabelMode ?? 'always'
}

/** storyTime → calendar year when calendarYear is set; otherwise identity. */
export function toDisplayYear(
  storyTime: number,
  project: Pick<Project, 'calendarYear'>,
): number {
  if (project.calendarYear == null || !Number.isFinite(project.calendarYear)) return storyTime
  return project.calendarYear + storyTime
}

/** calendar year → storyTime when calendarYear is set; otherwise identity. */
export function fromDisplayYear(
  year: number,
  project: Pick<Project, 'calendarYear'>,
): number {
  if (project.calendarYear == null || !Number.isFinite(project.calendarYear)) return year
  return year - project.calendarYear
}

/**
 * Split a storyTime into a positive era year + before/after flag.
 * No year 0: display 0 → 1 BCE, -43 → 44 BCE, 1 → 1 CE (ISO / historical).
 */
export function toEraParts(
  storyTime: number,
  project: Pick<Project, 'calendarYear' | 'eraBeforeLabel'>,
): EraParts {
  const display = toDisplayYear(storyTime, project)
  if (project.eraBeforeLabel && display <= 0) {
    return { year: 1 - display, before: true }
  }
  return { year: display, before: false }
}

/** Inverse of toEraParts. */
export function fromEraParts(
  parts: EraParts,
  project: Pick<Project, 'calendarYear' | 'eraBeforeLabel'>,
): number {
  const year = parts.year
  if (!Number.isFinite(year) || year <= 0) return fromDisplayYear(0, project)
  if (parts.before && project.eraBeforeLabel) {
    return fromDisplayYear(1 - year, project)
  }
  return fromDisplayYear(year, project)
}

function formatCalendarYear(display: number, project: CalendarProject): string {
  if (project.eraBeforeLabel && display <= 0) {
    return `${fmtNum(1 - display)} ${project.eraBeforeLabel}`
  }
  const body = fmtNum(display)
  if (!project.eraLabel) return body
  if (eraMode(project) === 'auto' && display >= 1000) return body
  return `${body} ${project.eraLabel}`
}

function formatYearBody(t: number, project: CalendarProject): string {
  if (project.calendarYear != null && Number.isFinite(project.calendarYear)) {
    return formatCalendarYear(toDisplayYear(t, project), project)
  }
  return `Year ${fmtNum(t)}`
}

function formatYearRangeBodies(start: number, end: number, project: CalendarProject): string {
  if (project.calendarYear == null || !Number.isFinite(project.calendarYear)) {
    return `Year ${fmtNum(start)} – Year ${fmtNum(end)}`
  }
  const a = toDisplayYear(start, project)
  const b = toDisplayYear(end, project)
  const before = project.eraBeforeLabel
  const aBC = !!(before && a <= 0)
  const bBC = !!(before && b <= 0)
  if (aBC && bBC) {
    return `${fmtNum(1 - a)} – ${fmtNum(1 - b)} ${before}`
  }
  if (!aBC && !bBC) {
    const body = `${fmtNum(a)} – ${fmtNum(b)}`
    if (!project.eraLabel) return body
    if (eraMode(project) === 'auto' && a >= 1000 && b >= 1000) return body
    return `${body} ${project.eraLabel}`
  }
  // Crossing eras: always show both labels.
  const left = aBC
    ? `${fmtNum(1 - a)} ${before}`
    : (project.eraLabel ? `${fmtNum(a)} ${project.eraLabel}` : fmtNum(a))
  const right = bBC
    ? `${fmtNum(1 - b)} ${before}`
    : (project.eraLabel ? `${fmtNum(b)} ${project.eraLabel}` : fmtNum(b))
  return `${left} – ${right}`
}

function agoPart(t: number, project: CalendarProject): string {
  const delta = project.presentTime - t
  if (Math.abs(delta) < 1e-9) return 'now'
  const unit = Math.abs(delta) === 1 ? 'year' : 'years'
  if (delta > 0) return `${fmtNum(delta)} ${unit} ago`
  return `in ${fmtNum(-delta)} ${unit}`
}

function formatAgoRange(start: number, end: number, project: CalendarProject): string {
  const d1 = project.presentTime - start
  const d2 = project.presentTime - end
  const z1 = Math.abs(d1) < 1e-9
  const z2 = Math.abs(d2) < 1e-9

  if (z1 && z2) return 'now'
  if (z2 && d1 > 0) {
    const unit = d1 === 1 ? 'year' : 'years'
    return `${fmtNum(d1)} ${unit} ago – now`
  }
  if (z1 && d2 < 0) {
    const unit = -d2 === 1 ? 'year' : 'years'
    return `now – in ${fmtNum(-d2)} ${unit}`
  }
  if (d1 > 0 && d2 > 0) {
    return `${fmtNum(d1)} – ${fmtNum(d2)} years ago`
  }
  if (d1 < 0 && d2 < 0) {
    return `in ${fmtNum(-d1)} – ${fmtNum(-d2)} years`
  }
  return `${agoPart(start, project)} – ${agoPart(end, project)}`
}

/** Format a storyTime for display. */
export function formatStoryTime(
  t: number,
  project: CalendarProject,
  mode: TimeMode,
  approximate = false,
): string {
  const prefix = approximate ? '~ ' : ''
  if (mode === 'year') return `${prefix}${formatYearBody(t, project)}`
  return `${prefix}${agoPart(t, project)}`
}

/** Format a start–end range; falls back to a single time when end is missing. */
export function formatStoryRange(
  start: number,
  end: number | undefined | null,
  project: CalendarProject,
  mode: TimeMode,
  approximate = false,
): string {
  if (end == null || !Number.isFinite(end) || Math.abs(end - start) < 1e-9) {
    return formatStoryTime(start, project, mode, approximate)
  }
  const prefix = approximate ? '~ ' : ''
  if (mode === 'year') return `${prefix}${formatYearRangeBodies(start, end, project)}`
  return `${prefix}${formatAgoRange(start, end, project)}`
}

/**
 * Inverse of formatStoryTime for the numeric input.
 * year mode: input is the (calendar) year; ago mode: input is years-ago (negative = future).
 */
export function parseStoryTime(
  input: number,
  mode: TimeMode,
  project: CalendarProject,
): number {
  if (!Number.isFinite(input)) return 0
  if (mode === 'year') return fromDisplayYear(input, project)
  return project.presentTime - input
}
