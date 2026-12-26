import { useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { listCharacters } from '../../db/characters'
import { db } from '../../db/db'
import { listEvents } from '../../db/timelines'
import {
  CELL_PALETTE, DEFAULT_DAYS, createTimetable, deleteTimetable, listTimetables,
  newCell, updateTimetable,
} from '../../db/timetables'
import type {
  Character, ID, Project, StoryEvent, Timetable, TimetableCell, TimetableSlot,
} from '../../db/schema'
import { isPlaceholder } from '../../lib/checks'
import { formatStoryRange } from '../../lib/time'
import './timetables.css'
import { ArrowDown, ArrowUp, CalendarDays, Plus, X } from 'lucide-react'

function packNote(location: string, note: string) {
  const loc = location.trim()
  const n = note.trim()
  if (!loc) return n || undefined
  if (!n) return `📍 ${loc}`
  return `📍 ${loc}\n${n}`
}

function unpackNote(note?: string) {
  if (!note) return { location: '', note: '' }
  const m = note.match(/^📍 (.+?)(?:\n([\s\S]*))?$/)
  if (m) return { location: m[1], note: m[2] ?? '' }
  return { location: '', note }
}

export default function TimetablesScreen({ project }: { project: Project }) {
  const { entityId: tableId } = useParams()
  const navigate = useNavigate()
  const tables = useLiveQuery(() => listTimetables(project.id), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!tableId) return { id: null as ID | null, t: null as Timetable | null }
    const t = await db.timetables.get(tableId)
    return { id: tableId, t: t && !t.deletedAt ? t : null }
  }, [tableId])
  const [creating, setCreating] = useState(false)

  const routedReady = routed !== undefined && routed.id === (tableId ?? null)
  const routedTable = routedReady ? routed.t : undefined
  const selected: Timetable | null = !tableId
    ? null
    : (routedTable ?? tables.find((t) => t.id === tableId) ?? null)

  if (routedReady && tableId && routed.t === null) {
    return <Navigate to={`/p/${project.id}/timetables`} replace />
  }

  return (
    <div className="ttables">
      <aside className="ttables-rail">
        <div className="ttables-rail-head">
          <h2 className="section-label"><CalendarDays size={20} /> Timetables</h2>
          <button type="button" className="btn" onClick={() => setCreating(true)}><Plus size={16} /> New timetable</button>
        </div>
        {tables.length === 0 ? (
          <p className="hand empty-hint">No schedules yet.</p>
        ) : (
          <ul className="ttables-list">
            {tables.map((t) => (
              <li key={t.id}>
                <Link
                  to={`/p/${project.id}/timetables/${t.id}`}
                  className={`ttables-item ${t.id === tableId ? 'on' : ''}`}
                >
                  {t.name}
                  <span className="ttables-meta">{t.days.length}d · {t.slots.length} slots</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="ttables-main">
        {selected ? (
          <TimetableView
            key={selected.id}
            table={selected}
            project={project}
            events={events}
            characters={characters}
            onDeleted={() => navigate(`/p/${project.id}/timetables`)}
          />
        ) : (
          <div className="coming">
            <h2>Timetables</h2>
            <p className="hand">Open a schedule, or ink a new one.</p>
          </div>
        )}
      </div>

      {creating && (
        <VeilForm
          title="New Timetable"
          placeholder="Gryffindor 1st year"
          submitLabel="Create"
          onCancel={() => setCreating(false)}
          onSubmit={async (name) => {
            const t = await createTimetable(project.id, name)
            setCreating(false)
            navigate(`/p/${project.id}/timetables/${t.id}`)
          }}
        />
      )}
    </div>
  )
}

function TimetableView({
  table, project, events, characters, onDeleted,
}: {
  table: Timetable
  project: Project
  events: StoryEvent[]
  characters: Character[]
  onDeleted: () => void
}) {
  const [editDays, setEditDays] = useState(false)
  const [editSlots, setEditSlots] = useState(false)
  const [popover, setPopover] = useState<
    | { mode: 'new'; day: number; slotId: ID }
    | { mode: 'edit'; cell: TimetableCell }
    | null
  >(null)

  const slotIndex = useMemo(
    () => new Map(table.slots.map((s, i) => [s.id, i])),
    [table.slots],
  )

  const covered = useMemo(() => {
    const set = new Set<string>()
    for (const cell of table.cells) {
      const i = slotIndex.get(cell.slotId)
      if (i == null) continue
      const span = Math.max(1, cell.span ?? 1)
      for (let k = 1; k < span; k++) set.add(`${cell.day}-${i + k}`)
    }
    return set
  }, [table.cells, slotIndex])

  const cellAt = (day: number, slotId: ID) =>
    table.cells.find((c) => c.day === day && c.slotId === slotId)

  const saveCells = (cells: TimetableCell[]) => updateTimetable(table.id, { cells })

  const saveDays = async (
    days: string[],
    indexMap: { oldIndex: number; newIndex: number }[],
  ) => {
    const byOld = new Map(indexMap.map((m) => [m.oldIndex, m.newIndex]))
    const cells = table.cells
      .filter((c) => byOld.has(c.day))
      .map((c) => {
        const next = byOld.get(c.day)!
        return next === c.day ? c : { ...c, day: next }
      })
    await updateTimetable(table.id, { days, cells })
  }

  return (
    <div className="ttable-view">
      <div className="ttable-meta">
        <label className="field">
          <span>Name</span>
          <input
            defaultValue={table.name}
            onBlur={(e) => {
              const name = e.target.value.trim()
              if (name && name !== table.name) updateTimetable(table.id, { name })
              else e.target.value = table.name
            }}
          />
        </label>
        <label className="field">
          <span>Linked event</span>
          <select
            value={table.eventId ?? ''}
            onChange={(e) => {
              const v = e.target.value
              void updateTimetable(table.id, { eventId: v || undefined })
            }}
          >
            <option value="">— None —</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title} · {formatStoryRange(
                  ev.storyTime, ev.endTime, project, 'year', ev.approximate,
                  { month: ev.startMonth, day: ev.startDay },
                  { month: ev.endMonth, day: ev.endDay },
                )}
              </option>
            ))}
          </select>
        </label>
        <div className="ttable-toolbar">
          <button type="button" className="btn" onClick={() => setEditDays(true)}>Edit days</button>
          <button type="button" className="btn" onClick={() => setEditSlots(true)}>Edit slots</button>
          <button
            type="button"
            className="btn danger-ghost"
            onClick={async () => {
              if (!confirm(`Delete timetable "${table.name}"?`)) return
              await deleteTimetable(table.id)
              onDeleted()
            }}
          >
            Delete
          </button>
        </div>
      </div>

      <div className="ttable-scroll">
        <div
          className="ttable-grid"
          style={{
            ['--tt-days' as string]: table.days.length,
            ['--tt-slots' as string]: table.slots.length,
          }}
        >
          <div className="ttable-corner" style={{ gridColumn: 1, gridRow: 1 }} aria-hidden />
          {table.days.map((day, di) => (
            <div key={day} className="ttable-day" style={{ gridColumn: di + 2, gridRow: 1 }}>{day}</div>
          ))}
          {table.slots.map((slot, si) => (
            <div
              key={`slot-${slot.id}`}
              className="ttable-slot"
              style={{ gridColumn: 1, gridRow: si + 2 }}
            >
              <strong>{slot.label}</strong>
              {(slot.start || slot.end) && (
                <em>{[slot.start, slot.end].filter(Boolean).join(' – ')}</em>
              )}
            </div>
          ))}
          {table.slots.map((slot, si) =>
            table.days.map((dayName, day) => {
              if (covered.has(`${day}-${si}`)) return null
              const cell = cellAt(day, slot.id)
              if (!cell) {
                return (
                  <button
                    key={`e-${day}-${slot.id}`}
                    type="button"
                    className="ttable-cell is-empty"
                    style={{ gridColumn: day + 2, gridRow: si + 2 }}
                    onClick={() => setPopover({ mode: 'new', day, slotId: slot.id })}
                    aria-label={`Add entry ${dayName} ${slot.label}`}
                  />
                )
              }
              const span = Math.max(1, cell.span ?? 1)
              return (
                <button
                  key={`c-${cell.id}`}
                  type="button"
                  className="ttable-cell is-entry"
                  style={{
                    gridColumn: day + 2,
                    gridRow: `${si + 2} / span ${span}`,
                    ['--cell-color' as string]: cell.color || CELL_PALETTE[0],
                  }}
                  onClick={() => setPopover({ mode: 'edit', cell })}
                >
                  <span className="ttable-entry">
                    <strong>{cell.title}</strong>
                    {unpackNote(cell.note).location && (
                      <em>{unpackNote(cell.note).location}</em>
                    )}
                  </span>
                </button>
              )
            }),
          )}
        </div>
      </div>

      {popover && (
        <CellPopover
          table={table}
          characters={characters}
          seed={popover}
          onClose={() => setPopover(null)}
          onSave={async (cell) => {
            const rest = table.cells.filter((c) => c.id !== cell.id)
            const clash = rest.some((c) => overlaps(c, cell, slotIndex, table.slots.length))
            if (clash) {
              alert('That span overlaps another entry.')
              return
            }
            await saveCells([...rest, cell])
            setPopover(null)
          }}
          onDelete={async (id) => {
            await saveCells(table.cells.filter((c) => c.id !== id))
            setPopover(null)
          }}
        />
      )}

      {editDays && (
        <DaysDialog
          days={table.days}
          usedDays={new Set(table.cells.map((c) => c.day))}
          onCancel={() => setEditDays(false)}
          onSave={async (days, indexMap) => {
            await saveDays(days, indexMap)
            setEditDays(false)
          }}
        />
      )}

      {editSlots && (
        <SlotsDialog
          slots={table.slots}
          cells={table.cells}
          onCancel={() => setEditSlots(false)}
          onSave={async (slots, cells) => {
            await updateTimetable(table.id, { slots, cells })
            setEditSlots(false)
          }}
        />
      )}
    </div>
  )
}

