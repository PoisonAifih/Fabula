import { useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { EditorIssue, EditorIssueType } from '../../db/schema'
import './check.css'
import { Check } from 'lucide-react'

const TYPE_ORDER: EditorIssueType[] = [
  'grammar', 'spelling', 'punctuation', 'style', 'clarity', 'mechanical',
]

export type CheckFilter = 'all' | EditorIssueType

export type VisibleIssue = EditorIssue & { stale?: boolean }

function snippetDiff(quote: string, replacement: string) {
  if (replacement === quote) {
    return <span className="ms-check-diff"><del>{quote}</del></span>
  }
  return (
    <span className="ms-check-diff">
      <del>{quote}</del>
      <ins>{replacement}</ins>
    </span>
  )
}

export { snippetDiff }

export default function CheckPanel({
  visibleIssues,
  visibleFixed,
  filter,
  counts,
  summary,
  activeId,
  pasteMode,
  gdocSource,
  busy,
  progress,
  error,
  onFilter,
  onSelectIssue,
  onAccept,
  onIgnore,
  onDone,
  onAcceptAllType,
  onAddToDictionary,
  onCopyText,
  onFindInDocs,
  onCheck,
  onCancel,
  onOpenSettings,
}: {
  visibleIssues: VisibleIssue[]
  visibleFixed: EditorIssue[]
  filter: CheckFilter
  counts: Partial<Record<EditorIssueType | 'all', number>>
  summary: string
  activeId: string | null
  pasteMode: boolean
  gdocSource: boolean
  busy: boolean
  progress: string | null
  error: string | null
  onFilter: (f: CheckFilter) => void
  onSelectIssue: (id: string) => void
  onAccept: (iss: VisibleIssue) => void
  onIgnore: (iss: EditorIssue) => void
  onDone: (iss: EditorIssue) => void
  onAcceptAllType: (type: EditorIssueType) => void
  onAddToDictionary: (word: string) => void | Promise<void>
  onCopyText: (text: string, message: string) => void
  onFindInDocs: (iss: EditorIssue) => void
  onCheck: () => void
  onCancel: () => void
  onOpenSettings?: () => void
}) {
  const listRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  const cardRef = (id: string) => (el: HTMLDivElement | null) => {
    if (el) listRefs.current.set(id, el)
    else listRefs.current.delete(id)
  }

  const select = (id: string) => {
    onSelectIssue(id)
    listRefs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const settingsLink: ReactNode = onOpenSettings ? (
    <button type="button" className="btn" onClick={onOpenSettings}>Settings</button>
  ) : (
    <Link to="/settings" className="ms-check-hint">Settings</Link>
  )

  return (
    <aside className="ms-check">
      <div className="ms-check-summary" role="status">{summary}</div>

      <div className="ms-check-toolbar">
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={onCheck}
        >
          {busy ? 'Checking…' : pasteMode ? 'Check text' : 'Check chapter'}
        </button>
        {busy && (
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        )}
        {progress && <span className="ms-check-progress">{progress}</span>}
        {error && <span className="ms-check-err">{error}</span>}
        {settingsLink}
      </div>

      <div className="ms-check-filters">
        {(['all', ...TYPE_ORDER] as CheckFilter[]).map((t) => (
          <button
            key={t}
            type="button"
            className={`btn ${filter === t ? 'on' : ''}`}
            onClick={() => onFilter(t)}
          >
            {t}{counts[t] ? ` (${counts[t]})` : ''}
          </button>
        ))}
      </div>

      {filter !== 'all' && filter !== 'mechanical' && !pasteMode && !gdocSource && (
        <button type="button" className="btn" onClick={() => onAcceptAllType(filter)}>
          Accept all {filter}
        </button>
      )}

      {visibleIssues.length === 0 && visibleFixed.length === 0 && (
        <p className="hand" style={{ fontSize: '0.85rem' }}>No issues in this filter.</p>
      )}

      {visibleIssues.map((iss) => (
        <div
          key={iss.id}
          role="button"
          tabIndex={0}
          ref={cardRef(iss.id)}
          className={`ms-check-issue${activeId === iss.id ? ' on' : ''}${iss.stale ? ' stale' : ''}`}
          onClick={() => select(iss.id)}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              select(iss.id)
            }
          }}
        >
          <span className="ms-check-issue-type">
            {iss.type}{iss.stale ? ' · stale' : ''}
          </span>
          <span className="ms-check-hint">{iss.why}</span>
          {snippetDiff(iss.quote, iss.stale ? iss.quote : iss.replacement)}
          <span className="ms-check-issue-actions">
            {gdocSource ? (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    onCopyText(iss.replacement, 'Fix copied')
                  }}
                >
                  Copy fix
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={(e) => { e.stopPropagation(); onFindInDocs(iss) }}
                >
                  Find in Docs
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={(e) => { e.stopPropagation(); onDone(iss) }}
                >
                  Done
                </button>
              </>
            ) : !pasteMode && (
              <button
                type="button"
                className="btn"
                disabled={!!iss.stale}
                onClick={(e) => { e.stopPropagation(); onAccept(iss) }}
              >
                Accept
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={(e) => { e.stopPropagation(); onIgnore(iss) }}
            >
              Ignore
            </button>
            {iss.type === 'spelling' && (
              <button
                type="button"
                className="btn"
                onClick={(e) => {
                  e.stopPropagation()
                  void Promise.resolve(onAddToDictionary(iss.quote)).then(() => onIgnore(iss))
                }}
              >
                Add to dictionary
              </button>
            )}
          </span>
        </div>
      ))}

      {visibleFixed.map((iss) => (
        <div key={iss.id} className="ms-check-issue fixed">
          <span className="ms-check-issue-type">{iss.type}</span>
          <span className="ms-check-hint">Fixed in Docs <Check size={14} /></span>
          {snippetDiff(iss.quote, iss.replacement)}
        </div>
      ))}
    </aside>
  )
}
