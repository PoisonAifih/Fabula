import { useState } from 'react'
import { deleteNote, updateNote } from '../../db/notes'
import { belongsLabel, noteLabel, parseTags, type NoteItem } from '../../db/noteView'
import {
  defaultTitleFromUrl, deleteReference, parseSafeHttpUrl, updateReference,
} from '../../db/references'
import type { Chapter, ID } from '../../db/schema'
import Favicon from './Favicon'
import LinkedPicker, { type LinkOption } from './LinkedPicker'
import { useDraft } from './useDraft'
import { ExternalLink, Plus, StickyNote } from 'lucide-react'

type Changes = {
  title?: string
  body?: string
  url?: string
  tags?: string[]
  linkedIds?: ID[]
}

async function saveChanges(item: NoteItem, { body, ...rest }: Changes) {
  if (item.source === 'panel') {
    await updateNote(item.id, body === undefined ? rest : { ...rest, text: body })
  } else {
    await updateReference(item.id, body === undefined ? rest : { ...rest, note: body })
  }
}

export default function NoteEditor({
  item, chapters, options, onDeleted,
}: {
  item: NoteItem
  chapters: Chapter[]
  options: LinkOption[]
  onDeleted: () => void
}) {
  const save = (changes: Changes) => saveChanges(item, changes)
  const title = useDraft(item.title, (v) => save({ title: v }), 400)
  const body = useDraft(item.body, (v) => save({ body: v }), 400)
  const url = useDraft(item.url, (v) => save({ url: v }))
  const tags = useDraft(item.tags.join(', '), (v) => save({ tags: parseTags(v) }))
  const safe = parseSafeHttpUrl(item.url)
  const [addingLink, setAddingLink] = useState(false)
  const showLink = addingLink || !!item.url || !!url.value
  const chapterGone = !!item.chapterId && !chapters.some((c) => c.id === item.chapterId)

  return (
    <div className="ref-editor">
      <div className="ref-editor-head">
        <h2 className="section-label"><StickyNote size={20} /> Note</h2>
        <button
          type="button"
          className="btn danger-ghost"
          onClick={async () => {
            if (!confirm(`Delete note "${noteLabel(item)}"?`)) return
            if (item.source === 'panel') await deleteNote(item.id)
            else await deleteReference(item.id)
            onDeleted()
          }}
        >
          Delete
        </button>
      </div>

      <label className="field">
        <span>Header</span>
        <input
          value={title.value}
          onChange={(e) => title.change(e.target.value)}
          onBlur={async () => {
            await title.commit()
            // A clipping with a link is never left without a name.
            if (item.source === 'reference' && safe && !title.value.trim()) {
              await save({ title: defaultTitleFromUrl(safe) })
            }
          }}
        />
      </label>
      <label className="field">
        <span>Body</span>
        <textarea
          rows={8}
          value={body.value}
          onChange={(e) => body.change(e.target.value)}
          onBlur={() => void body.commit()}
        />
      </label>
      {item.source === 'panel' ? (
        <div className="field">
          <span>Belongs to</span>
          <p className="ref-where">{belongsLabel(item.chapterId, chapters)}</p>
        </div>
      ) : (
        <label className="field">
          <span>Belongs to</span>
          <select
            value={item.chapterId ?? ''}
            onChange={(e) => void updateReference(item.id, { chapterId: e.target.value || undefined })}
          >
            <option value="">Whole story</option>
            {chapters.map((c) => <option key={c.id} value={c.id}>{c.title || 'Untitled chapter'}</option>)}
            {chapterGone && <option value={item.chapterId}>Deleted chapter</option>}
          </select>
        </label>
      )}
      {showLink ? (
        <>
          <label className="field">
            <span>Link</span>
            <input
              autoFocus={addingLink}
              value={url.value}
              placeholder="https://…"
              onChange={(e) => url.change(e.target.value)}
              onBlur={() => void url.commit()}
            />
            {url.error && <p className="tl-range-error" role="alert">{url.error}</p>}
          </label>
          <div className="ref-link-row">
            {safe && (
              <>
                <Favicon key={item.url} url={item.url} />
                <a className="ref-open" href={safe.toString()} target="_blank" rel="noopener noreferrer">
                  Open link <ExternalLink size={14} />
                </a>
              </>
            )}
            <button
              type="button"
              className="btn ref-link-btn"
              onClick={() => {
                url.change('')
                void url.commit()
                setAddingLink(false)
              }}
            >
              Remove link
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn ref-link-btn" onClick={() => setAddingLink(true)}>
          <Plus size={16} /> Add link
        </button>
      )}
      <label className="field">
        <span>Tags (comma separated)</span>
        <input
          value={tags.value}
          onChange={(e) => tags.change(e.target.value)}
          onBlur={() => void tags.commit()}
        />
      </label>
      <LinkedPicker
        linkedIds={item.linkedIds}
        options={options}
        onChange={(linkedIds) => void save({ linkedIds })}
      />
    </div>
  )
}
