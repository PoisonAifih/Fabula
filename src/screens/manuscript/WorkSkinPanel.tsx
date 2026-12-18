import { useState, type KeyboardEvent } from 'react'
import { updateProject } from '../../db/db'
import type { Project } from '../../db/schema'
import { sanitizeWorkSkinCss } from '../../manuscript/sanitizeCss'

export default function WorkSkinPanel({
  project,
  css,
  name,
  onCssChange,
  onNameChange,
}: {
  project: Project
  css: string
  name: string
  onCssChange: (css: string) => void
  onNameChange: (name: string) => void
}) {
  const [msg, setMsg] = useState<string | null>(null)
  const [removed, setRemoved] = useState<string[]>([])

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab') return
    e.preventDefault()
    const el = e.currentTarget
    const start = el.selectionStart
    const end = el.selectionEnd
    const next = `${css.slice(0, start)}  ${css.slice(end)}`
    onCssChange(next)
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 2
    })
  }

  const save = async () => {
    const result = sanitizeWorkSkinCss(css)
    setRemoved(result.removed)
    await updateProject(project.id, {
      workSkinCss: result.css || undefined,
      workSkinName: name.trim() || undefined,
    })
    onCssChange(result.css)
    setMsg('Saved work skin.')
  }

  return (
    <div className="ms-panel ms-skin-view">
      <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
        Like AO3: CSS scoped under <code>#workskin</code>. No @import, no scripts, no
        position:fixed. Absolute/relative, floats, and https/data image urls are allowed.
      </p>
      <label className="field">
        <span>Name</span>
        <input
          value={name}
          placeholder="My letter skin"
          onChange={(e) => onNameChange(e.target.value)}
        />
      </label>
      <label className="field ms-skin-css-field">
        <span>CSS</span>
        <textarea
          className="ms-skin-css"
          value={css}
          spellCheck={false}
          onChange={(e) => {
            onCssChange(e.target.value)
            setMsg(null)
          }}
          onKeyDown={onKeyDown}
          placeholder="#workskin .myclass { ... }"
        />
      </label>
      <div className="ms-skin-actions">
        <button type="button" className="btn primary" onClick={() => void save()}>Save</button>
        {msg && <span className="hand" style={{ fontSize: '0.85rem' }}>{msg}</span>}
      </div>
      {removed.length > 0 && (
        <ul className="ms-skin-removed">
          {removed.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
    </div>
  )
}
