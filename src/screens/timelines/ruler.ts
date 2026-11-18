import type { Project } from '../../db/schema'
import {
  MONTH_NAMES_SHORT, datePartsToStoryTime, daysInMonth, daysInYear, fromDisplayYear,
  storyTimeYear, toDisplayYear,
} from '../../lib/time'

export type RulerMode = 'year' | 'month' | 'day'

export type RulerTick = {
  t: number
  label: string
  kind: RulerMode
  major?: boolean
}

export type Ruler = {
  mode: RulerMode
  context: RulerTick[]
  fine: RulerTick[]
}

function niceYearStep(span: number, widthPx: number) {
  if (span <= 0) return 1
  const target = Math.max(6, Math.min(12, Math.round(widthPx / 90)))
  const rough = span / target
  if (!(rough > 0) || !Number.isFinite(rough)) return 1
  const mag = 10 ** Math.floor(Math.log10(rough))
  for (const m of [1, 2, 5, 10]) {
    if (m * mag >= rough) return m * mag
  }
  return 10 * mag
}

function fmtYearLabel(displayYear: number, project: Pick<Project, 'calendarYear' | 'eraBeforeLabel' | 'eraLabel'>) {
  if (project.eraBeforeLabel && displayYear <= 0) {
    return `${1 - displayYear} ${project.eraBeforeLabel}`
  }
  if (project.calendarYear == null) return `Year ${displayYear}`
  return String(displayYear)
}

function dayStep(pxPerDay: number) {
  if (pxPerDay >= 70) return 1
  if (pxPerDay >= 40) return 2
  if (pxPerDay >= 28) return 5
  return 7
}

/**
 * Multi-level strip ruler. Optionally cull to [viewMin, viewMax] (+ caller buffer).
 * Thresholds: years while px/year < 250; months from 250; days when px/day ≥ 22.
 */
export function buildRuler(
  min: number,
  max: number,
  pxPerYear: number,
  project: Pick<Project, 'calendarYear' | 'eraLabel' | 'eraBeforeLabel'>,
  opts: { viewMin?: number; viewMax?: number; widthPx?: number } = {},
): Ruler {
  const widthPx = opts.widthPx ?? 880
  const lo = opts.viewMin ?? min
  const hi = opts.viewMax ?? max
  const pxPerDay = pxPerYear / 365

  if (pxPerDay >= 22) {
    return buildDayRuler(lo, hi, project, pxPerDay)
  }
  if (pxPerYear >= 250) {
    return buildMonthRuler(lo, hi, project, pxPerYear)
  }
  return buildYearRuler(lo, hi, project, widthPx)
}

function buildYearRuler(
  lo: number,
  hi: number,
  project: Pick<Project, 'calendarYear' | 'eraLabel' | 'eraBeforeLabel'>,
  widthPx: number,
): Ruler {
  const dLo = toDisplayYear(lo, project)
  const dHi = toDisplayYear(hi, project)
  const step = niceYearStep(Math.max(dHi - dLo, 1e-9), widthPx)
  const start = Math.ceil(dLo / step) * step
  const fine: RulerTick[] = []
  const nMax = Math.ceil((dHi - start) / step) + 2
  for (let i = 0; i < nMax; i++) {
    const d = start + i * step
    if (d > dHi + 1e-9) break
    const t = fromDisplayYear(d, project)
    fine.push({
      t,
      label: fmtYearLabel(d, project),
      kind: 'year',
      major: true,
    })
  }
  return { mode: 'year', context: [], fine }
}

function buildMonthRuler(
  lo: number,
  hi: number,
  project: Pick<Project, 'calendarYear' | 'eraLabel' | 'eraBeforeLabel'>,
  pxPerYear: number,
): Ruler {
  const pxPerMonth = pxPerYear / 12
  const monthEvery = pxPerMonth >= 70 ? 1 : 3
  const y0 = storyTimeYear(lo) - 1
  const y1 = storyTimeYear(hi) + 1
  const context: RulerTick[] = []
  const fine: RulerTick[] = []

  for (let y = y0; y <= y1; y++) {
    const displayY = toDisplayYear(y, project)
    const yearT = datePartsToStoryTime(displayY, 1, 1, project)
    if (yearT >= lo - 1e-9 && yearT <= hi + 1e-9) {
      context.push({
        t: yearT,
        label: fmtYearLabel(displayY, project),
        kind: 'year',
        major: true,
      })
    }
    for (let m = 1; m <= 12; m++) {
      const t = datePartsToStoryTime(displayY, m, 1, project)
      if (t < lo - 1e-9 || t > hi + 1e-9) continue
      const label = (m - 1) % monthEvery === 0 ? MONTH_NAMES_SHORT[m - 1] : ''
      fine.push({
        t,
        label,
        kind: 'month',
        major: m === 1,
      })
    }
  }
  return { mode: 'month', context, fine }
}

function buildDayRuler(
  lo: number,
  hi: number,
  project: Pick<Project, 'calendarYear' | 'eraLabel' | 'eraBeforeLabel'>,
  pxPerDay: number,
): Ruler {
  const step = dayStep(pxPerDay)
  const y0 = storyTimeYear(lo) - 1
  const y1 = storyTimeYear(hi) + 1
  const context: RulerTick[] = []
  const fine: RulerTick[] = []

  for (let y = y0; y <= y1; y++) {
    const displayY = toDisplayYear(y, project)
    for (let m = 1; m <= 12; m++) {
      const monthT = datePartsToStoryTime(displayY, m, 1, project)
      const dim = daysInMonth(displayY, m)
      const monthEnd = datePartsToStoryTime(displayY, m, dim, project)
      if (monthEnd < lo - 1e-9 || monthT > hi + 1e-9) continue
      if (monthT >= lo - 1e-9 && monthT <= hi + 1e-9) {
        context.push({
          t: monthT,
          label: `${MONTH_NAMES_SHORT[m - 1]} ${fmtYearLabel(displayY, project)}`,
          kind: 'month',
          major: true,
        })
      }
      for (let d = 1; d <= dim; d++) {
        const t = datePartsToStoryTime(displayY, m, d, project)
        if (t < lo - 1e-9 || t > hi + 1e-9) continue
        fine.push({
          t,
          label: (d - 1) % step === 0 ? String(d) : '',
          kind: 'day',
          major: d === 1,
        })
      }
    }
  }
  return { mode: 'day', context, fine }
}

/** Context label for the time under the left edge of the viewport. */
export function stickyContextLabel(
  t: number,
  mode: RulerMode,
  project: Pick<Project, 'calendarYear' | 'eraLabel' | 'eraBeforeLabel'>,
) {
  const y = storyTimeYear(t)
  const displayY = toDisplayYear(y, project)
  if (mode === 'year') return fmtYearLabel(displayY, project)
  if (mode === 'month') return fmtYearLabel(displayY, project)
  const frac = t - y
  const diy = daysInYear(displayY)
  const doy = Math.min(diy, Math.max(1, Math.floor(frac * diy) + 1))
  let left = doy
  let month = 1
  for (; month <= 12; month++) {
    const dim = daysInMonth(displayY, month)
    if (left <= dim) break
    left -= dim
  }
  return `${MONTH_NAMES_SHORT[Math.min(11, month - 1)]} ${fmtYearLabel(displayY, project)}`
}
