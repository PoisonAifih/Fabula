import { useMemo, useState } from 'react'
import type { ChapterComment } from '../../db/schema'

export default function CommentsPanel({
  comments,
  quotes,
  orphaned,
  activeId,
  hideResolved,
  draft,
  onHideResolved,
  onDraft,
  onAdd,
  onSelect,
  onSave,
  onResolve,
  onDelete,
}: {
  comments: ChapterComment[]
  quotes: Record<string, string>
  orphaned: Set<string>
  activeId: string | null
  hideResolved: boolean
  draft: string
  onHideResolved: (v: boolean) => void
  onDraft: (v: string) => void
  onAdd: () => void
  onSelect: (id: string) => void
  onSave: (id: string, text: string) => void
  onResolve: (id: string, resolved: boolean) => void
  onDelete: (id: string) => void
}) {
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const visible = useMemo(
    () => comments.filter((c) => !(hideResolved && c.resolved)),
    [comments, hideResolved],
  )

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
      <div className="ms-comment-compose">
        <textarea
          value={draft}
          placeholder="Write a comment"
          rows={3}
          onChange={(e) => onDraft(e.target.value)}
        />
        <button type="button" className="btn" disabled={!draft.trim()} onClick={onAdd}>
          Comment
        </button>
      </div>
      {visible.length === 0 && <p className="ed-hint">No comments yet.</p>}
      <ul className="ms-comment-list">
        {visible.map((c) => (
          <li key={c.id} className={`ms-comment-card ${c.id === activeId ? 'on' : ''} ${c.resolved ? 'resolved' : ''}`}>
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
              <button type="button" className="btn" onClick={() => onDelete(c.id)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  )
}
