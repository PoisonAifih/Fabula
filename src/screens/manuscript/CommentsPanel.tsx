import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChapterComment } from '../../db/schema'

export default function CommentsPanel({
  comments,
  quotes,
  orphaned,
  activeId,
  jumpKey,
  hideResolved,
  pendingQuote,
  pendingKey,
  onHideResolved,
  onSaveNew,
  onCancelNew,
  onSelect,
  onSave,
  onResolve,
  onDelete,
}: {
  comments: ChapterComment[]
  quotes: Record<string, string>
  orphaned: Set<string>
  activeId: string | null
  jumpKey: number
  hideResolved: boolean
  pendingQuote: string | null
  pendingKey: number
  onHideResolved: (v: boolean) => void
  onSaveNew: (text: string) => void
  onCancelNew: () => void
  onSelect: (id: string) => void
  onSave: (id: string, text: string) => void
  onResolve: (id: string, resolved: boolean) => void
  onDelete: (id: string) => void
}) {
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [newText, setNewText] = useState('')
  const newRef = useRef<HTMLTextAreaElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const visible = useMemo(
    () => comments.filter((c) => !(hideResolved && c.resolved)),
    [comments, hideResolved],
  )

  useEffect(() => {
    if (pendingQuote == null) return
    setNewText('')
    newRef.current?.focus()
  }, [pendingQuote, pendingKey])

  useEffect(() => {
    if (!activeId) return
    listRef.current
      ?.querySelector(`[data-comment-card="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeId, jumpKey])

  const saveNew = () => {
    if (newText.trim()) onSaveNew(newText)
  }

  return (
    <aside className="ms-side-panel ms-comments">
      <div className="ms-side-head">
        <strong>Comments</strong>
        <label className="ms-side-check">
          <input
            type="checkbox"
            checked={hideResolved}
            onChange={(e) => onHideResolved(e.target.checked)}
          />
          Hide resolved
        </label>
      </div>
      {visible.length === 0 && pendingQuote == null && <p className="ed-hint">No comments yet.</p>}
      <ul className="ms-comment-list" ref={listRef}>
        {pendingQuote != null && (
          <li
            className="ms-comment-card on ms-comment-new"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                onCancelNew()
              }
            }}
          >
            <span className="ms-comment-quote">{pendingQuote || 'Selected text'}</span>
            <textarea
              ref={newRef}
              value={newText}
              rows={3}
              placeholder="Write a comment"
              autoFocus
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  onCancelNew()
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  saveNew()
                }
              }}
            />
            <div className="ms-comment-actions">
              <button type="button" className="btn" disabled={!newText.trim()} onClick={saveNew}>
                Comment
              </button>
              <button type="button" className="btn" onClick={onCancelNew}>Cancel</button>
            </div>
          </li>
        )}
        {visible.map((c) => (
          <li
            key={c.id}
            data-comment-card={c.id}
            className={`ms-comment-card ${c.id === activeId ? 'on' : ''} ${c.resolved ? 'resolved' : ''}`}
          >
            <button type="button" className="ms-comment-quote" onClick={() => onSelect(c.id)}>
              {orphaned.has(c.id) ? 'Orphaned' : (quotes[c.id] || 'Selected text')}
            </button>
            {editId === c.id ? (
              <textarea
                value={editText}
                rows={3}
                onChange={(e) => setEditText(e.target.value)}
              />
            ) : (
              <p>{c.text}</p>
            )}
            <div className="ms-comment-actions">
              {editId === c.id ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onSave(c.id, editText)
                    setEditId(null)
                  }}
                >
                  Save
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setEditId(c.id)
                    setEditText(c.text)
                  }}
                >
                  Edit
                </button>
              )}
              <button type="button" className="btn" onClick={() => onResolve(c.id, !c.resolved)}>
                {c.resolved ? 'Reopen' : 'Resolve'}
              </button>
              <button type="button" className="btn btn-delete" onClick={() => onDelete(c.id)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  )
}
