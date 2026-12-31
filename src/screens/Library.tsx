import AccountChip from '../components/AccountChip'
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { createProject, db, deleteProject } from '../db/db'
import type { CoverColor, Project } from '../db/schema'
import {
  BackupError, backupFilename, downloadBackup, exportAll, importBackup,
} from '../lib/backup'
import { inPhoneApp, PHONE_LATER } from '../lib/phoneApp'
import './Library.css'
import { Feather, Flower2, X } from 'lucide-react'
import Button, { buttonClass } from '../ui/Button'
import { Field, Input } from '../ui/Field'
import Menu, { MenuItem } from '../ui/Menu'
import { Dialog } from '../ui/Popup'

const COVERS: CoverColor[] = ['oxblood', 'forest', 'midnight', 'umber', 'plum']

export default function Library() {
  const navigate = useNavigate()
  const projects = useLiveQuery(
    () => db.projects.orderBy('updatedAt').reverse().filter((p) => !p.deletedAt).toArray(),
    [],
  )
  const [creating, setCreating] = useState(false)
  const [backupMsg, setBackupMsg] = useState<string | null>(null)
  const [saveBanner, setSaveBanner] = useState(() => {
    try { return localStorage.getItem('fabula.saveGuide.bannerDismissed') !== '1' } catch { return true }
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const importMode = useRef<'merge' | 'copy'>('copy')

  const runExportAll = async () => {
    try {
      const data = await exportAll()
      downloadBackup(data, backupFilename('fabula-library', data.exportedAt))
      setBackupMsg(null)
    } catch (e) {
      setBackupMsg(e instanceof BackupError ? e.message : 'Export failed.')
    }
  }

  const onPickImport = (mode: 'merge' | 'copy') => {
    importMode.current = mode
    fileRef.current?.click()
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    try {
      if (file.size > 50 * 1024 * 1024) throw new BackupError('File is larger than 50MB.')
      const text = await file.text()
      const result = await importBackup(text, importMode.current)
      setBackupMsg(
        importMode.current === 'copy'
          ? `Imported copy: ${result.projects} stor${result.projects === 1 ? 'y' : 'ies'}, ${result.rows} rows.`
          : `Merged: ${result.projects} stor${result.projects === 1 ? 'y' : 'ies'}, ${result.rows} rows.`,
      )
    } catch (e) {
      setBackupMsg(e instanceof BackupError ? e.message : 'Import failed.')
    }
  }

  return (
    <main className="library">
      <header className="library-head">
        <AccountChip />
        <div className="library-brand">
          <img src="./mark.png" alt="" className="library-mark" />
          <h1>Fabula</h1>
        </div>
        <p>Where your story takes shape</p>
        <div className="library-actions">
          <Menu
            label="Backup"
            align="center"
            trigger={(props) => <Button {...props}>Backup</Button>}
          >
            {inPhoneApp ? (
              <p className="phone-note">Backup downloads: {PHONE_LATER.toLowerCase()}</p>
            ) : (
              <MenuItem onClick={() => void runExportAll()}>Export all</MenuItem>
            )}
            <MenuItem onClick={() => onPickImport('merge')}>Import file… (Merge)</MenuItem>
            <MenuItem onClick={() => onPickImport('copy')}>Import as copy…</MenuItem>
          </Menu>
        </div>
        {backupMsg && <p className="library-backup-msg">{backupMsg}</p>}
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            void onFile(f)
          }}
        />
      </header>

      {saveBanner && !inPhoneApp && (
        <div className="library-save-banner">
          <p>Your stories live only in this browser. Back them up or sync them.</p>
          <div className="library-save-banner-actions">
            <Link to="/settings" className={buttonClass({ variant: 'primary' })}>Save your work</Link>
            <Button
              onClick={() => {
                try { localStorage.setItem('fabula.saveGuide.bannerDismissed', '1') } catch { /* */ }
                setSaveBanner(false)
              }}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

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
          <Feather className="ghost-quill" size={38} />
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

      <footer className="library-foot">
        <a href="./privacy.html" target="_blank" rel="noopener noreferrer">Privacy &amp; Terms</a>
        <div className="library-foot-links">
          <a href="https://github.com/PoisonAifih/Fabula" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="https://x.com/PoisonAifih" target="_blank" rel="noopener noreferrer" aria-label="X (Twitter)">X</a>
        </div>
      </footer>
    </main>
  )
}

function BookCover({ project, onOpen, onDelete }: { project: Project; onOpen: () => void; onDelete: () => void }) {
  return (
    <div className={`book cover-${project.cover}`}>
      <button className="book-face" onClick={onOpen}>
        <span className="corner tl" /><span className="corner tr" /><span className="corner bl" /><span className="corner br" />
        <Flower2 className="book-crest" size={32} />
        <span className="book-title">{project.title}</span>
        {project.subtitle && <span className="book-sub">{project.subtitle}</span>}
        <span className="book-date">Last opened {new Date(project.updatedAt).toLocaleDateString()}</span>
      </button>
      <button className="book-burn" onClick={onDelete} title="Remove story" aria-label="Remove story"><X size={16} /></button>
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
    <Dialog label="A New Story" onClose={onCancel}>
      <form
        className="parchment-card"
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim()) onCreate({ title, subtitle, cover })
        }}
      >
        <h2>A New Story</h2>
        <Field label="Title">
          <Input data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The Ember Throne" />
        </Field>
        <Field label="Subtitle">
          <Input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="Book One" />
        </Field>
        <Field label="Binding" as="div">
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
        </Field>
        <div className="card-actions">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!title.trim()}>Create</Button>
        </div>
      </form>
    </Dialog>
  )
}
