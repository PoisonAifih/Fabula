import { useEffect, useState } from 'react'
import type { Project } from '../db/schema'
import {
  fromEraParts, parseStoryTime, toDisplayYear, toEraParts, type TimeMode,
} from '../lib/time'
import './YearInput.css'

type Props = {
  value: number | undefined
  onChange: (v: number | undefined) => void
  project: Project
  mode: TimeMode
  allowEmpty?: boolean
  onCommit?: (v: number | undefined) => void
  id?: string
  'aria-label'?: string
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
  return String(toDisplayYear(value, project))
}

export default function YearInput({
  value, onChange, project, mode, allowEmpty = false, onCommit, id, 'aria-label': ariaLabel,
}: Props) {
  const eraUi = useEraUi(project, mode)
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

  const commitPlain = (raw: string) => {
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed === '-' || trimmed === '+' || trimmed === '.') {
      if (allowEmpty && trimmed === '') {
        setError(null)
        onChange(undefined)
        onCommit?.(undefined)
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
    const st = mode === 'year' ? parseStoryTime(n, 'year', project) : parseStoryTime(n, 'ago', project)
    onChange(st)
    onCommit?.(st)
  }

  const commitEra = (yearStr: string, isBefore: boolean) => {
    const trimmed = yearStr.trim()
    if (trimmed === '') {
      if (allowEmpty) {
        setError(null)
        onChange(undefined)
        onCommit?.(undefined)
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
    const st = fromEraParts({ year: n, before: isBefore }, project)
    onChange(st)
    onCommit?.(st)
  }

  if (eraUi) {
    return (
      <div className="year-input year-input-era">
        <input
          id={id}
          aria-label={ariaLabel}
          type="number"
          min={1}
          step="any"
          inputMode="numeric"
          placeholder="e.g. 44"
          value={eraYear}
          onChange={(e) => setEraYear(e.target.value)}
          onBlur={() => commitEra(eraYear, before)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            }
          }}
        />
        <select
          className="year-input-era-select"
          aria-label="Era"
          value={before ? 'before' : 'after'}
          onChange={(e) => {
            const next = e.target.value === 'before'
            setBefore(next)
            if (eraYear.trim() !== '') commitEra(eraYear, next)
          }}
        >
          <option value="before">{beforeLabel}</option>
          <option value="after">{afterLabel}</option>
        </select>
        {error && <span className="year-input-error">{error}</span>}
      </div>
    )
  }

  return (
    <div className="year-input">
      <input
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
        onBlur={() => commitPlain(text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur()
          }
        }}
      />
      {error && <span className="year-input-error">{error}</span>}
    </div>
  )
}
