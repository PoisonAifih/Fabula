import { useState } from 'react'
import type { ID } from '../../db/schema'
import { X } from 'lucide-react'

export type LinkOption = { id: ID; label: string; kind: string }

export default function LinkedPicker({
  linkedIds, options, onChange,
}: {
  linkedIds: ID[]
  options: LinkOption[]
  onChange: (next: ID[]) => void
}) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const picks = options
    .filter((o) => !linkedIds.includes(o.id))
    .filter((o) => !needle || o.label.toLowerCase().includes(needle) || o.kind.includes(needle))
    .slice(0, 12)

  return (
    <div className="field">
      <span>Characters, events and places</span>
      {linkedIds.length > 0 && (
        <div className="ref-links" style={{ marginTop: 6 }}>
          {linkedIds.map((id) => (
            <button
              key={id}
              type="button"
              className="ref-chip"
              onClick={() => onChange(linkedIds.filter((x) => x !== id))}
            >
              {options.find((o) => o.id === id)?.label ?? id} <X size={14} />
            </button>
          ))}
        </div>
      )}
      <input
        placeholder="Add character / event / place…"
        aria-label="Find something to attach"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
      />
      <ul className="ref-link-pick">
        {picks.map((p) => (
          <li key={p.id}>
            <span className="grow">{p.kind}: {p.label}</span>
            <button type="button" className="btn" onClick={() => onChange([...linkedIds, p.id])}>
              Attach
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
