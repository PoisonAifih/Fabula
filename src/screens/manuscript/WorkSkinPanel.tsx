import { useEffect, useState, type KeyboardEvent } from 'react'
import { updateProject } from '../../db/db'
import type { Project } from '../../db/schema'
import { AO3_SKIN_EXAMPLE, sanitizeWorkSkinCss } from '../../manuscript/sanitizeCss'

export default function WorkSkinPanel({
  project,
  onClose,
}: {
  project: Project
  onClose: () => void
}) {
  const [name, setName] = useState(project.workSkinName ?? '')
  const [css, setCss] = useState(project.workSkinCss ?? '')
  const [msg, setMsg] = useState<string | null>(null)
  const [removed, setRemoved] = useState<string[]>([])

  useEffect(() => {
    setName(project.workSkinName ?? '')
    setCss(project.workSkinCss ?? '')
  }, [project.id, project.workSkinCss, project.workSkinName])

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab') return
    e.preventDefault()
    const el = e.currentTarget
    const start = el.selectionStart
    const end = el.selectionEnd
    const next = `${css.slice(0, start)}  ${css.slice(end)}`
    setCss(next)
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
    setCss(result.css)
    setMsg('Saved work skin.')
  }

  return (
    <div className="ms-skin-overlay" role="dialog" aria-modal="true" aria-label="Work skin">
      <div className="ms-skin-panel">
        <header className="ms-skin-head">
          <h2>Work skin</h2>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </header>
        <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
          Like AO3: CSS scoped under <code>#workskin</code>. No @import, no external url(), no scripts,
          no position:fixed/absolute layout hacks.
        </p>
        <label className="field">
          <span>Name</span>
          <input value={name} placeholder="My letter skin" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>CSS</span>
          <textarea
            className="ms-skin-css"
            value={css}
            rows={16}
            spellCheck={false}
            onChange={(e) => setCss(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={'#workskin .letter {\n  font-family: monospace;\n}'}
          />
        </label>
        <div className="ms-skin-actions">
          <button
            type="button"
            className="btn"
            onClick={() => setCss((prev) => (prev.trim() ? `${prev.trim()}\n\n${AO3_SKIN_EXAMPLE}` : AO3_SKIN_EXAMPLE))}
          >
            Insert AO3 example
          </button>
          <button type="button" className="btn primary" onClick={() => void save()}>Save</button>
        </div>
        {removed.length > 0 && (
          <ul className="ms-skin-removed">
            {removed.map((r) => <li key={r}>{r}</li>)}
          </ul>
        )}
        {msg && <p className="hand" style={{ margin: 0 }}>{msg}</p>}
      </div>
    </div>
  )
}
