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
import Button from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'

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
        <Button
          variant="danger"
          onClick={async () => {
            if (!confirm(`Delete note "${noteLabel(item)}"?`)) return
            if (item.source === 'panel') await deleteNote(item.id)
            else await deleteReference(item.id)
            onDeleted()
          }}
        >
          Delete
        </Button>
      </div>

      <Field label="Header">
        <Input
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
      </Field>
      <Field label="Body">
        <Textarea
          rows={8}
          value={body.value}
          onChange={(e) => body.change(e.target.value)}
          onBlur={() => void body.commit()}
        />
      </Field>
      {item.source === 'panel' ? (
        <Field label="Belongs to" as="div">
          <p className="ref-where">{belongsLabel(item.chapterId, chapters)}</p>
        </Field>
      ) : (
        <Field label="Belongs to">
          <Select
            value={item.chapterId ?? ''}
            onChange={(e) => void updateReference(item.id, { chapterId: e.target.value || undefined })}
          >
            <option value="">Whole story</option>
            {chapters.map((c) => <option key={c.id} value={c.id}>{c.title || 'Untitled chapter'}</option>)}
            {chapterGone && <option value={item.chapterId}>Deleted chapter</option>}
          </Select>
        </Field>
      )}
      {showLink ? (
        <>
          <Field label="Link">
            <Input
              autoFocus={addingLink}
              value={url.value}
              placeholder="https://…"
              onChange={(e) => url.change(e.target.value)}
              onBlur={() => void url.commit()}
            />
            {url.error && <p className="tl-range-error" role="alert">{url.error}</p>}
          </Field>
          <div className="ref-link-row">
            {safe && (
              <>
                <Favicon key={item.url} url={item.url} />
                <a className="ref-open" href={safe.toString()} target="_blank" rel="noopener noreferrer">
                  Open link <ExternalLink size={14} />
                </a>
              </>
            )}
            <Button
              size="small"
              className="ref-link-btn"
              onClick={() => {
                url.change('')
                void url.commit()
                setAddingLink(false)
              }}
            >
              Remove link
            </Button>
          </div>
        </>
      ) : (
        <Button size="small" className="ref-link-btn" onClick={() => setAddingLink(true)}>
          <Plus size={16} /> Add link
        </Button>
      )}
      <Field label="Tags (comma separated)">
        <Input
          value={tags.value}
          onChange={(e) => tags.change(e.target.value)}
          onBlur={() => void tags.commit()}
        />
      </Field>
      <LinkedPicker
        linkedIds={item.linkedIds}
        options={options}
        onChange={(linkedIds) => void save({ linkedIds })}
      />
    </div>
  )
}
