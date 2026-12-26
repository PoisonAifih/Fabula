import { useState } from 'react'
import { parseTags } from '../../db/noteView'
import { parseSafeHttpUrl } from '../../db/references'
import type { Chapter, ID } from '../../db/schema'
import LinkedPicker, { type LinkOption } from './LinkedPicker'
import { Plus } from 'lucide-react'

export type NewNote = {
  title: string
  note: string
  url: string
  chapterId?: ID
  tags: string[]
  linkedIds: ID[]
}

export default function AddNoteForm({
  chapters, options, defaultChapterId, onCancel, onSubmit,
}: {
  chapters: Chapter[]
  options: LinkOption[]
  defaultChapterId: ID | ''
  onCancel: () => void
  onSubmit: (note: NewNote) => void | Promise<void>
}) {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [chapterId, setChapterId] = useState(defaultChapterId)
  const [url, setUrl] = useState('')
  const [withLink, setWithLink] = useState(false)
  const [tagsText, setTagsText] = useState('')
  const [linkedIds, setLinkedIds] = useState<ID[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const empty = !title.trim() && !body.trim() && !url.trim()

  return (
    <div className="map-veil" onClick={onCancel}>
      <form
        className="parchment-card map-veil-card ref-add"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault()
          if (empty) return
          if (url.trim() && !parseSafeHttpUrl(url)) {
            setError('Only http(s) URLs are allowed')
            return
          }
          setBusy(true)
          try {
            await onSubmit({
              title, note: body, url,
              chapterId: chapterId || undefined,
              tags: parseTags(tagsText),
              linkedIds,
            })
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save')
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="map-veil-head">
          <h2>Add note</h2>
          <button type="button" className="btn" onClick={onCancel}>Close</button>
        </div>
        <label className="field">
          <span>Header</span>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span>Body</span>
          <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <label className="field">
          <span>Belongs to</span>
          <select value={chapterId} onChange={(e) => setChapterId(e.target.value)}>
            <option value="">Whole story</option>
            {chapters.map((c) => <option key={c.id} value={c.id}>{c.title || 'Untitled chapter'}</option>)}
          </select>
        </label>
        {withLink ? (
          <>
            <label className="field">
              <span>Link</span>
              <input
                autoFocus
                value={url}
                placeholder="https://…"
                onChange={(e) => { setUrl(e.target.value); setError(null) }}
              />
            </label>
            <button
              type="button"
              className="btn ref-link-btn"
              onClick={() => { setUrl(''); setError(null); setWithLink(false) }}
            >
              Remove link
            </button>
          </>
        ) : (
          <button type="button" className="btn ref-link-btn" onClick={() => setWithLink(true)}>
            <Plus size={16} /> Add link
          </button>
        )}
        <label className="field">
          <span>Tags (comma separated)</span>
          <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
        </label>
        <LinkedPicker linkedIds={linkedIds} options={options} onChange={setLinkedIds} />
        {error && <p className="tl-range-error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={empty || busy}>
          Add note
        </button>
      </form>
    </div>
  )
}
