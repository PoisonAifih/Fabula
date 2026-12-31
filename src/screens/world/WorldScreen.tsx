import { useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { CalendarClock, Flag, MapPin, Package, Plus, X } from 'lucide-react'
import { listBoards } from '../../db/boards'
import { listCharacters } from '../../db/characters'
import { db } from '../../db/db'
import { createEntity, deleteEntity, listEntities, updateEntity } from '../../db/entities'
import {
  createEvent, createTimeline, deleteEventKeepChildren, listEvents, listTimelines, updateEvent,
} from '../../db/timelines'
import type { Entity, ID, Project, StoryEvent } from '../../db/schema'
import { fileToPortraitDataUrl, monogram } from '../../lib/portrait'
import { formatStoryRange } from '../../lib/time'
import Button from '../../ui/Button'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import { AddFieldForm, LinkedRefs, VeilForm } from '../characters/CharactersScreen'
import '../characters/characters.css'
import './world.css'

type Kind = 'location' | 'item' | 'event' | 'faction'

const KINDS: Record<Kind, {
  tab: string; one: string; icon: typeof MapPin; kindLabel?: string; kindHint?: string; nameHint: string
}> = {
  location: { tab: 'Places', one: 'place', icon: MapPin, kindLabel: 'Kind of place', kindHint: 'City, forest, house…', nameHint: 'The Old Harbour' },
  item: { tab: 'Items', one: 'item', icon: Package, kindLabel: 'Kind of item', kindHint: 'Weapon, letter, heirloom…', nameHint: 'The Silver Key' },
  event: { tab: 'Events', one: 'event', icon: CalendarClock, nameHint: 'The Harvest Ball' },
  // Not offered for new entries; only shown so older ones stay reachable.
  faction: { tab: 'Factions', one: 'faction', icon: Flag, nameHint: '' },
}

/** What places, items and events have in common on this page. */
type Entry = {
  id: ID
  kind: Kind
  name: string
  type?: string
  aliases: string[]
  picture?: string
  text: string
  fields: Record<string, string>
  secret?: string
  event?: StoryEvent
}

type Changes = Partial<Pick<Entry, 'name' | 'type' | 'aliases' | 'picture' | 'text' | 'fields' | 'secret'>>

function fromEntity(e: Entity): Entry {
  return {
    id: e.id, kind: e.kind as Kind, name: e.name, type: e.type, aliases: e.aliases ?? [],
    picture: e.picture, text: e.body, fields: e.fields ?? {}, secret: e.secret,
  }
}

function fromEvent(e: StoryEvent): Entry {
  return {
    id: e.id, kind: 'event', name: e.title, aliases: [],
    picture: e.picture, text: e.notes, fields: e.fields ?? {}, secret: e.secret, event: e,
  }
}

function saveEntry(entry: Entry, { name, text, type, aliases, ...rest }: Changes) {
  if (entry.kind === 'event') {
    return updateEvent(entry.id, {
      ...rest,
      ...(name === undefined ? {} : { title: name }),
      ...(text === undefined ? {} : { notes: text }),
    })
  }
  return updateEntity(entry.id, {
    ...rest,
    ...(name === undefined ? {} : { name }),
    ...(text === undefined ? {} : { body: text }),
    ...(type === undefined ? {} : { type }),
    ...(aliases === undefined ? {} : { aliases }),
  })
}

function eventDate(ev: StoryEvent, project: Project) {
  return formatStoryRange(
    ev.storyTime, ev.endTime, project, 'year', ev.approximate,
    { month: ev.startMonth, day: ev.startDay },
    { month: ev.endMonth, day: ev.endDay },
  )
}

export default function WorldScreen({ project }: { project: Project }) {
  const { entityId } = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const base = `/p/${project.id}/world`
  const entities = useLiveQuery(() => listEntities(project.id), [project.id])
  const events = useLiveQuery(() => listEvents(project.id), [project.id])
  // Looked up on its own: right after adding, the lists above have not caught up yet.
  const routed = useLiveQuery(async () => {
    if (!entityId) return null
    const row = await db.entities.get(entityId) ?? await db.events.get(entityId)
    return { id: entityId, found: !!row && !row.deletedAt && row.projectId === project.id }
  }, [entityId, project.id])
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)

  const entries = useMemo(() => {
    if (!entities || !events) return null
    return [...entities.filter((e) => e.kind !== 'note').map(fromEntity), ...events.map(fromEvent)]
  }, [entities, events])

  if (!entries) return null
  const selected = entityId ? entries.find((e) => e.id === entityId) ?? null : null
  if (entityId && !selected && routed?.id === entityId && !routed.found) return <Navigate to={base} replace />

  const asked = search.get('tab')
  const kind: Kind = selected?.kind ?? (asked && asked in KINDS ? asked as Kind : 'location')
  const { one, tab, nameHint } = KINDS[kind]
  const tabs = (Object.keys(KINDS) as Kind[])
    .filter((k) => k !== 'faction' || kind === 'faction' || entries.some((e) => e.kind === 'faction'))
  const inTab = entries.filter((e) => e.kind === kind)
  const q = query.trim().toLowerCase()
  const shown = inTab.filter((e) => [e.name, ...e.aliases].some((n) => n.toLowerCase().includes(q)))

  const create = async (name: string) => {
    let id: ID
    if (kind === 'event') {
      const line = (await listTimelines(project.id))[0] ?? await createTimeline(project.id, 'Timeline 1')
      id = (await createEvent({
        projectId: project.id, timelineId: line.id, title: name, storyTime: project.presentTime,
      })).id
    } else {
      id = (await createEntity(project.id, kind, name)).id
    }
    setCreating(false)
    setQuery('')
    navigate(`${base}/${id}`)
  }

  return (
    <div className="chars">
      <aside className="chars-rail">
        <div className="world-tabs" role="group" aria-label="What to show">
          {tabs.map((k) => {
            const Icon = KINDS[k].icon
            return (
              <Button
                key={k}
                size="small"
                variant={k === kind ? 'primary' : 'normal'}
                aria-pressed={k === kind}
                onClick={() => { setQuery(''); navigate(`${base}?tab=${k}`) }}
              >
                <Icon size={15} /> {KINDS[k].tab}
              </Button>
            )
          })}
        </div>
        {kind !== 'faction' && (
          <div className="chars-rail-head">
            <Button size="small" onClick={() => setCreating(true)}><Plus size={16} /> New {one}</Button>
          </div>
        )}
        <Field label="Search" hideLabel className="chars-search">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${tab.toLowerCase()}…`} />
        </Field>
        {shown.length === 0 ? (
          <p className="hand empty-hint">{inTab.length ? 'No matches.' : `No ${tab.toLowerCase()} yet.`}</p>
        ) : (
          <ul className="chars-list">
            {shown.map((e) => (
              <li key={e.id}>
                <Link to={`${base}/${e.id}`} className={`dossier-card ${e.id === entityId ? 'on' : ''}`}>
                  {e.picture
                    ? <img src={e.picture} alt="" className="dossier-thumb" />
                    : <span className="dossier-mono" aria-hidden>{monogram(e.name)}</span>}
                  <span className="dossier-card-text">
                    <span className="dossier-card-name">{e.name}</span>
                    {(e.event || e.type) && (
                      <span className="dossier-card-role">{e.event ? eventDate(e.event, project) : e.type}</span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="chars-detail">
        {selected ? (
          <Details
            key={selected.id}
            entry={selected}
            project={project}
            places={entries.filter((e) => e.kind === 'location')}
            events={events ?? []}
            onDeleted={() => navigate(`${base}?tab=${kind}`)}
          />
        ) : (
          <div className="coming">
            <h2>{tab}</h2>
            <p className="hand">
              {kind === 'event'
                ? 'Pick an event to write its details. These are the same events as in Timelines.'
                : `Pick one from the list${kind === 'faction' ? '.' : `, or add a new ${one}.`}`}
            </p>
          </div>
        )}
      </div>

      {creating && (
        <VeilForm
          title={`New ${one}`}
          placeholder={nameHint}
          submitLabel={`Add ${one}`}
          onCancel={() => setCreating(false)}
          onSubmit={(name) => void create(name)}
        />
      )}
    </div>
  )
}

function Details({ entry: e, project, places, events, onDeleted }: {
  entry: Entry
  project: Project
  places: Entry[]
  events: StoryEvent[]
  onDeleted: () => void
}) {
  const { one, kindLabel, kindHint } = KINDS[e.kind]
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const boards = useLiveQuery(
    async () => (await listBoards(project.id)).filter((b) => b.nodes.some((n) => n.refId === e.id)),
    [project.id, e.id],
    [],
  )
  const save = (changes: Changes) => void saveEntry(e, changes)
  const ev = e.event

  const remove = async () => {
    const warning = ev
      ? `Delete "${e.name}"? It will also leave your timeline.`
      : `Delete "${e.name}"? It will also leave your map boards.`
    if (!confirm(warning)) return
    if (ev) await deleteEventKeepChildren(e.id)
    else await deleteEntity(e.id)
    onDeleted()
  }

  const toggleHere = (event: StoryEvent, here: boolean) => void updateEvent(event.id, {
    locationIds: here
      ? [...event.locationIds, e.id]
      : event.locationIds.filter((id) => id !== e.id),
  })

  const sections: { title: string; body: ReactNode; className?: string }[] = [
    {
      title: ev ? 'What happens' : 'Description',
      body: (
        <Field label={ev ? 'What happens' : 'Description'} hideLabel>
          <Textarea rows={6} defaultValue={e.text} onBlur={(x) => save({ text: x.target.value })} />
        </Field>
      ),
    },
  ]
  if (ev) {
    sections.push(
      {
        title: 'Who is there',
        body: (
          <Links
            label="Add a character"
            empty="Nobody added yet."
            picked={characters.filter((c) => ev.characterIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name, to: `/p/${project.id}/characters/${c.id}` }))}
            options={characters.filter((c) => !ev.characterIds.includes(c.id))}
            onAdd={(id) => void updateEvent(ev.id, { characterIds: [...ev.characterIds, id] })}
            onRemove={(id) => void updateEvent(ev.id, { characterIds: ev.characterIds.filter((x) => x !== id) })}
          />
        ),
      },
      {
        title: 'Where it happens',
        body: (
          <Links
            label="Add a place"
            empty="No place added yet."
            picked={places.filter((p) => ev.locationIds.includes(p.id)).map((p) => ({ id: p.id, name: p.name, to: `/p/${project.id}/world/${p.id}` }))}
            options={places.filter((p) => !ev.locationIds.includes(p.id))}
            onAdd={(id) => void updateEvent(ev.id, { locationIds: [...ev.locationIds, id] })}
            onRemove={(id) => void updateEvent(ev.id, { locationIds: ev.locationIds.filter((x) => x !== id) })}
          />
        ),
      },
    )
  }
  if (e.kind === 'location') {
    const byId = new Map(events.map((x) => [x.id, x]))
    sections.push({
      title: 'What happens here',
      body: (
        <Links
          label="Add an event"
          empty="No events here yet."
          picked={events.filter((x) => x.locationIds.includes(e.id)).map((x) => ({ id: x.id, name: x.title, to: `/p/${project.id}/world/${x.id}` }))}
          options={events.filter((x) => !x.locationIds.includes(e.id)).map((x) => ({ id: x.id, name: x.title }))}
          onAdd={(id) => { const x = byId.get(id); if (x) toggleHere(x, true) }}
          onRemove={(id) => { const x = byId.get(id); if (x) toggleHere(x, false) }}
        />
      ),
    })
  }
  sections.push(
    {
      title: 'Custom fields',
      body: (
        <div className="custom-fields">
          {Object.entries(e.fields).map(([key, value]) => (
            <div key={key} className="custom-row">
              <Field label={key}>
                <Input defaultValue={value} onBlur={(x) => save({ fields: { ...e.fields, [key]: x.target.value } })} />
              </Field>
              <Button
                size="icon"
                aria-label={`Remove ${key}`}
                title="Remove field"
                onClick={() => {
                  const next = { ...e.fields }
                  delete next[key]
                  save({ fields: next })
                }}
              >
                <X size={16} />
              </Button>
            </div>
          ))}
          <AddFieldForm
            onAdd={(key, value) => {
              const name = key.trim()
              if (name && !(name in e.fields)) save({ fields: { ...e.fields, [name]: value } })
            }}
          />
        </div>
      ),
    },
    {
      title: 'Secret',
      className: 'secret-block',
      body: (
        <div className="stamp-wrap">
          <Field label="Secret" hideLabel>
            <Textarea
              rows={3}
              className="secret-ink"
              defaultValue={e.secret ?? ''}
              placeholder="Stamped under seal…"
              onBlur={(x) => save({ secret: x.target.value.trim() })}
            />
          </Field>
          {e.secret && <span className="stamp" aria-hidden>CONFIDENTIAL</span>}
        </div>
      ),
    },
    {
      title: 'On the map',
      body: boards.length === 0 ? (
        <p className="hand empty-hint">Not pinned to a board yet.</p>
      ) : (
        <div className="refs-back-chips">
          {boards.map((b) => <Link key={b.id} className="ref-chip" to={`/p/${project.id}/map/${b.id}`}>{b.name}</Link>)}
        </div>
      ),
    },
    { title: 'Linked notes', body: <LinkedRefs entityId={e.id} projectId={project.id} /> },
  )

  return (
    <div className="dossier">
      <header className="dossier-head">
        <div className="portrait-slot">
          {e.picture
            ? <img src={e.picture} alt="" className="portrait" />
            : <span className="portrait-empty" aria-hidden>{monogram(e.name)}</span>}
          <Field label="Picture URL">
            <Input
              defaultValue={e.picture?.startsWith('data:') ? '' : (e.picture ?? '')}
              placeholder="https://…"
              onBlur={(x) => { const v = x.target.value.trim(); if (v) save({ picture: v }) }}
            />
          </Field>
          <label className="portrait-pick">
            <span>Upload image</span>
            <input
              type="file"
              accept="image/*"
              onChange={async (x) => {
                const file = x.target.files?.[0]
                if (file) save({ picture: await fileToPortraitDataUrl(file) })
              }}
            />
          </label>
          {e.picture && (
            <Button size="small" className="portrait-clear" onClick={() => save({ picture: '' })}>Clear picture</Button>
          )}
        </div>

        <div className="dossier-title">
          <Field label="Name">
            <Input defaultValue={e.name} onBlur={(x) => x.target.value.trim() && save({ name: x.target.value.trim() })} />
          </Field>
          {ev ? (
            <p className="world-when">
              <span className="dossier-age">{eventDate(ev, project)}</span>
              <Link to={`/p/${project.id}/timelines/${ev.id}`}>Change the date in Timelines</Link>
            </p>
          ) : (
            <>
              {kindLabel && (
                <Field label={kindLabel}>
                  <Input defaultValue={e.type ?? ''} placeholder={kindHint} onBlur={(x) => save({ type: x.target.value.trim() })} />
                </Field>
              )}
              <Field label="Other names (comma separated)">
                <Input
                  defaultValue={e.aliases.join(', ')}
                  onBlur={(x) => save({ aliases: x.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                />
              </Field>
            </>
          )}
          <Button variant="danger" onClick={() => void remove()}>Delete {one}</Button>
        </div>
      </header>

      {sections.map((s, i) => (
        <section key={s.title} className={s.className}>
          <h2 className="section-label"><em>{String(i + 1).padStart(2, '0')}</em> {s.title}</h2>
          {s.body}
        </section>
      ))}
    </div>
  )
}

function Links({ label, empty, picked, options, onAdd, onRemove }: {
  label: string
  empty: string
  picked: { id: ID; name: string; to: string }[]
  options: { id: ID; name: string }[]
  onAdd: (id: ID) => void
  onRemove: (id: ID) => void
}) {
  return (
    <>
      {picked.length === 0 ? <p className="hand empty-hint">{empty}</p> : (
        <ul className="world-links">
          {picked.map((p) => (
            <li key={p.id}>
              <Link to={p.to}>{p.name}</Link>
              <Button size="icon" aria-label={`Remove ${p.name}`} title="Remove" onClick={() => onRemove(p.id)}><X size={16} /></Button>
            </li>
          ))}
        </ul>
      )}
      {options.length > 0 && (
        <Field label={label} hideLabel className="world-add">
          <Select value="" onChange={(x) => x.target.value && onAdd(x.target.value)}>
            <option value="">{label}…</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </Select>
        </Field>
      )}
    </>
  )
}
