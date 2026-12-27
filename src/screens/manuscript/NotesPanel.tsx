import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { chapterNoteId, getNote, projectNoteId, saveNote } from '../../db/notes'
import { fromReference, noteLabel } from '../../db/noteView'
import { listReferences } from '../../db/references'
import type { ID } from '../../db/schema'
import { useFlushOnHide } from '../../lib/phoneApp'
import Button from '../../ui/Button'
import { Textarea } from '../../ui/Field'

type Scope = 'chapter' | 'project'

type Pending = {
  id: ID
  projectId: ID
  chapterId?: ID
  text: string
}

export default function NotesPanel({
  projectId,
  chapterId,
}: {
  projectId: ID
  chapterId: ID
}) {
  const [scope, setScope] = useState<Scope>('chapter')
  const noteId = scope === 'chapter' ? chapterNoteId(chapterId) : projectNoteId(projectId)
  const loaded = useLiveQuery(async () => ({ id: noteId, row: await getNote(noteId) }), [noteId])
  const others = useLiveQuery(async () => {
    const wanted = scope === 'chapter' ? chapterId : undefined
    return (await listReferences(projectId))
      .filter((r) => r.chapterId === wanted)
      .map(fromReference)
  }, [projectId, chapterId, scope], [])
  const [text, setText] = useState('')
  const [saved, setSaved] = useState(false)
  const pending = useRef(new Map<ID, Pending>())
  const timers = useRef(new Map<ID, ReturnType<typeof setTimeout>>())
  const shownId = useRef(noteId)
  const editSeq = useRef(0)

  const flush = async (id: ID) => {
    const timer = timers.current.get(id)
    if (timer) clearTimeout(timer)
    timers.current.delete(id)
    const item = pending.current.get(id)
    if (!item) return
    const seq = editSeq.current
    await saveNote(item)
    if (pending.current.get(id) === item) pending.current.delete(id)
    if (shownId.current === id && seq === editSeq.current && !pending.current.has(id)) {
      setSaved(true)
    }
  }

  useFlushOnHide(() => {
    for (const id of [...pending.current.keys()]) void flush(id)
  })

  useEffect(() => {
    shownId.current = noteId
    setSaved(false)
    const draft = pending.current.get(noteId)
    setText(draft ? draft.text : '')
  }, [noteId])

  useEffect(() => {
    if (!loaded || loaded.id !== noteId) return
    if (pending.current.has(noteId)) return
    setText(loaded.row?.text ?? '')
  }, [loaded, noteId])

  const schedule = (value: string) => {
    setText(value)
    setSaved(false)
    editSeq.current += 1
    const item: Pending = {
      id: noteId,
      projectId,
      chapterId: scope === 'chapter' ? chapterId : undefined,
      text: value,
    }
    pending.current.set(noteId, item)
    const prev = timers.current.get(noteId)
    if (prev) clearTimeout(prev)
    timers.current.set(noteId, setTimeout(() => { void flush(noteId) }, 400))
  }

  const changeScope = (next: Scope) => {
    if (next === scope) return
    void flush(noteId)
    setScope(next)
  }

  useEffect(() => () => {
    for (const id of [...pending.current.keys()]) void flush(id)
  }, [])

  return (
    <aside className="ms-side-panel ms-notes">
      <div className="ms-side-head">
        <strong>Notes</strong>
        <span className="ms-save" aria-live="polite">{saved ? 'Saved' : ''}</span>
      </div>
      <div className="ms-notes-scope" role="group" aria-label="Note scope">
        <Button
          className={scope === 'chapter' ? 'on' : ''}
          aria-pressed={scope === 'chapter'}
          onClick={() => changeScope('chapter')}
        >
          This chapter
        </Button>
        <Button
          className={scope === 'project' ? 'on' : ''}
          aria-pressed={scope === 'project'}
          onClick={() => changeScope('project')}
        >
          Whole story
        </Button>
      </div>
      <Textarea
        className="ms-notes-text"
        aria-label={scope === 'chapter' ? 'Notes for this chapter' : 'Notes for the whole story'}
        value={text}
        rows={12}
        placeholder="Private notes"
        onChange={(e) => schedule(e.target.value)}
        onBlur={() => { void flush(noteId) }}
      />
      {others.length > 0 && (
        <ul className="ms-notes-list" aria-label="Other notes">
          {others.map((n) => (
            <li key={n.id}>
              <Link to={`/p/${projectId}/references/${n.id}`}>{noteLabel(n)}</Link>
            </li>
          ))}
        </ul>
      )}
      <Link className="ms-notes-all" to={`/p/${projectId}/references`}>Open all notes</Link>
    </aside>
  )
}
