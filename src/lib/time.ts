import type { Project } from '../db/schema'

export type TimeMode = 'year' | 'ago'

type CalendarProject = Pick<Project, 'presentTime' | 'calendarYear' | 'eraLabel' | 'eraBeforeLabel'>

function fmtNum(n: number) {
  if (!Number.isFinite(n)) return '0'
  if (Number.isInteger(n)) return String(n)
  const t = Math.round(n * 10) / 10
  return Number.isInteger(t) ? String(t) : t.toFixed(1)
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

function formatCalendarYear(display: number, project: CalendarProject): string {
  if (project.eraBeforeLabel && display <= 0) {
    const n = 1 - display
    const body = fmtNum(n)
    return `${body} ${project.eraBeforeLabel}`
  }
  const body = fmtNum(display)
  return project.eraLabel ? `${body} ${project.eraLabel}` : body
}

/** Format a storyTime for display. */
export function formatStoryTime(
  t: number,
  project: CalendarProject,
  mode: TimeMode,
  approximate = false,
): string {
  const prefix = approximate ? '~ ' : ''
  if (mode === 'year') {
    if (project.calendarYear != null && Number.isFinite(project.calendarYear)) {
      return `${prefix}${formatCalendarYear(toDisplayYear(t, project), project)}`
    }
    return `${prefix}Year ${fmtNum(t)}`
  }

  const delta = project.presentTime - t
  if (Math.abs(delta) < 1e-9) return `${prefix}now`
  const unit = Math.abs(delta) === 1 ? 'year' : 'years'
  if (delta > 0) return `${prefix}${fmtNum(delta)} ${unit} ago`
  return `${prefix}in ${fmtNum(-delta)} ${unit}`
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