function overlaps(
  a: TimetableCell,
  b: TimetableCell,
  slotIndex: Map<ID, number>,
  slotCount: number,
) {
  if (a.day !== b.day) return false
  const ai = slotIndex.get(a.slotId)
  const bi = slotIndex.get(b.slotId)
  if (ai == null || bi == null) return false
  const aSpan = Math.min(Math.max(1, a.span ?? 1), slotCount - ai)
  const bSpan = Math.min(Math.max(1, b.span ?? 1), slotCount - bi)
  return ai < bi + bSpan && bi < ai + aSpan
}

function CellPopover({
  table, characters, seed, onClose, onSave, onDelete,
}: {
  table: Timetable
  characters: Character[]
  seed: { mode: 'new'; day: number; slotId: ID } | { mode: 'edit'; cell: TimetableCell }
  onClose: () => void
  onSave: (cell: TimetableCell) => void | Promise<void>
  onDelete: (id: ID) => void | Promise<void>
}) {
  const existing = seed.mode === 'edit' ? seed.cell : null
  const unpacked = unpackNote(existing?.note)
  const [title, setTitle] = useState(existing?.title ?? '')
  const [location, setLocation] = useState(unpacked.location)
  const [note, setNote] = useState(unpacked.note)
  const [color, setColor] = useState(existing?.color ?? CELL_PALETTE[0])
  const [day, setDay] = useState(existing?.day ?? (seed.mode === 'new' ? seed.day : 0))
  const [slotId, setSlotId] = useState(existing?.slotId ?? (seed.mode === 'new' ? seed.slotId : table.slots[0]?.id ?? ''))
  const [span, setSpan] = useState(existing?.span ?? 1)
  const [characterIds, setCharacterIds] = useState<ID[]>(existing?.characterIds ?? [])
  const [charQuery, setCharQuery] = useState('')

  const slotIdx = table.slots.findIndex((s) => s.id === slotId)
  const maxSpan = slotIdx >= 0 ? table.slots.length - slotIdx : 1

  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const filtered = characters
    .filter((c) => {
      if (characterIds.includes(c.id)) return false
      const q = charQuery.trim().toLowerCase()
      if (!q) return true
      return c.name.toLowerCase().includes(q) || c.aliases.some((a) => a.toLowerCase().includes(q))
    })
    .slice()
    .sort((a, b) => Number(isPlaceholder(a)) - Number(isPlaceholder(b)) || a.name.localeCompare(b.name))

  return (
    <div className="ttable-veil" onClick={onClose}>
      <aside className="ttable-pop parchment-card" onClick={(e) => e.stopPropagation()}>
        <div className="ttable-pop-head">
          <h2>{existing ? 'Edit entry' : 'New entry'}</h2>
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>

        <label className="field">
          <span>Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </label>

        <div className="ttable-pop-row">
          <label className="field">
            <span>Day</span>
            <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {table.days.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Slot</span>
            <select value={slotId} onChange={(e) => { setSlotId(e.target.value); setSpan(1) }}>
              {table.slots.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Span</span>
            <input
              type="number"
              min={1}
              max={maxSpan}
              value={span}
              onChange={(e) => setSpan(Math.max(1, Math.min(maxSpan, Number(e.target.value) || 1)))}
            />
          </label>
        </div>

        <label className="field">
          <span>Colour</span>
          <div className="ttable-swatches">
            {CELL_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                className={`ttable-swatch ${color === c ? 'on' : ''}`}
                style={{ background: c }}
                aria-label={c}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </label>

        <label className="field">
          <span>Location</span>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Room, hall, deck…"
          />
        </label>

        <label className="field">
          <span>Note</span>
          <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        <div className="ttable-chars">
          <span className="field"><span>Characters</span></span>
          <div className="ttable-char-chips">
            {characterIds.map((id) => {
              const c = byId.get(id)
              if (!c) return null
              return (
                <button
                  key={id}
                  type="button"
                  className="ttable-chip"
                  onClick={() => setCharacterIds((prev) => prev.filter((x) => x !== id))}
                >
                  {c.name} <X size={14} />
                </button>
              )
            })}
          </div>
          <label className="field">
            <span className="sr-only">Search characters</span>
            <input
              value={charQuery}
              onChange={(e) => setCharQuery(e.target.value)}
              placeholder="Search characters…"
            />
          </label>
          {charQuery.trim() && (
            <ul className="ttable-char-pick">
              {filtered.slice(0, 8).map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className={`btn ${isPlaceholder(c) ? 'ttable-char-ph' : ''}`}
                    onClick={() => {
                      setCharacterIds((prev) => [...prev, c.id])
                      setCharQuery('')
                    }}
                  >
                    {c.name}{isPlaceholder(c) ? ' · placeholder' : ''}
                  </button>
                </li>
              ))}
              {filtered.length === 0 && <li className="hand empty-hint">No matches.</li>}
            </ul>
          )}
        </div>

        <div className="card-actions">
          {existing ? (
            <button
              type="button"
              className="btn danger-ghost"
              onClick={() => {
                if (!confirm('Delete this entry?')) return
                void onDelete(existing.id)
              }}
            >
              Delete
            </button>
          ) : (
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          )}
          <button
            type="button"
            className="btn primary"
            disabled={!title.trim() || !slotId}
            onClick={() => {
              const base = existing ?? newCell({
                day, slotId, title: title.trim() || 'Untitled',
              })
              void onSave({
                ...base,
                day,
                slotId,
                span: Math.max(1, Math.min(maxSpan, span)),
                title: title.trim() || 'Untitled',
                note: packNote(location, note),
                color,
                characterIds,
                locationIds: existing?.locationIds ?? [],
              })
            }}
          >
            {existing ? 'Save' : 'Add'}
          </button>
        </div>
      </aside>
    </div>
  )
}

function DaysDialog({
  days, usedDays, onCancel, onSave,
}: {
  days: string[]
  usedDays: Set<number>
  onCancel: () => void
  onSave: (
    days: string[],
    indexMap: { oldIndex: number; newIndex: number }[],
  ) => void | Promise<void>
}) {
  const [draft, setDraft] = useState(() => days.map((name, oldIndex) => ({ name, oldIndex })))

  const applyPreset = (preset: string[]) => {
    setDraft(preset.map((name, i) => ({
      name,
      oldIndex: i < days.length ? i : -1,
    })))
  }

  const removeAt = (i: number) => {
    const row = draft[i]
    if (row.oldIndex >= 0 && usedDays.has(row.oldIndex)) {
      if (!confirm(`Remove "${row.name}"? Entries on that day will be deleted.`)) return
    }
    setDraft((d) => d.filter((_, j) => j !== i))
  }

  return (
    <div className="ttable-veil" onClick={onCancel}>
      <aside className="ttable-pop parchment-card" onClick={(e) => e.stopPropagation()}>
        <div className="ttable-pop-head">
          <h2>Edit days</h2>
          <button type="button" className="btn" onClick={onCancel}>Close</button>
        </div>
        <div className="ttable-toolbar">
          <button type="button" className="btn" onClick={() => applyPreset(DEFAULT_DAYS)}>Mon–Fri</button>
          <button type="button" className="btn" onClick={() => applyPreset(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])}>Mon–Sun</button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const n = Number(prompt('How many days?', String(draft.length)) || 0)
              if (!Number.isFinite(n) || n < 1 || n > 14) return
              setDraft(Array.from({ length: n }, (_, i) => (
                draft[i] ?? { name: `Day ${i + 1}`, oldIndex: -1 }
              )))
            }}
          >
            Custom count
          </button>
        </div>
        <ul className="ttable-edit-list">
          {draft.map((d, i) => (
            <li key={i}>
              <input
                value={d.name}
                onChange={(e) => {
                  const v = e.target.value
                  setDraft((prev) => prev.map((x, j) => (j === i ? { ...x, name: v } : x)))
                }}
              />
              <button type="button" className="btn tl-icon" disabled={draft.length <= 1} aria-label="Remove" title="Remove" onClick={() => removeAt(i)}><X size={16} /></button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn"
          onClick={() => setDraft((d) => [...d, { name: `Day ${d.length + 1}`, oldIndex: -1 }])}
        >
          <Plus size={16} /> Add day
        </button>
        <div className="card-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            disabled={draft.length === 0 || draft.some((d) => !d.name.trim())}
            onClick={() => {
              const names = draft.map((d) => d.name.trim())
              const indexMap = draft
                .map((d, newIndex) => ({ oldIndex: d.oldIndex, newIndex }))
                .filter((m) => m.oldIndex >= 0)
              void onSave(names, indexMap)
            }}
          >
            Save days
          </button>
        </div>
      </aside>
    </div>
  )
}

function SlotsDialog({
  slots, cells, onCancel, onSave,
}: {
  slots: TimetableSlot[]
  cells: TimetableCell[]
  onCancel: () => void
  onSave: (slots: TimetableSlot[], cells: TimetableCell[]) => void | Promise<void>
}) {
  const [draft, setDraft] = useState(() => slots.map((s) => ({ ...s })))

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= draft.length) return
    setDraft((d) => {
      const next = [...d]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  const removeAt = (i: number) => {
    const id = draft[i].id
    const used = cells.some((c) => c.slotId === id)
    if (used && !confirm(`Delete slot "${draft[i].label}"? Entries in it will be removed.`)) return
    setDraft((d) => d.filter((_, j) => j !== i))
  }

  return (
    <div className="ttable-veil" onClick={onCancel}>
      <aside className="ttable-pop parchment-card ttable-pop-wide" onClick={(e) => e.stopPropagation()}>
        <div className="ttable-pop-head">
          <h2>Edit slots</h2>
          <button type="button" className="btn" onClick={onCancel}>Close</button>
        </div>
        <ul className="ttable-edit-list slots">
          {draft.map((s, i) => (
            <li key={s.id}>
              <input
                value={s.label}
                aria-label="Label"
                onChange={(e) => {
                  const v = e.target.value
                  setDraft((prev) => prev.map((x, j) => (j === i ? { ...x, label: v } : x)))
                }}
              />
              <input
                value={s.start ?? ''}
                placeholder="Start"
                aria-label="Start"
                onChange={(e) => {
                  const v = e.target.value
                  setDraft((prev) => prev.map((x, j) => (j === i ? { ...x, start: v || undefined } : x)))
                }}
              />
              <input
                value={s.end ?? ''}
                placeholder="End"
                aria-label="End"
                onChange={(e) => {
                  const v = e.target.value
                  setDraft((prev) => prev.map((x, j) => (j === i ? { ...x, end: v || undefined } : x)))
                }}
              />
              <button type="button" className="btn tl-icon" disabled={i === 0} aria-label="Move up" title="Move up" onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
              <button type="button" className="btn tl-icon" disabled={i === draft.length - 1} aria-label="Move down" title="Move down" onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
              <button type="button" className="btn tl-icon" disabled={draft.length <= 1} aria-label="Remove" title="Remove" onClick={() => removeAt(i)}><X size={16} /></button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn"
          onClick={() => setDraft((d) => [...d, { id: crypto.randomUUID(), label: `Period ${d.length + 1}` }])}
        >
          <Plus size={16} /> Add slot
        </button>
        <div className="card-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            disabled={draft.length === 0 || draft.some((s) => !s.label.trim())}
            onClick={() => {
              const ids = new Set(draft.map((s) => s.id))
              const nextCells = cells.filter((c) => ids.has(c.slotId)).map((c) => {
                const si = draft.findIndex((s) => s.id === c.slotId)
                const max = draft.length - si
                const span = Math.min(Math.max(1, c.span ?? 1), max)
                return span === (c.span ?? 1) ? c : { ...c, span }
              })
              void onSave(
                draft.map((s) => ({
                  ...s,
                  label: s.label.trim(),
                  start: s.start?.trim() || undefined,
                  end: s.end?.trim() || undefined,
                })),
                nextCells,
              )
            }}
          >
            Save slots
          </button>
        </div>
      </aside>
    </div>
  )
}

function VeilForm({
  title, placeholder, submitLabel, onCancel, onSubmit,
}: {
  title: string
  placeholder: string
  submitLabel: string
  onCancel: () => void
  onSubmit: (name: string) => void | Promise<void>
}) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="ttable-veil" onClick={onCancel}>
      <form
        className="ttable-pop parchment-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!name.trim() || busy) return
          setBusy(true)
          try { await onSubmit(name.trim()) }
          finally { setBusy(false) }
        }}
      >
        <h2>{title}</h2>
        <label className="field">
          <span>Name</span>
          <input
            value={name}
            placeholder={placeholder}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </label>
        <div className="card-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!name.trim() || busy}>{submitLabel}</button>
        </div>
      </form>
    </div>
  )
}
