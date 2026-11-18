import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { createProject, db, deleteProject } from '../db/db'
import type { CoverColor, Project } from '../db/schema'
import './Library.css'

const COVERS: CoverColor[] = ['oxblood', 'forest', 'midnight', 'umber', 'plum']

export default function Library() {
  const navigate = useNavigate()
  const projects = useLiveQuery(
    () => db.projects.orderBy('updatedAt').reverse().filter((p) => !p.deletedAt).toArray(),
    [],
  )
  const [creating, setCreating] = useState(false)

  return (
    <main className="library">
      <header className="library-head">
        <div className="library-brand">
          <img src="./mark.png" alt="" className="library-mark" />
          <h1>Fabula</h1>
        </div>
        <p>Your shelf of stories</p>
      </header>

      <section className="shelf">
        {projects?.map((p) => (
          <BookCover
            key={p.id}
            project={p}
            onOpen={() => navigate(`/p/${p.id}/overview`)}
            onDelete={() => {
              if (confirm(`Burn "${p.title}"? This removes the story from your shelf.`)) deleteProject(p.id)
            }}
          />
        ))}
        <button className="book ghost" onClick={() => setCreating(true)}>
          <span className="ghost-quill" aria-hidden>✒</span>
          <span>Begin a new story</span>
        </button>
      </section>

      {creating && (
        <NewStoryCard
          onCancel={() => setCreating(false)}
          onCreate={async (input) => {
            const p = await createProject(input)
            navigate(`/p/${p.id}/overview`)
          }}
        />
      )}
    </main>
  )
}

function BookCover({ project, onOpen, onDelete }: { project: Project; onOpen: () => void; onDelete: () => void }) {
  return (
    <div className={`book cover-${project.cover}`}>
      <button className="book-face" onClick={onOpen}>
        <span className="corner tl" /><span className="corner tr" /><span className="corner bl" /><span className="corner br" />
        <span className="book-crest" aria-hidden>❦</span>
        <span className="book-title">{project.title}</span>
        {project.subtitle && <span className="book-sub">{project.subtitle}</span>}
        <span className="book-date">Last opened {new Date(project.updatedAt).toLocaleDateString()}</span>
      </button>
      <button className="book-burn" onClick={onDelete} title="Remove story">×</button>
    </div>
  )
}

function NewStoryCard({ onCancel, onCreate }: {
  onCancel: () => void
  onCreate: (input: { title: string; subtitle?: string; cover: CoverColor }) => void
}) {
  const [title, setTitle] = useState('')
  const [subtitle, setSubtitle] = useState('')
  const [cover, setCover] = useState<CoverColor>('oxblood')

  return (
    <div className="veil" onClick={onCancel}>
      <form
        className="parchment-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim()) onCreate({ title, subtitle, cover })
        }}
      >
        <h2>A New Story</h2>
        <label className="field">
          <span>Title</span>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The Ember Throne" />
        </label>
        <label className="field">
          <span>Subtitle</span>
          <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="Book One" />
        </label>
        <div className="field">
          <span>Binding</span>
          <div className="swatches">
            {COVERS.map((c) => (
              <button
                type="button"
                key={c}
                className={`swatch cover-${c} ${c === cover ? 'on' : ''}`}
                onClick={() => setCover(c)}
                aria-label={c}
              />
            ))}
          </div>
        </div>
        <div className="card-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!title.trim()}>Bind the book</button>
        </div>
      </form>
    </div>
  )
}
