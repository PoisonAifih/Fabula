import { useState } from 'react'
import { parseTags } from '../../db/noteView'
import { parseSafeHttpUrl } from '../../db/references'
import type { Chapter, ID } from '../../db/schema'
import LinkedPicker, { type LinkOption } from './LinkedPicker'
import { Plus } from 'lucide-react'
import Button from '../../ui/Button'
import { Dialog } from '../../ui/Popup'
import { Field, Input, Select, Textarea } from '../../ui/Field'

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
  const leave = () => { if (empty || confirm('Discard this note?')) onCancel() }

  return (
    <Dialog label="Add note" onClose={leave}>
      <form
        className="parchment-card ref-add"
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
        <div className="ref-add-head">
          <h2>Add note</h2>
          <Button onClick={leave}>Close</Button>
        </div>
        <Field label="Header">
          <Input data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Body">
          <Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <Field label="Belongs to">
          <Select value={chapterId} onChange={(e) => setChapterId(e.target.value)}>
            <option value="">Whole story</option>
            {chapters.map((c) => <option key={c.id} value={c.id}>{c.title || 'Untitled chapter'}</option>)}
          </Select>
        </Field>
        {withLink ? (
          <>
            <Field label="Link">
              <Input
                autoFocus
                value={url}
                placeholder="https://…"
                onChange={(e) => { setUrl(e.target.value); setError(null) }}
              />
            </Field>
            <Button
              size="small"
              className="ref-link-btn"
              onClick={() => { setUrl(''); setError(null); setWithLink(false) }}
            >
              Remove link
            </Button>
          </>
        ) : (
          <Button size="small" className="ref-link-btn" onClick={() => setWithLink(true)}>
            <Plus size={16} /> Add link
          </Button>
        )}
        <Field label="Tags (comma separated)">
          <Input value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
        </Field>
        <LinkedPicker linkedIds={linkedIds} options={options} onChange={setLinkedIds} />
        {error && <p className="tl-range-error" role="alert">{error}</p>}
        <Button type="submit" variant="primary" disabled={empty || busy}>
          Add note
        </Button>
      </form>
    </Dialog>
  )
}
