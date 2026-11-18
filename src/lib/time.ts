import type { Project } from '../db/schema'

export type TimeMode = 'year' | 'ago'

export type DateParts = {
  month?: number
  day?: number
}

type CalendarProject = Pick<
  Project,
  'presentTime' | 'calendarYear' | 'eraLabel' | 'eraBeforeLabel' | 'eraLabelMode'
>

export type EraParts = { year: number; before: boolean }

/** Short English month names (1-indexed via MONTH_NAMES_SHORT[month - 1]). */
export const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const

function fmtNum(n: number) {
  if (!Number.isFinite(n)) return '0'
  if (Number.isInteger(n)) return String(n)
  const t = Math.round(n * 10) / 10
  return Number.isInteger(t) ? String(t) : t.toFixed(1)
}

function eraMode(project: CalendarProject): 'always' | 'auto' {
  return project.eraLabelMode ?? 'always'
}

/** Proleptic Gregorian leap year on an astronomical (display) year. */
export function isLeapYear(year: number) {
  const y = Math.trunc(year)
  return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
}

export function daysInYear(year: number) {
  return isLeapYear(year) ? 366 : 365
}

export function daysInMonth(year: number, month: number) {
  const m = Math.trunc(month)
  if (m < 1 || m > 12) return 31
  if (m === 2) return isLeapYear(year) ? 29 : 28
  return [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
}

/** 1-based day of year for a Gregorian date. */
export function dayOfYear(year: number, month: number, day: number) {
  const m = Math.min(12, Math.max(1, Math.trunc(month)))
  const dim = daysInMonth(year, m)
  const d = Math.min(dim, Math.max(1, Math.trunc(day)))
  let n = d
  for (let i = 1; i < m; i++) n += daysInMonth(year, i)
  return n
}

/** Integer story-year containing this storyTime (year-only = start of that year). */
export function storyTimeYear(storyTime: number) {
  if (!Number.isFinite(storyTime)) return 0
  return Math.floor(storyTime + 1e-12)
}

/**
 * Display/astronomical year + optional month/day → storyTime.
 * Fraction = (dayOfYear − 1) / daysInYear. Year-only → integer storyTime (start of year).
 */
export function datePartsToStoryTime(
  year: number,
  month?: number,
  day?: number,
  project: Pick<Project, 'calendarYear'> = {},
): number {
  if (!Number.isFinite(year)) return 0
  const y = Math.trunc(year)
  const base = fromDisplayYear(y, project)
  if (month == null || !Number.isFinite(month) || month < 1 || month > 12) return base
  const m = Math.trunc(month)
  const dim = daysInMonth(y, m)
  const d = day != null && Number.isFinite(day) && day >= 1
    ? Math.min(dim, Math.trunc(day))
    : 1
  return base + (dayOfYear(y, m, d) - 1) / daysInYear(y)
}

/**
 * Year-only end means start of that year for storage; strip bars extend to year+1
 * so a "1991 – 1998" block visually covers all of 1998.
 */
export function stripRangeEnd(storyTime: number, parts?: DateParts | null) {
  if (parts?.month != null) return storyTime
  return storyTimeYear(storyTime) + 1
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
 * Uses the integer year (start-of-year), not the fractional part.
 */
export function toEraParts(
  storyTime: number,
  project: Pick<Project, 'calendarYear' | 'eraBeforeLabel'>,
): EraParts {
  const display = toDisplayYear(storyTimeYear(storyTime), project)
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

function formatEraYearLabel(displayYear: number, project: CalendarProject): string {
  if (project.eraBeforeLabel && displayYear <= 0) {
    return `${fmtNum(1 - displayYear)} ${project.eraBeforeLabel}`
  }
  const body = fmtNum(displayYear)
  if (!project.eraLabel) return body
  if (eraMode(project) === 'auto' && displayYear >= 1000) return body
  return `${body} ${project.eraLabel}`
}

function monthLabel(month: number) {
  const m = Math.trunc(month)
  if (m < 1 || m > 12) return ''
  return MONTH_NAMES_SHORT[m - 1]
}

function formatDatedYear(
  displayYear: number,
  project: CalendarProject,
  parts?: DateParts,
): string {
  const hasCal = project.calendarYear != null && Number.isFinite(project.calendarYear)
  const month = parts?.month
  const day = parts?.day
  const hasMonth = month != null && month >= 1 && month <= 12
  const hasDay = hasMonth && day != null && day >= 1

  if (!hasMonth) {
    if (hasCal) return formatEraYearLabel(displayYear, project)
    return `Year ${fmtNum(displayYear)}`
  }

  const mon = monthLabel(month!)
  const dayBit = hasDay ? `${Math.trunc(day!)} ` : ''
  if (hasCal) {
    if (project.eraBeforeLabel && displayYear <= 0) {
      return `${dayBit}${mon} ${fmtNum(1 - displayYear)} ${project.eraBeforeLabel}`
    }
    const yBody = fmtNum(displayYear)
    if (!project.eraLabel) return `${dayBit}${mon} ${yBody}`
    if (eraMode(project) === 'auto' && displayYear >= 1000) return `${dayBit}${mon} ${yBody}`
    return `${dayBit}${mon} ${yBody} ${project.eraLabel}`
  }
  // Story-years: "12 Mar, Year 3"
  if (hasDay) return `${Math.trunc(day!)} ${mon}, Year ${fmtNum(displayYear)}`
  return `${mon}, Year ${fmtNum(displayYear)}`
}

function formatYearBody(t: number, project: CalendarProject, parts?: DateParts): string {
  const y = storyTimeYear(t)
  const display = toDisplayYear(y, project)
  return formatDatedYear(display, project, parts)
}

type Dated = { t: number; parts?: DateParts }

function sameCalendarYear(a: Dated, b: Dated, project: CalendarProject) {
  const da = toDisplayYear(storyTimeYear(a.t), project)
  const db = toDisplayYear(storyTimeYear(b.t), project)
  return Math.abs(da - db) < 1e-9
}

function formatMonthDayBit(parts?: DateParts): string | null {
  const month = parts?.month
  if (month == null || month < 1 || month > 12) return null
  const mon = monthLabel(month)
  const day = parts?.day
  if (day != null && day >= 1) return `${Math.trunc(day)} ${mon}`
  return mon
}

function formatYearRangeBodies(
  start: Dated,
  end: Dated,
  project: CalendarProject,
): string {
  const aDisp = toDisplayYear(storyTimeYear(start.t), project)
  const bDisp = toDisplayYear(storyTimeYear(end.t), project)
  const aBit = formatMonthDayBit(start.parts)
  const bBit = formatMonthDayBit(end.parts)
  const hasCal = project.calendarYear != null && Number.isFinite(project.calendarYear)

  if (aBit && bBit && sameCalendarYear(start, end, project)) {
    if (hasCal) {
      if (project.eraBeforeLabel && aDisp <= 0) {
        return `${aBit} – ${bBit} ${fmtNum(1 - aDisp)} ${project.eraBeforeLabel}`
      }
      const yBody = fmtNum(aDisp)
      if (!project.eraLabel) return `${aBit} – ${bBit} ${yBody}`
      if (eraMode(project) === 'auto' && aDisp >= 1000) return `${aBit} – ${bBit} ${yBody}`
      return `${aBit} – ${bBit} ${yBody} ${project.eraLabel}`
    }
    return `${aBit} – ${bBit}, Year ${fmtNum(aDisp)}`
  }

  const left = formatDatedYear(aDisp, project, start.parts)
  const right = formatDatedYear(bDisp, project, end.parts)
  if (!aBit && !bBit && hasCal) {
    const before = project.eraBeforeLabel
    const aBC = !!(before && aDisp <= 0)
    const bBC = !!(before && bDisp <= 0)
    if (aBC && bBC) {
      return `${fmtNum(1 - aDisp)} – ${fmtNum(1 - bDisp)} ${before}`
    }
    if (!aBC && !bBC) {
      const body = `${fmtNum(aDisp)} – ${fmtNum(bDisp)}`
      if (!project.eraLabel) return body
      if (eraMode(project) === 'auto' && aDisp >= 1000 && bDisp >= 1000) return body
      return `${body} ${project.eraLabel}`
    }
  }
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

/** Format a storyTime for display. Optional month/day are the display source of truth. */
export function formatStoryTime(
  t: number,
  project: CalendarProject,
  mode: TimeMode,
  approximate = false,
  parts?: DateParts,
): string {
  const prefix = approximate ? '~ ' : ''
  if (mode === 'year') return `${prefix}${formatYearBody(t, project, parts)}`
  return `${prefix}${agoPart(t, project)}`
}

/** Format a start–end range; falls back to a single time when end is missing. */
export function formatStoryRange(
  start: number,
  end: number | undefined | null,
  project: CalendarProject,
  mode: TimeMode,
  approximate = false,
  startParts?: DateParts,
  endParts?: DateParts,
): string {
  if (end == null || !Number.isFinite(end) || Math.abs(end - start) < 1e-9) {
    return formatStoryTime(start, project, mode, approximate, startParts)
  }
  const prefix = approximate ? '~ ' : ''
  if (mode === 'year') {
    return `${prefix}${formatYearRangeBodies(
      { t: start, parts: startParts },
      { t: end, parts: endParts },
      project,
    )}`
  }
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
