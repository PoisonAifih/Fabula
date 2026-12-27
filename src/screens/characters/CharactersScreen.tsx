import { useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  hasIncarnationPath, INCARNATION_LOOP,
  addRelation, createCharacter, deleteCharacter, isDuplicateRelation,
  listCharacters, listRelations, listRelationsFor, removeRelation, updateCharacter,
} from '../../db/characters'
import { db } from '../../db/db'
import { eventAncestorPath, listEvents, listEventsForCharacter } from '../../db/timelines'
import { listTimetableEntriesForCharacter } from '../../db/timetables'
import { listNotesForLinked } from '../../db/notes'
import { noteLabel } from '../../db/noteView'
import type { Character, ID, Project, Relation, RelationType } from '../../db/schema'
import AlertBadge from '../../components/AlertBadge'
import { checkSiblingOrder, isPlaceholder } from '../../lib/checks'
import { fileToPortraitDataUrl, monogram } from '../../lib/portrait'
import { ordinalLabel, relatedSiblingGroup, sortSiblings } from '../../lib/siblings'
import { hasParentPath } from '../trees/layout'
import YearInput from '../../components/YearInput'
import { formatStoryRange } from '../../lib/time'
import DetectDrawer from './DetectDrawer'
import './characters.css'
import { ChevronDown, ChevronRight, Plus, Sparkles, CircleQuestionMark, Users, X } from 'lucide-react'
import Button from '../../ui/Button'
import { Dialog } from '../../ui/Popup'
import { Field, Input, Select, Textarea } from '../../ui/Field'

type BondKind =
  | 'parent_of' | 'child_of'
  | 'adopted_parent_of' | 'adopted_child_of'
  | 'distant_ancestor_of' | 'distant_descendant_of'
  | 'spouse' | 'partner' | 'sibling' | 'cousin' | 'reincarnation_of' | 'past_life_of' | 'rival' | 'other'

const BOND_OPTIONS: { id: BondKind; label: string }[] = [
  { id: 'parent_of', label: 'is parent of' },
  { id: 'child_of', label: 'is child of' },
  { id: 'adopted_parent_of', label: 'adopted parent of' },
  { id: 'adopted_child_of', label: 'adopted child of' },
  { id: 'distant_ancestor_of', label: 'is distant ancestor of' },
  { id: 'distant_descendant_of', label: 'is distant descendant of' },
  { id: 'spouse', label: 'spouse of' },
  { id: 'partner', label: 'partner of' },
  { id: 'sibling', label: 'sibling of' },
  { id: 'cousin', label: 'cousin of' },
  { id: 'reincarnation_of', label: 'Reincarnation of' },
  { id: 'past_life_of', label: 'Past life of' },
  { id: 'rival', label: 'rival of' },
  { id: 'other', label: 'other' },
]

function bondToRelation(selfId: ID, otherId: ID, bond: BondKind): { fromId: ID; toId: ID; type: RelationType } {
  switch (bond) {
    case 'parent_of': return { fromId: selfId, toId: otherId, type: 'parent' }
    case 'child_of': return { fromId: otherId, toId: selfId, type: 'parent' }
    case 'adopted_parent_of': return { fromId: selfId, toId: otherId, type: 'adopted' }
    case 'adopted_child_of': return { fromId: otherId, toId: selfId, type: 'adopted' }
    case 'distant_ancestor_of': return { fromId: selfId, toId: otherId, type: 'descendant' }
    case 'distant_descendant_of': return { fromId: otherId, toId: selfId, type: 'descendant' }
    case 'spouse': return { fromId: selfId, toId: otherId, type: 'spouse' }
    case 'partner': return { fromId: selfId, toId: otherId, type: 'partner' }
    case 'sibling': return { fromId: selfId, toId: otherId, type: 'sibling' }
    case 'cousin': return { fromId: selfId, toId: otherId, type: 'cousin' }
    case 'reincarnation_of': return { fromId: otherId, toId: selfId, type: 'incarnation' }
    case 'past_life_of': return { fromId: selfId, toId: otherId, type: 'incarnation' }
    case 'rival': return { fromId: selfId, toId: otherId, type: 'rival' }
    case 'other': return { fromId: selfId, toId: otherId, type: 'other' }
  }
}

