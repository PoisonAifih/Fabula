import type { Project } from '../db/schema'

export type TimeMode = 'year' | 'ago'

function fmtNum(n: number) {
  if (!Number.isFinite(n)) return '0'
  if (Number.isInteger(n)) return String(n)
  const t = Math.round(n * 10) / 10
  return Number.isInteger(t) ? String(t) : t.toFixed(1)
}

/** Format a storyTime for display. */
export function formatStoryTime(
  t: number,
  project: Pick<Project, 'presentTime'>,
  mode: TimeMode,
  approximate = false,
): string {
  const prefix = approximate ? '~ ' : ''
  if (mode === 'year') return `${prefix}Year ${fmtNum(t)}`

  const delta = project.presentTime - t
  if (Math.abs(delta) < 1e-9) return `${prefix}now`
  const unit = Math.abs(delta) === 1 ? 'year' : 'years'
  if (delta > 0) return `${prefix}${fmtNum(delta)} ${unit} ago`
  return `${prefix}in ${fmtNum(-delta)} ${unit}`
}

/**
 * Inverse of formatStoryTime for the numeric input.
 * year mode: input is the year; ago mode: input is years-ago (negative = future).
 */
export function parseStoryTime(
  input: number,
  mode: TimeMode,
  project: Pick<Project, 'presentTime'>,
): number {
  if (!Number.isFinite(input)) return 0
  if (mode === 'year') return input
  return project.presentTime - input
}
