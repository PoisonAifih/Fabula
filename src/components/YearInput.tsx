import { useEffect, useState } from 'react'
import type { Project } from '../db/schema'
import {
  MONTH_NAMES_SHORT,
  datePartsToStoryTime,
  daysInMonth,
  fromEraParts,
  parseStoryTime,
  storyTimeYear,
  toDisplayYear,
  toEraParts,
  type TimeMode,
} from '../lib/time'
import './YearInput.css'
import { Input, Select } from '../ui/Field'

export type DatePrecision = {
  month?: number
  day?: number
}

type Props = {
  value: number | undefined
  onChange: (v: number | undefined) => void
  project: Project
  mode: TimeMode
  allowEmpty?: boolean
  onCommit?: (v: number | undefined, parts?: DatePrecision) => void
  id?: string
  'aria-label'?: string
  /** Optional month/day row for event dates (year mode only). */
  showPrecision?: boolean
  month?: number
  day?: number
  onPrecisionChange?: (parts: DatePrecision) => void
}

function useEraUi(project: Project, mode: TimeMode) {
  return mode === 'year'
    && project.calendarYear != null
    && !!project.eraBeforeLabel
}

function formatPlainDraft(
  value: number | undefined,
  project: Project,
  mode: TimeMode,
  allowEmpty: boolean,
): string {
  if (value == null) return allowEmpty ? '' : '0'
  if (mode === 'ago') return String(project.presentTime - value)
  return String(toDisplayYear(storyTimeYear(value), project))
}

function clampDay(year: number, month: number, day: number) {
  return Math.min(day, daysInMonth(year, month))
}

export default function YearInput({
  value, onChange, project, mode, allowEmpty = false, onCommit, id, 'aria-label': ariaLabel,
  showPrecision = false, month, day, onPrecisionChange,
}: Props) {
  const eraUi = useEraUi(project, mode)
  const precision = showPrecision && mode === 'year'
  const beforeLabel = project.eraBeforeLabel || 'BCE'
  const afterLabel = project.eraLabel || 'CE'

  const [text, setText] = useState(() => formatPlainDraft(value, project, mode, allowEmpty))
  const [error, setError] = useState<string | null>(null)
  const [eraYear, setEraYear] = useState(() => {
    if (value == null) return ''
    return String(toEraParts(value, project).year)
  })
  const [before, setBefore] = useState(() => {
    if (value == null) return false
    return toEraParts(value, project).before
  })

  useEffect(() => {
    if (eraUi) {
      if (value == null) {
        setEraYear('')
        setBefore(false)
        return
      }
      const parts = toEraParts(value, project)
      setEraYear(String(parts.year))
      setBefore(parts.before)
      return
    }
    setText(formatPlainDraft(value, project, mode, allowEmpty))
    setError(null)
  }, [value, project, mode, allowEmpty, eraUi])

  const displayYearOf = (story: number) => toDisplayYear(storyTimeYear(story), project)

  const emit = (story: number | undefined, parts: DatePrecision, commit: boolean) => {
    onChange(story)
    onPrecisionChange?.(parts)
    if (commit) onCommit?.(story, parts)
  }

  const rebuild = (
    displayYear: number,
    nextMonth: number | undefined,
    nextDay: number | undefined,
    commit: boolean,
  ) => {
    let m = nextMonth
    let d = nextDay
    if (m == null) d = undefined
    else if (d != null) d = clampDay(displayYear, m, d)
    const parts: DatePrecision = { month: m, day: d }
    const st = datePartsToStoryTime(displayYear, m, d, project)
    emit(st, parts, commit)
  }

  const commitPlain = (raw: string, commit: boolean) => {
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed === '-' || trimmed === '+' || trimmed === '.') {
      if (allowEmpty && trimmed === '') {
        setError(null)
        emit(undefined, {}, commit)
        return
      }
      setError('Enter a year')
      return
    }
    const n = Number(trimmed)
    if (!Number.isFinite(n)) {
      setError('Invalid year')
      return
    }
    setError(null)
    if (mode === 'ago') {
      const st = parseStoryTime(n, 'ago', project)
      emit(st, {}, commit)
      return
    }
    rebuild(Math.trunc(n), month, day, commit)
  }

  const commitEra = (yearStr: string, isBefore: boolean, commit: boolean) => {
    const trimmed = yearStr.trim()
    if (trimmed === '') {
      if (allowEmpty) {
        setError(null)
        emit(undefined, {}, commit)
        return
      }
      setError('Enter a year')
      return
    }
    const n = Number(trimmed)
    if (!Number.isFinite(n) || n <= 0) {
      setError('Enter a positive year')
      return
    }
    setError(null)
    const base = fromEraParts({ year: n, before: isBefore }, project)
    const displayYear = toDisplayYear(storyTimeYear(base), project)
    rebuild(displayYear, month, day, commit)
  }

  const setMonth = (raw: string) => {
    if (value == null && !allowEmpty) return
    const displayYear = value == null ? 0 : displayYearOf(value)
    if (raw === '') {
      rebuild(displayYear, undefined, undefined, true)
      return
    }
    const m = Number(raw)
    if (!Number.isFinite(m) || m < 1 || m > 12) return
    rebuild(displayYear, m, day, true)
  }

  const setDay = (raw: string) => {
    if (value == null || month == null) return
    const displayYear = displayYearOf(value)
    if (raw === '') {
      rebuild(displayYear, month, undefined, true)
      return
    }
    const d = Number(raw)
    if (!Number.isFinite(d) || d < 1) return
    rebuild(displayYear, month, d, true)
  }

  const maxDay = value != null && month != null
    ? daysInMonth(displayYearOf(value), month)
    : 31

  return (
    <div className={`year-input ${eraUi ? 'year-input-era' : ''} ${precision ? 'year-input-precision' : ''}`}>
      {precision && (
        <>
          <Input
            className="year-input-day"
            type="number"
            min={1}
            max={maxDay}
            inputMode="numeric"
            aria-label="Day"
            placeholder="Day"
            disabled={month == null}
            value={month != null && day != null ? day : ''}
            onChange={(e) => setDay(e.target.value)}
          />
          <Select
            className="year-input-month"
            aria-label="Month"
            value={month ?? ''}
            onChange={(e) => setMonth(e.target.value)}
          >
            <option value="">—</option>
            {MONTH_NAMES_SHORT.map((name, i) => (
              <option key={name} value={i + 1}>{name}</option>
            ))}
          </Select>
        </>
      )}
      {eraUi ? (
        <>
          <Input
            id={id}
            aria-label={ariaLabel}
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            placeholder="e.g. 44"
            value={eraYear}
            onChange={(e) => setEraYear(e.target.value)}
            onBlur={() => commitEra(eraYear, before, true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
          <Select
            className="year-input-era-select"
            aria-label="Era"
            value={before ? 'before' : 'after'}
            onChange={(e) => {
              const next = e.target.value === 'before'
              setBefore(next)
              if (eraYear.trim() !== '') commitEra(eraYear, next, true)
            }}
          >
            <option value="before">{beforeLabel}</option>
            <option value="after">{afterLabel}</option>
          </Select>
        </>
      ) : (
        <Input
          id={id}
          aria-label={ariaLabel}
          type="text"
          inputMode="numeric"
          placeholder={mode === 'ago' ? 'e.g. 10' : 'e.g. -500'}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
          }}
          onBlur={() => commitPlain(text, true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      )}
      {error && <span className="year-input-error">{error}</span>}
    </div>
  )
}