function gapPhrase(generations?: number) {
  if (generations == null) return 'unknown generations between'
  return `${generations} generation${generations === 1 ? '' : 's'} between`
}

export default function CharactersScreen({ project }: { project: Project }) {
  const { entityId: characterId } = useParams()
  const navigate = useNavigate()
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!characterId) return { id: null as ID | null, c: null as Character | null }
    const c = await db.characters.get(characterId)
    return { id: characterId, c: c && !c.deletedAt ? c : null }
  }, [characterId])
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [placeholdersOpen, setPlaceholdersOpen] = useState(false)
  const [detectOpen, setDetectOpen] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return characters
    return characters.filter((c) =>
      c.name.toLowerCase().includes(q)
      || c.aliases.some((a) => a.toLowerCase().includes(q)),
    )
  }, [characters, query])

  const mainList = useMemo(() => filtered.filter((c) => !isPlaceholder(c)), [filtered])
  const placeholderList = useMemo(() => filtered.filter((c) => isPlaceholder(c)), [filtered])
  const searching = query.trim().length > 0

  const routedReady = routed !== undefined && routed.id === (characterId ?? null)
  const routedCharacter = routedReady ? routed.c : undefined
  const selected: Character | null = !characterId
    ? null
    : (routedCharacter ?? characters.find((c) => c.id === characterId) ?? null)

  if (routedReady && characterId && routed.c === null) {
    return <Navigate to={`/p/${project.id}/characters`} replace />
  }

  return (
    <div className="chars">
      <aside className="chars-rail">
        <div className="chars-rail-head">
          <h2 className="section-label"><Users size={20} /> Roster</h2>
          <div className="chars-rail-actions">
            <Button size="small" onClick={() => setCreating(true)}><Plus size={16} /> New character</Button>
            <Button
              size="small"
              onClick={async () => {
                const c = await createCharacter(project.id, 'Unknown', { placeholder: true })
                navigate(`/p/${project.id}/characters/${c.id}`)
              }}
            >
              <Plus size={16} /> Placeholder
            </Button>
            <Button size="small" onClick={() => setDetectOpen(true)}>
              <Sparkles size={16} /> Detect from story
            </Button>
          </div>
        </div>
        <Field label="Search" hideLabel className="chars-search">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or alias…"
          />
        </Field>
        {filtered.length === 0 ? (
          <p className="hand empty-hint">{characters.length ? 'No matches.' : 'No souls recorded yet.'}</p>
        ) : (
          <>
            <ul className="chars-list">
              {mainList.map((c) => (
                <li key={c.id}>
                  <RosterCard projectId={project.id} character={c} selectedId={characterId} />
                </li>
              ))}
            </ul>
            {placeholderList.length > 0 && (
              <div className="placeholder-group">
                <button
                  type="button"
                  className="placeholder-toggle"
                  onClick={() => setPlaceholdersOpen((o) => !o)}
                  aria-expanded={searching || placeholdersOpen}
                >
                  Placeholders ({placeholderList.length})
                  {(searching || placeholdersOpen) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </button>
                {(searching || placeholdersOpen) && (
                  <ul className="chars-list placeholder-list">
                    {placeholderList.map((c) => (
                      <li key={c.id}>
                        <RosterCard projectId={project.id} character={c} selectedId={characterId} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </aside>

      <div className="chars-detail">
        {selected ? (
          <Dossier
            key={selected.id}
            character={selected}
            project={project}
            characters={characters}
            onDeleted={() => navigate(`/p/${project.id}/characters`)}
          />
        ) : (
          <div className="coming">
            <h2>Characters</h2>
            <p className="hand">Select a dossier, or ink a new name.</p>
          </div>
        )}
      </div>

      {creating && (
        <VeilForm
          title="New Dossier"
          placeholder="Lysandra Vale"
          submitLabel="Open dossier"
          onCancel={() => setCreating(false)}
          onSubmit={async (name) => {
            const c = await createCharacter(project.id, name)
            setCreating(false)
            navigate(`/p/${project.id}/characters/${c.id}`)
          }}
        />
      )}

      {detectOpen && (
        <DetectDrawer project={project} onClose={() => setDetectOpen(false)} />
      )}
    </div>
  )
}

function RosterCard({ projectId, character: c, selectedId }: {
  projectId: ID
  character: Character
  selectedId?: string
}) {
  return (
    <Link
      to={`/p/${projectId}/characters/${c.id}`}
      className={`dossier-card ${c.id === selectedId ? 'on' : ''} ${isPlaceholder(c) ? 'placeholder' : ''}`}
    >
      <Thumb character={c} />
      <span className="dossier-card-text">
        <span className="dossier-card-name">{c.name}</span>
        {c.role && <span className="dossier-card-role">{c.role}</span>}
      </span>
    </Link>
  )
}

function Thumb({ character: c }: { character: Character }) {
  if (isPlaceholder(c) && !c.portrait) {
    return <span className="dossier-mono placeholder-sil" aria-hidden><CircleQuestionMark size={18} /></span>
  }
  if (c.portrait) return <img src={c.portrait} alt="" className="dossier-thumb" />
  return <span className="dossier-mono" aria-hidden>{monogram(c.name)}</span>
}

function ageLine(c: Character, presentTime: number) {
  if (c.birthTime == null) return null
  if (c.deathTime != null) {
    const span = c.deathTime - c.birthTime
    return `died aged ${fmtYears(span)}`
  }
  return `Age at story present: ${fmtYears(presentTime - c.birthTime)}`
}

function fmtYears(n: number) {
  const abs = Math.abs(n)
  const s = Number.isInteger(abs) ? String(abs) : abs.toFixed(1)
  return `${s}`
}

function Dossier({ character: c, project, characters, onDeleted }: {
  character: Character
  project: Project
  characters: Character[]
  onDeleted: () => void
}) {
  const relations = useLiveQuery(() => listRelationsFor(c.id), [c.id], [])
  const allRelations = useLiveQuery(() => listRelations(project.id), [project.id], [])
  const byId = useMemo(() => new Map(characters.map((x) => [x.id, x])), [characters])
  const age = ageLine(c, project.presentTime)
  const fieldEntries = Object.entries(c.fields)
  const anchor = project.anchorLabel || 'Year 0'
  const siblingGroup = useMemo(
    () => relatedSiblingGroup(c.id, allRelations, byId),
    [c.id, allRelations, byId],
  )
  const siblingWarn = useMemo(() => checkSiblingOrder(siblingGroup), [siblingGroup])
  const autoOrdinal = useMemo(() => {
    if (siblingGroup.length < 2) return null
    const ordered = sortSiblings(siblingGroup.map((s) => ({ ...s, birthOrder: undefined })))
    const idx = ordered.findIndex((s) => s.id === c.id)
    if (idx < 0) return null
    return `${ordinalLabel(idx + 1)} of ${ordered.length}`
  }, [siblingGroup, c.id])

  const nameRef = useRef<HTMLInputElement>(null)

  return (
    <div className="dossier">
      {isPlaceholder(c) && (
        <div className="placeholder-banner" role="status">
          <span>Placeholder character — not important</span>
          <Button
            variant="primary"
            onClick={async () => {
              await updateCharacter(c.id, { placeholder: undefined })
              window.setTimeout(() => nameRef.current?.focus(), 50)
            }}
          >
            Make it a real character
          </Button>
        </div>
      )}
      <header className="dossier-head">
        <div className="portrait-slot">
          {c.portrait ? (
            <img src={c.portrait} alt="" className="portrait" />
          ) : isPlaceholder(c) ? (
            <span className="portrait-empty placeholder-sil" aria-hidden><CircleQuestionMark size={48} /></span>
          ) : (
            <span className="portrait-empty" aria-hidden>{monogram(c.name)}</span>
          )}
          <Field label="Portrait URL">
            <Input
              defaultValue={c.portrait?.startsWith('data:') ? '' : (c.portrait ?? '')}
              placeholder="https://…"
              onBlur={(e) => {
                const v = e.target.value.trim()
                if (v) updateCharacter(c.id, { portrait: v })
              }}
            />
          </Field>
          <label className="portrait-pick">
            <span>Upload image</span>
            <input
              type="file"
              accept="image/*"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                const dataUrl = await fileToPortraitDataUrl(file)
                await updateCharacter(c.id, { portrait: dataUrl })
              }}
            />
          </label>
          {c.portrait && (
            <Button size="small" className="portrait-clear" onClick={() => updateCharacter(c.id, { portrait: undefined })}>
              Clear portrait
            </Button>
          )}
        </div>

        <div className="dossier-title">
          <p className="dossier-file-mark">Admission file · {project.title}</p>
          <Field label={<>Name <AlertBadge projectId={project.id} sourceId={c.id} /></>}>
            <Input
              ref={nameRef}
              defaultValue={c.name}
              onBlur={(e) => e.target.value.trim() && updateCharacter(c.id, { name: e.target.value.trim() })}
            />
          </Field>
          <Field label="Role">
            <Input
              defaultValue={c.role ?? ''}
              onBlur={(e) => updateCharacter(c.id, { role: e.target.value.trim() || undefined })}
            />
          </Field>
          {age && <p className="dossier-age">{age}</p>}
          <Button
            variant="danger"
            onClick={async () => {
              if (!confirm(`Strike "${c.name}" from the record?`)) return
              await deleteCharacter(c.id)
              onDeleted()
            }}
          >
            Delete character
          </Button>
        </div>
      </header>

      <section>
        <h2 className="section-label"><em>01</em> Vital dates</h2>
        <div className="dossier-grid">
          <Field label={project.calendarYear != null
                ? 'Birth (calendar year)'
                : `Birth (years from “${anchor}”)`}>
            <YearInput
              key={`birth-${c.id}-${project.calendarYear ?? 's'}-${project.eraBeforeLabel ?? ''}`}
              value={c.birthTime}
              project={project}
              mode="year"
              allowEmpty
              onChange={(v) => updateCharacter(c.id, { birthTime: v })}
            />
          </Field>
          <Field label={project.calendarYear != null
                ? 'Death (calendar year)'
                : `Death (years from “${anchor}”)`}>
            <YearInput
              key={`death-${c.id}-${project.calendarYear ?? 's'}-${project.eraBeforeLabel ?? ''}`}
              value={c.deathTime}
              project={project}
              mode="year"
              allowEmpty
              onChange={(v) => updateCharacter(c.id, { deathTime: v })}
            />
          </Field>
          <Field label="Child number">
            <Select
              value={c.birthOrder ?? ''}
              onChange={(e) => {
                const v = e.target.value
                updateCharacter(c.id, { birthOrder: v === '' ? undefined : Number(v) })
              }}
            >
              <option value="">Auto (by birth year)</option>
              {Array.from({ length: Math.max(siblingGroup.length, 8) }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </Select>
            {autoOrdinal && (
              <span className="child-auto-hint">Auto: {autoOrdinal} (by birth year)</span>
            )}
            {siblingWarn.length > 0 && (
              <span className="child-order-warn" role="status">{siblingWarn[0]}</span>
            )}
          </Field>
          <Field label="Aliases (comma separated)" className="wide">
            <Input
              defaultValue={c.aliases.join(', ')}
              onBlur={(e) => {
                const aliases = e.target.value.split(',').map((s) => s.trim()).filter(Boolean)
                updateCharacter(c.id, { aliases })
              }}
            />
          </Field>
        </div>
      </section>

      <section>
        <h2 className="section-label"><em>02</em> Biography</h2>
        <Field label="Biography" hideLabel>
          <Textarea
            rows={5}
            defaultValue={c.bio}
            onBlur={(e) => updateCharacter(c.id, { bio: e.target.value })}
          />
        </Field>
      </section>

      <section>
        <h2 className="section-label"><em>03</em> Custom fields</h2>
        <div className="custom-fields">
          {fieldEntries.map(([key, value]) => (
            <div key={key} className="custom-row">
              <Field label={key}>
                <Input
                  defaultValue={value}
                  onBlur={(e) => updateCharacter(c.id, { fields: { ...c.fields, [key]: e.target.value } })}
                />
              </Field>
              <Button
                size="icon"
                aria-label="Remove field"
                title="Remove field"
                onClick={() => {
                  const next = { ...c.fields }
                  delete next[key]
                  updateCharacter(c.id, { fields: next })
                }}
              >
                <X size={16} />
              </Button>
            </div>
          ))}
          <AddFieldForm
            onAdd={(key, value) => {
              if (!key.trim() || key in c.fields) return
              updateCharacter(c.id, { fields: { ...c.fields, [key.trim()]: value } })
            }}
          />
        </div>
      </section>

      <section className="secret-block">
        <h2 className="section-label"><em>04</em> Secret</h2>
        <div className="stamp-wrap">
          <Field label="Secret" hideLabel>
            <Textarea
              rows={3}
              className="secret-ink"
              defaultValue={c.secret ?? ''}
              placeholder="Stamped under seal…"
              onBlur={(e) => updateCharacter(c.id, { secret: e.target.value.trim() || undefined })}
            />
          </Field>
          {c.secret && <span className="stamp" aria-hidden>CONFIDENTIAL</span>}
        </div>
      </section>

      <section>
        <h2 className="section-label"><em>05</em> Relations</h2>
        <RelationEditor
          projectId={project.id}
          character={c}
          characters={characters}
          relations={relations}
          byId={byId}
          allRelations={allRelations}
        />
      </section>

      <section>
        <h2 className="section-label"><em>06</em> Appears in</h2>
        <AppearsIn character={c} project={project} />
      </section>

      <section>
        <h2 className="section-label"><em>07</em> Timetable</h2>
        <TimetableHits character={c} project={project} />
      </section>

      <section>
        <h2 className="section-label"><em>08</em> Linked notes</h2>
        <LinkedRefs entityId={c.id} projectId={project.id} />
      </section>
    </div>
  )
}

function LinkedRefs({ entityId, projectId }: { entityId: ID; projectId: ID }) {
  const refs = useLiveQuery(
    () => listNotesForLinked(projectId, entityId),
    [projectId, entityId],
    [],
  )
  if (refs.length === 0) {
    return <p className="hand empty-hint">No linked notes.</p>
  }
  return (
    <div className="refs-back-chips">
      {refs.map((r) => (
        <Link key={r.id} to={`/p/${projectId}/references/${r.id}`} className="ref-chip">
          {noteLabel(r)}
        </Link>
      ))}
    </div>
  )
}

function AppearsIn({ character, project }: { character: Character; project: Project }) {
  const events = useLiveQuery(() => listEventsForCharacter(character.id), [character.id], [])
  const byId = useMemo(() => new Map(events.map((e) => [e.id, e])), [events])
  // Need full project events for ancestor titles outside this character's set.
  const allEvents = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const allById = useMemo(() => {
    const m = new Map(byId)
    for (const e of allEvents) m.set(e.id, e)
    return m
  }, [byId, allEvents])

  if (events.length === 0) {
    return <p className="hand empty-hint">No chronicle entries yet.</p>
  }
  return (
    <ul className="appears-list">
      {events.map((ev) => {
        const age = character.birthTime != null
          ? ` · age ${fmtYears(ev.storyTime - character.birthTime)}`
          : ''
        const path = eventAncestorPath(ev, allById).join(' › ')
        return (
          <li key={ev.id}>
            <Link to={`/p/${project.id}/timelines/${ev.id}`} className="appears-link">
              <span className="appears-title">{path}</span>
              <span className="appears-meta">
                {formatStoryRange(
                  ev.storyTime, ev.endTime, project, 'year', ev.approximate,
                  { month: ev.startMonth, day: ev.startDay },
                  { month: ev.endMonth, day: ev.endDay },
                )}{age}
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function TimetableHits({ character, project }: { character: Character; project: Project }) {
  const hits = useLiveQuery(
    () => listTimetableEntriesForCharacter(project.id, character.id),
    [project.id, character.id],
    [],
  )
  if (hits.length === 0) {
    return <p className="hand empty-hint">Not on any timetable yet.</p>
  }
  return (
    <ul className="appears-list">
      {hits.map((h) => (
        <li key={`${h.timetableId}-${h.cellId}`}>
          <Link to={`/p/${project.id}/timetables/${h.timetableId}`} className="appears-link">
            <span className="appears-title">{h.title}</span>
            <span className="appears-meta">
              {h.timetableName} · {h.day} · {h.slotLabel}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function relationPhrase(r: Relation, selfId: ID, byId: Map<ID, Character>) {
  const otherId = r.fromId === selfId ? r.toId : r.fromId
  const other = byId.get(otherId)?.name ?? 'Unknown'
  const label = r.label ? ` (${r.label})` : ''
  if (r.type === 'parent') {
    return r.fromId === selfId ? `parent of ${other}${label}` : `child of ${other}${label}`
  }
  if (r.type === 'adopted') {
    return r.fromId === selfId ? `adoptive parent of ${other}${label}` : `adopted child of ${other}${label}`
  }
  if (r.type === 'descendant') {
    const gap = gapPhrase(r.generations)
    return r.fromId === selfId
      ? `distant ancestor of ${other} (${gap})${label}`
      : `distant descendant of ${other} (${gap})${label}`
  }
  return `${r.type} of ${other}${label}`
}

function IncarnationLink({ relation: r, selfId, byId, projectId }: {
  relation: Relation
  selfId: ID
  byId: Map<ID, Character>
  projectId: ID
}) {
  const later = r.toId === selfId
  const otherId = later ? r.fromId : r.toId
  return (
    <>
      {later ? 'Reincarnation of ' : 'Past life of '}
      <Link to={`/p/${projectId}/characters/${otherId}`}>{byId.get(otherId)?.name ?? 'Unknown'}</Link>
      {r.label ? ` (${r.label})` : ''}
    </>
  )
}

function RelationEditor({ projectId, character, characters, relations, byId, allRelations }: {
  projectId: ID
  character: Character
  characters: Character[]
  relations: Relation[]
  byId: Map<ID, Character>
  allRelations: Relation[]
}) {
  const others = characters.filter((x) => x.id !== character.id)
  const [toId, setToId] = useState(others[0]?.id ?? '')
  const [bond, setBond] = useState<BondKind>('parent_of')
  const [secondParentId, setSecondParentId] = useState('')
  const [generations, setGenerations] = useState('')
  const [label, setLabel] = useState('')
  const [dupMsg, setDupMsg] = useState('')
  const needsSecond = bond === 'child_of' || bond === 'adopted_child_of'
  const needsGap = bond === 'distant_ancestor_of' || bond === 'distant_descendant_of'
  const secondOptions = others.filter((o) => o.id !== toId)

  return (
    <div className="rel-block">
      <ul className="rel-list">
        {relations.map((r) => {
          const filled = r.type === 'descendant' && hasParentPath(r.fromId, r.toId, allRelations)
          return (
            <li key={r.id} className="rel-row">
              <span>
                {r.type === 'incarnation'
                  ? <IncarnationLink relation={r} selfId={character.id} byId={byId} projectId={projectId} />
                  : relationPhrase(r, character.id, byId)}
                {filled && (
                  <span className="gap-filled-hint">
                    {' '}This gap is now filled — you can remove the distant link.
                  </span>
                )}
              </span>
              <Button size="small" aria-label="Remove relation" title="Remove relation" onClick={() => removeRelation(r.id)}><X size={16} /></Button>
            </li>
          )
        })}
        {relations.length === 0 && <li className="hand empty-hint">No bonds recorded.</li>}
      </ul>

      {others.length === 0 ? (
        <p className="hint">Add another character to link a relation.</p>
      ) : (
        <form
          className="rel-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!toId) return
            const mapped = bondToRelation(character.id, toId, bond)
            if (isDuplicateRelation(relations, mapped.fromId, mapped.toId, mapped.type)) {
              setDupMsg('That bond is already recorded.')
              return
            }
            if (mapped.type === 'incarnation' && hasIncarnationPath(mapped.toId, mapped.fromId, allRelations)) {
              setDupMsg(INCARNATION_LOOP)
              return
            }
            const pending = [...relations]
            const push = (fromId: ID, toId2: ID, type: RelationType) => {
              pending.push({
                id: `pending-${pending.length}`,
                projectId,
                fromId,
                toId: toId2,
                type,
                createdAt: 0,
                updatedAt: 0,
              })
            }
            const gens = needsGap && generations.trim() !== ''
              ? Number(generations)
              : undefined
            setDupMsg('')
            addRelation({
              projectId,
              ...mapped,
              label: label || undefined,
              generations: Number.isFinite(gens) ? gens : undefined,
            })
            push(mapped.fromId, mapped.toId, mapped.type)

            if (needsSecond && secondParentId && secondParentId !== toId) {
              const secondType: RelationType = bond === 'adopted_child_of' ? 'adopted' : 'parent'
              if (isDuplicateRelation(pending, secondParentId, character.id, secondType)) {
                setDupMsg('Second parent bond was already recorded.')
              } else {
                addRelation({
                  projectId,
                  fromId: secondParentId,
                  toId: character.id,
                  type: secondType,
                  label: label || undefined,
                })
              }
            }
            setLabel('')
            setSecondParentId('')
            setGenerations('')
          }}
        >
          <Field label="Bond">
            <Select value={bond} onChange={(e) => { setBond(e.target.value as BondKind); setDupMsg(''); setSecondParentId('') }}>
              {BOND_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="Other character">
            <Select value={toId} onChange={(e) => { setToId(e.target.value); setDupMsg('') }}>
              {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </Field>
          {needsSecond && (
            <Field label="Second parent">
              <Select value={secondParentId} onChange={(e) => { setSecondParentId(e.target.value); setDupMsg('') }}>
                <option value="">— none —</option>
                {secondOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            </Field>
          )}
          {needsGap && (
            <Field label="Generations in between">
              <Input
                type="number"
                min={1}
                value={generations}
                onChange={(e) => setGenerations(e.target.value)}
                placeholder="blank = unknown"
              />
            </Field>
          )}
          <Field label="Label">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="optional" />
          </Field>
          <Button type="submit" variant="primary">Add relation</Button>
          {dupMsg && <p className="rel-dup" role="status">{dupMsg}</p>}
        </form>
      )}
    </div>
  )
}

function AddFieldForm({ onAdd }: { onAdd: (key: string, value: string) => void }) {
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  return (
    <form
      className="add-field"
      onSubmit={(e) => {
        e.preventDefault()
        if (!key.trim()) return
        onAdd(key, value)
        setKey('')
        setValue('')
      }}
    >
      <Field label="Label">
        <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="House" />
      </Field>
      <Field label="Value">
        <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Ashen" />
      </Field>
      <Button type="submit" disabled={!key.trim()}>Add</Button>
    </form>
  )
}

function VeilForm({ title, placeholder, submitLabel, onCancel, onSubmit }: {
  title: string
  placeholder: string
  submitLabel: string
  onCancel: () => void
  onSubmit: (name: string) => void
}) {
  const [name, setName] = useState('')
  return (
    <Dialog label={title} onClose={onCancel}>
      <form
        className="parchment-card"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) onSubmit(name.trim())
        }}
      >
        <h2>{title}</h2>
        <Field label="Name">
          <Input data-autofocus value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholder} />
        </Field>
        <div className="card-actions">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim()}>{submitLabel}</Button>
        </div>
      </form>
    </Dialog>
  )
}
