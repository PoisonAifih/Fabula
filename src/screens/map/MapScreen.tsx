import {
  useCallback, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  BaseEdge, Controls, EdgeLabelRenderer, Handle, MiniMap, Position,
  ReactFlow, ReactFlowProvider, getBezierPath, useReactFlow,
  type Connection, type Edge, type EdgeProps, type Node, type NodeProps, type NodeTypes,
  type OnSelectionChangeParams, type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { createCharacter, listCharacters, listRelations } from '../../db/characters'
import {
  PIN_COLORS, YARN_COLORS, addNode, connectNodes, createBoard, deleteBoard, listBoards,
  moveNodes, removeEdge, removeNode, removeNodes, updateBoard, updateBoardEdge, updateBoardNode,
} from '../../db/boards'
import { db } from '../../db/db'
import {
  createEntity, deleteEntity, listEntities, updateEntity,
} from '../../db/entities'
import { fromReference, noteLabel } from '../../db/noteView'
import { listReferences, parseSafeHttpUrl } from '../../db/references'
import {
  createEvent, createTimeline, isBlockEvent, listEvents, listTimelines,
} from '../../db/timelines'
import type {
  Board, BoardEdgeStyle, BoardNode, Character, Entity, EntityKind, ID, Project,
  Reference, StoryEvent, Timeline, WorldEntityKind,
} from '../../db/schema'
import { monogram } from '../../lib/portrait'
import { formatStoryRange, type TimeMode } from '../../lib/time'
import { useTheme } from '../../theme/useTheme'
import './map.css'
import { Circle, Flag, Gem, Map as MapIcon, MapPin, Plus, RectangleHorizontal, StickyNote, type LucideIcon } from 'lucide-react'

function paintBoardInk(color: string, theme: string) {
  if (theme !== 'obsidian') return color
  const n = color.trim().toLowerCase()
  if (n === '#2a2420' || n === '#222222') return '#d0d0d0'
  return color
}

const DISPLAY_KEY = 'fabula.timeDisplay'
const VIEW_KEY = (id: ID) => `fabula.boardViewport.${id}`

function loadDisplay(): TimeMode {
  try {
    const v = localStorage.getItem(DISPLAY_KEY)
    if (v === 'year' || v === 'ago') return v
  } catch { /* ignore */ }
  return 'year'
}

function loadViewport(id: ID): Viewport | null {
  try {
    const raw = localStorage.getItem(VIEW_KEY(id))
    if (!raw) return null
    const v = JSON.parse(raw) as Viewport
    if (typeof v?.x === 'number' && typeof v?.y === 'number' && typeof v?.zoom === 'number') return v
  } catch { /* ignore */ }
  return null
}

function saveViewport(id: ID, v: Viewport) {
  try { localStorage.setItem(VIEW_KEY(id), JSON.stringify(v)) } catch { /* ignore */ }
}

const ENTITY_TABS: { id: 'character' | 'event' | 'reference' | WorldEntityKind; label: string }[] = [
  { id: 'character', label: 'Characters' },
  { id: 'event', label: 'Events' },
  { id: 'location', label: 'Places' },
  { id: 'faction', label: 'Factions' },
  { id: 'item', label: 'Items' },
  { id: 'note', label: 'Cards' },
  { id: 'reference', label: 'Notes' },
]

const KIND_ICON: Record<WorldEntityKind, LucideIcon> = {
  location: MapPin,
  faction: Flag,
  item: Gem,
  note: StickyNote,
}

type PinData = {
  boardId: ID
  node: BoardNode
  character?: Character
  event?: StoryEvent
  timeline?: Timeline
  entity?: Entity
  reference?: Reference
  display: TimeMode
  project: Project
  onOpenMenu: (nodeId: ID, x: number, y: number) => void
  onNoteChange?: (entityId: ID, name: string, body: string) => void
}

function PinHandles() {
  return (
    <>
      <Handle type="source" position={Position.Top} id="t" />
      <Handle type="target" position={Position.Top} id="tt" />
      <Handle type="source" position={Position.Right} id="r" />
      <Handle type="target" position={Position.Right} id="rt" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="target" position={Position.Bottom} id="bt" />
      <Handle type="source" position={Position.Left} id="l" />
      <Handle type="target" position={Position.Left} id="lt" />
    </>
  )
}

function PinShell({
  data, selected, children,
}: {
  data: PinData
  selected?: boolean
  children: ReactNode
}) {
  const rot = data.node.rot ?? 0
  const { theme } = useTheme()
  return (
    <div
      className={`map-pin-node ${selected ? 'selected' : ''}`}
      style={{
        transform: `rotate(${rot}deg)`,
        ['--pin-color' as string]: paintBoardInk(data.node.pinColor ?? PIN_COLORS[0], theme),
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        data.onOpenMenu(data.node.id, e.clientX, e.clientY)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        data.onOpenMenu(data.node.id, e.clientX, e.clientY)
      }}
    >
      <span className="map-pushpin" aria-hidden />
      {children}
      <PinHandles />
    </div>
  )
}

function CharacterPin({ data, selected }: NodeProps & { data: PinData }) {
  const c = data.character
  return (
    <PinShell data={data} selected={selected}>
      <div className="map-polaroid">
        <div className="map-polaroid-photo">
          {c?.portrait
            ? <img src={c.portrait} alt="" />
            : <span className="mono">{c ? monogram(c.name) : '?'}</span>}
        </div>
        <strong>{c?.name ?? 'Missing character'}</strong>
        {c?.role && <em>{c.role}</em>}
      </div>
    </PinShell>
  )
}

function EventPin({ data, selected }: NodeProps & { data: PinData }) {
  const ev = data.event
  const range = ev
    ? formatStoryRange(
      ev.storyTime, ev.endTime, data.project, data.display, ev.approximate,
      { month: ev.startMonth, day: ev.startDay },
      { month: ev.endMonth, day: ev.endDay },
    )
    : ''
  const block = ev ? isBlockEvent(ev) : false
  return (
    <PinShell data={data} selected={selected}>
      <div
        className="map-index"
        style={{ ['--stripe' as string]: data.timeline?.color ?? '#9e3b2a' }}
      >
        <span className="kind">{block ? <><RectangleHorizontal size={11} /> Block</> : <><Circle size={9} fill="currentColor" /> Marker</>}</span>
        <strong>{ev?.title ?? 'Missing event'}</strong>
        {range && <em>{range}</em>}
      </div>
    </PinShell>
  )
}

function EntityPin({ data, selected }: NodeProps & { data: PinData }) {
  const ent = data.entity
  const kind = (ent?.kind ?? data.node.kind) as WorldEntityKind
  if (kind === 'note') {
    return (
      <PinShell data={data} selected={selected}>
        <div className="map-sticky">
          <strong
            contentEditable
            suppressContentEditableWarning
            onBlur={(e) => {
              if (!ent || !data.onNoteChange) return
              data.onNoteChange(ent.id, e.currentTarget.textContent?.trim() || 'Card', ent.body)
            }}
          >
            {ent?.name ?? 'Card'}
          </strong>
          <textarea
            defaultValue={ent?.body ?? ''}
            onBlur={(e) => {
              if (!ent || !data.onNoteChange) return
              data.onNoteChange(ent.id, ent.name, e.target.value)
            }}
            onPointerDown={(e) => e.stopPropagation()}
          />
        </div>
      </PinShell>
    )
  }
  const firstLine = (ent?.body ?? '').split('\n').find((l) => l.trim()) ?? ''
  const KindIcon = KIND_ICON[kind]
  return (
    <PinShell data={data} selected={selected}>
      <div className={`map-scrap is-${kind}`}>
        {KindIcon && <KindIcon className="glyph" size={14} />}
        <strong>{ent?.name ?? 'Missing'}</strong>
        {firstLine && <em>{firstLine}</em>}
      </div>
    </PinShell>
  )
}

function ReferencePin({ data, selected }: NodeProps & { data: PinData }) {
  const ref = data.reference
  const domain = ref ? parseSafeHttpUrl(ref.url ?? '')?.hostname ?? '' : ''
  // Without a link, show the start of the note instead of the domain.
  const firstLine = ref && !domain ? (ref.note ?? '').split('\n').find((l) => l.trim()) ?? '' : ''
  return (
    <PinShell data={data} selected={selected}>
      <div className="map-scrap is-item">
        <StickyNote className="glyph" size={14} />
        <strong>{ref ? noteLabel(fromReference(ref)) : 'Missing note'}</strong>
        {(domain || firstLine) && <em>{domain || firstLine}</em>}
      </div>
    </PinShell>
  )
}

type StringEdgeData = {
  color?: string
  style?: BoardEdgeStyle
  label?: string
  implied?: boolean
  onEdgeClick?: (edgeId: ID, x: number, y: number) => void
}

function StringEdge({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  style, markerEnd, data, selected,
}: EdgeProps) {
  const d = (data ?? {}) as StringEdgeData
  const { theme } = useTheme()
  const midX = (sourceX + targetX) / 2
  const midY = (sourceY + targetY) / 2
  const len = Math.hypot(targetX - sourceX, targetY - sourceY)
  const sag = Math.max(12, len * 0.08)
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    curvature: 0.25,
  })
  const color = paintBoardInk(d.color || YARN_COLORS.red, theme)
  const edgeStyle = d.style || 'string'
  const implied = !!d.implied
  const strokeDash = implied
    ? '3 5'
    : edgeStyle === 'dashed'
      ? '6 5'
      : edgeStyle === 'thread'
        ? '1 3'
        : undefined
  const path = `M ${sourceX},${sourceY} Q ${midX},${midY + sag} ${targetX},${targetY}`
  return (
    <>
      <BaseEdge
        id={id}
        path={implied ? edgePath : path}
        markerEnd={markerEnd}
        style={{
          ...style,
          stroke: implied ? 'color-mix(in srgb, #666 55%, transparent)' : color,
          strokeWidth: implied ? 1.25 : edgeStyle === 'thread' ? 1.5 : 2.25,
          strokeDasharray: strokeDash,
          filter: implied
            ? undefined
            : 'drop-shadow(0 1px 1px rgba(0,0,0,0.35))',
          opacity: implied ? 0.55 : selected ? 1 : 0.92,
          cursor: 'pointer',
        }}
      />
      {!!d.label && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="map-edge-tag nodrag nopan"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY + sag * 0.35}px)`,
              pointerEvents: 'all',
            }}
            onClick={(e) => {
              e.stopPropagation()
              d.onEdgeClick?.(id, e.clientX, e.clientY)
            }}
          >
            {d.label}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

const nodeTypes = {
  character: CharacterPin,
  event: EventPin,
  entity: EntityPin,
  reference: ReferencePin,
} satisfies NodeTypes

const edgeTypes = { string: StringEdge }

export default function MapScreen({ project }: { project: Project }) {
  return (
    <ReactFlowProvider>
      <MapInner project={project} />
    </ReactFlowProvider>
  )
}

function MapInner({ project }: { project: Project }) {
  const { entityId: boardId } = useParams()
  const navigate = useNavigate()
  const boards = useLiveQuery(() => listBoards(project.id), [project.id], [])
  const routed = useLiveQuery(async () => {
    if (!boardId) return { id: null as ID | null, b: null as Board | null }
    const b = await db.boards.get(boardId)
    return { id: boardId, b: b && !b.deletedAt ? b : null }
  }, [boardId])
  const [creating, setCreating] = useState(false)

  const routedReady = routed !== undefined && routed.id === (boardId ?? null)
  const routedBoard = routedReady ? routed.b : undefined
  const selected: Board | null = !boardId
    ? null
    : (routedBoard ?? boards.find((b) => b.id === boardId) ?? null)

  if (routedReady && boardId && routed.b === null) {
    return <Navigate to={`/p/${project.id}/map`} replace />
  }

  return (
    <div className="map-screen">
      <aside className="map-rail">
        <div className="map-rail-head">
          <h2 className="section-label"><MapIcon size={20} /> Map</h2>
          <button type="button" className="btn" onClick={() => setCreating(true)}><Plus size={16} /> New board</button>
        </div>
        {boards.length === 0 ? (
          <p className="hand empty-hint">No cork boards yet.</p>
        ) : (
          <ul className="map-list">
            {boards.map((b) => (
              <li key={b.id}>
                <Link
                  to={`/p/${project.id}/map/${b.id}`}
                  className={`map-item ${b.id === boardId ? 'on' : ''}`}
                >
                  {b.name}
                  <span className="map-meta">{b.nodes.length} pins · {b.edges.length} strings</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="map-main">
        {selected ? (
          <BoardView
            key={selected.id}
            board={selected}
            project={project}
            onDeleted={() => navigate(`/p/${project.id}/map`)}
          />
        ) : (
          <div className="coming">
            <h2>Universe Map</h2>
            <p className="hand">Open a board, or pin a new cork panel.</p>
          </div>
        )}
      </div>

      {creating && (
        <VeilForm
          title="New board"
          placeholder="Conspiracy wall"
          submitLabel="Create"
          onCancel={() => setCreating(false)}
          onSubmit={async (name) => {
            const b = await createBoard(project.id, name)
            setCreating(false)
            navigate(`/p/${project.id}/map/${b.id}`)
          }}
        />
      )}
    </div>
  )
}

function BoardView({
  board, project, onDeleted,
}: {
  board: Board
  project: Project
  onDeleted: () => void
}) {
  const navigate = useNavigate()
  const { theme } = useTheme()
  const { fitView, setViewport, screenToFlowPosition } = useReactFlow()
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const events = useLiveQuery(() => listEvents(project.id), [project.id], [])
  const timelines = useLiveQuery(() => listTimelines(project.id), [project.id], [])
  const entities = useLiveQuery(() => listEntities(project.id), [project.id], [])
  const references = useLiveQuery(() => listReferences(project.id), [project.id], [])
  const relations = useLiveQuery(() => listRelations(project.id), [project.id], [])
  const display = useMemo(() => loadDisplay(), [])

  const [drawerOpen, setDrawerOpen] = useState(true)
  const [showImplied, setShowImplied] = useState(false)
  const [menu, setMenu] = useState<{ id: ID; x: number; y: number } | null>(null)
  const [edgePop, setEdgePop] = useState<{ id: ID; x: number; y: number } | null>(null)
  const [selectedIds, setSelectedIds] = useState<ID[]>([])
  const [entityEditId, setEntityEditId] = useState<ID | null>(null)
  const savePosTimer = useRef<number | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)

  const charById = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const evById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events])
  const tlById = useMemo(() => new Map(timelines.map((t) => [t.id, t])), [timelines])
  const entById = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities])
  const refById = useMemo(() => new Map(references.map((r) => [r.id, r])), [references])
  const nodeById = useMemo(() => new Map(board.nodes.map((n) => [n.id, n])), [board.nodes])
  const entityEdit = entityEditId ? entById.get(entityEditId) ?? null : null
  const boardsForEntity = useLiveQuery(async () => {
    if (!entityEditId) return [] as Board[]
    const all = await listBoards(project.id)
    return all.filter((b) => b.nodes.some((n) => n.refId === entityEditId))
  }, [project.id, entityEditId], [])

  const openMenu = useCallback((nodeId: ID, x: number, y: number) => {
    setEdgePop(null)
    setMenu({ id: nodeId, x, y })
  }, [])

  const onNoteChange = useCallback((entityId: ID, name: string, body: string) => {
    void updateEntity(entityId, { name, body })
  }, [])

  const onEdgeClick = useCallback((edgeId: ID, x: number, y: number) => {
    if (edgeId.startsWith('implied:')) {
      const [, from, to] = edgeId.split(':')
      void connectNodes(board.id, from, to)
      return
    }
    setMenu(null)
    setEdgePop({ id: edgeId, x, y })
  }, [board.id])

  const rfNodes: Node[] = useMemo(() => board.nodes.map((n) => {
    const type = n.kind === 'character'
      ? 'character'
      : n.kind === 'event'
        ? 'event'
        : n.kind === 'reference'
          ? 'reference'
          : 'entity'
    const ev = n.kind === 'event' ? evById.get(n.refId) : undefined
    return {
      id: n.id,
      type,
      position: { x: n.x, y: n.y },
      data: {
        boardId: board.id,
        node: n,
        character: n.kind === 'character' ? charById.get(n.refId) : undefined,
        event: ev,
        timeline: ev ? tlById.get(ev.timelineId) : undefined,
        entity: (n.kind === 'location' || n.kind === 'faction' || n.kind === 'item' || n.kind === 'note')
          ? entById.get(n.refId)
          : undefined,
        reference: n.kind === 'reference' ? refById.get(n.refId) : undefined,
        display,
        project,
        onOpenMenu: openMenu,
        onNoteChange,
      } satisfies PinData,
      style: n.w || n.h ? { width: n.w, height: n.h } : undefined,
    }
  }), [board.id, board.nodes, charById, evById, tlById, entById, refById, display, project, openMenu, onNoteChange])

  const realEdges: Edge[] = useMemo(() => board.edges.map((e) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    type: 'string',
    data: {
      color: e.color,
      style: e.style,
      label: e.label,
      onEdgeClick,
    },
  })), [board.edges, onEdgeClick])

  const impliedEdges: Edge[] = useMemo(() => {
    if (!showImplied) return []
    const linked = new Set(board.edges.map((e) => [e.from, e.to].sort().join('|')))
    const out: Edge[] = []
    const push = (a: ID, b: ID) => {
      if (a === b) return
      const key = [a, b].sort().join('|')
      if (linked.has(key)) return
      linked.add(key)
      out.push({
        id: `implied:${a}:${b}`,
        source: a,
        target: b,
        type: 'string',
        selectable: true,
        data: { implied: true, onEdgeClick },
      })
    }

    const charNodes = board.nodes.filter((n) => n.kind === 'character')
    const eventNodes = board.nodes.filter((n) => n.kind === 'event')
    for (const en of eventNodes) {
      const ev = evById.get(en.refId)
      if (!ev) continue
      for (const cid of ev.characterIds) {
        const cn = charNodes.find((n) => n.refId === cid)
        if (cn) push(cn.id, en.id)
      }
      if (ev.parentId) {
        const parent = eventNodes.find((n) => n.refId === ev.parentId)
        if (parent) push(parent.id, en.id)
      }
    }
    for (const r of relations) {
      const a = charNodes.find((n) => n.refId === r.fromId)
      const b = charNodes.find((n) => n.refId === r.toId)
      if (a && b) push(a.id, b.id)
    }
    return out
  }, [showImplied, board.nodes, board.edges, evById, relations, onEdgeClick])

  const rfEdges = useMemo(() => [...realEdges, ...impliedEdges], [realEdges, impliedEdges])

  useEffect(() => {
    const saved = loadViewport(board.id)
    if (saved) {
      setViewport(saved)
      return
    }
    const t = window.setTimeout(() => fitView({ padding: 0.2, duration: 0 }), 30)
    return () => window.clearTimeout(t)
  }, [board.id, fitView, setViewport])

  const onMoveEnd = useCallback((_: unknown, v: Viewport) => {
    saveViewport(board.id, v)
  }, [board.id])

  const persistPositions = useCallback((nodes: Node[]) => {
    if (savePosTimer.current) window.clearTimeout(savePosTimer.current)
    savePosTimer.current = window.setTimeout(() => {
      void moveNodes(
        board.id,
        nodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y })),
      )
    }, 180)
  }, [board.id])

  const onNodeDragStop = useCallback((_: unknown, _n: Node, nodes: Node[]) => {
    persistPositions(nodes)
  }, [persistPositions])

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target) return
    void connectNodes(board.id, c.source, c.target)
  }, [board.id])

  const onSelectionChange = useCallback((p: OnSelectionChangeParams) => {
    setSelectedIds(p.nodes.map((n) => n.id))
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) return
      if (selectedIds.length === 0 && !edgePop) return
      e.preventDefault()
      if (edgePop) {
        void removeEdge(board.id, edgePop.id)
        setEdgePop(null)
        return
      }
      void removeNodes(board.id, selectedIds)
      setMenu(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [board.id, selectedIds, edgePop])

  const pinItem = async (
    kind: EntityKind,
    refId: ID,
    at?: { x: number; y: number },
  ) => {
    const pos = at ?? (() => {
      const el = canvasRef.current
      if (!el) return { x: 80 + board.nodes.length * 24, y: 80 + board.nodes.length * 16 }
      const r = el.getBoundingClientRect()
      return screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
    })()
    await addNode(board.id, { kind, refId, x: pos.x, y: pos.y })
  }

  const menuNode = menu ? nodeById.get(menu.id) : null
  const edgeEdit = edgePop ? board.edges.find((e) => e.id === edgePop.id) : null

  const pinConnected = async (node: BoardNode) => {
    const cx = node.x
    const cy = node.y
    const ring: { kind: EntityKind; refId: ID }[] = []
    if (node.kind === 'character') {
      for (const ev of events) {
        if (ev.characterIds.includes(node.refId)) ring.push({ kind: 'event', refId: ev.id })
      }
      for (const r of relations) {
        if (r.fromId === node.refId) ring.push({ kind: 'character', refId: r.toId })
        if (r.toId === node.refId) ring.push({ kind: 'character', refId: r.fromId })
      }
    } else if (node.kind === 'event') {
      const ev = evById.get(node.refId)
      if (ev) {
        for (const cid of ev.characterIds) ring.push({ kind: 'character', refId: cid })
        if (ev.parentId) ring.push({ kind: 'event', refId: ev.parentId })
        for (const child of events) {
          if (child.parentId === ev.id) ring.push({ kind: 'event', refId: child.id })
        }
      }
    }
    const unique = ring.filter((item, i, arr) =>
      arr.findIndex((x) => x.kind === item.kind && x.refId === item.refId) === i
      && !(item.kind === node.kind && item.refId === node.refId)
      && !board.nodes.some((n) => n.kind === item.kind && n.refId === item.refId),
    )
    const placed: BoardNode[] = []
    for (let i = 0; i < unique.length; i++) {
      const ang = (Math.PI * 2 * i) / Math.max(unique.length, 1) - Math.PI / 2
      const n = await addNode(board.id, {
        kind: unique[i].kind,
        refId: unique[i].refId,
        x: cx + Math.cos(ang) * 180,
        y: cy + Math.sin(ang) * 140,
      })
      if (n) placed.push(n)
    }
    const fresh = await db.boards.get(board.id)
    const origin = fresh?.nodes.find((n) => n.id === node.id) ?? node
    for (const n of placed) {
      await connectNodes(board.id, origin.id, n.id)
    }
  }

  return (
    <>
      <div className="map-meta-bar">
        <label className="field">
          <span>Board name</span>
          <input
            defaultValue={board.name}
            onBlur={(e) => e.target.value.trim() && updateBoard(board.id, { name: e.target.value.trim() })}
          />
        </label>
        <button
          type="button"
          className="btn danger-ghost"
          onClick={async () => {
            if (!confirm(`Discard the board "${board.name}"?`)) return
            await deleteBoard(board.id)
            onDeleted()
          }}
        >
          Delete board
        </button>
      </div>

      <div className="map-toolbar">
        <button type="button" className={`btn ${drawerOpen ? 'primary' : ''}`} onClick={() => setDrawerOpen((v) => !v)}>
          Pin to board
        </button>
        <button
          type="button"
          className="btn"
          disabled={selectedIds.length !== 2}
          onClick={() => {
            if (selectedIds.length !== 2) return
            void connectNodes(board.id, selectedIds[0], selectedIds[1])
          }}
        >
          Tie string
        </button>
        <button
          type="button"
          className={`btn ${showImplied ? 'primary' : ''}`}
          onClick={() => setShowImplied((v) => !v)}
        >
          Show implied links
        </button>
        <button type="button" className="btn" onClick={() => fitView({ padding: 0.2, duration: 200 })}>Fit view</button>
        <span className="hint">Shift-drag to box-select · Delete removes pins from the board</span>
      </div>

      <div className={`map-board-shell${drawerOpen ? ' drawer-open' : ''}`} ref={canvasRef}>
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onConnect={onConnect}
          onNodeDragStop={onNodeDragStop}
          onSelectionChange={onSelectionChange}
          onPaneClick={() => { setMenu(null); setEdgePop(null) }}
          onEdgeClick={(e, edge) => {
            e.stopPropagation()
            onEdgeClick(edge.id, e.clientX, e.clientY)
          }}
          onMoveEnd={onMoveEnd}
          nodesDraggable
          nodesConnectable
          elementsSelectable
          selectionOnDrag
          panOnDrag={[1, 2]}
          multiSelectionKeyCode="Shift"
          selectionKeyCode="Shift"
          minZoom={0.2}
          maxZoom={2.5}
          proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{ type: 'string' }}
        >
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor="var(--map-mini-node, #8a5e3b)" maskColor="var(--map-mini-mask, rgba(60,40,20,0.45))" />
        </ReactFlow>

        {drawerOpen && (
          <PinDrawer
            projectId={project.id}
            presentTime={project.presentTime}
            board={board}
            characters={characters}
            events={events}
            timelines={timelines}
            entities={entities}
            references={references}
            onPin={(kind, refId) => void pinItem(kind, refId)}
            onCreatedEntity={(ent) => void pinItem(ent.kind, ent.id)}
          />
        )}

        {entityEdit && (
          <EntityPanel
            entity={entityEdit}
            boards={boardsForEntity}
            onClose={() => setEntityEditId(null)}
            onChanged={() => { /* live query refreshes */ }}
          />
        )}

        {menu && menuNode && (
          <div
            className="map-node-menu"
            role="menu"
            style={{
              left: Math.min(menu.x - (canvasRef.current?.getBoundingClientRect().left ?? 0), (canvasRef.current?.clientWidth ?? 400) - 200),
              top: Math.min(menu.y - (canvasRef.current?.getBoundingClientRect().top ?? 0), (canvasRef.current?.clientHeight ?? 400) - 220),
            }}
          >
            <div className="map-node-menu-title">Pin</div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                if (menuNode.kind === 'character') navigate(`/p/${project.id}/characters/${menuNode.refId}`)
                else if (menuNode.kind === 'event') navigate(`/p/${project.id}/timelines/${menuNode.refId}`)
                else if (menuNode.kind === 'reference') navigate(`/p/${project.id}/references/${menuNode.refId}`)
                else {
                  setEntityEditId(menuNode.refId)
                }
                setMenu(null)
              }}
            >
              Open details
            </button>
            <div className="map-swatches">
              {PIN_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={menuNode.pinColor === c ? 'on' : ''}
                  style={{ background: paintBoardInk(c, theme) }}
                  title="Pin colour"
                  onClick={() => void updateBoardNode(board.id, menuNode.id, { pinColor: c })}
                />
              ))}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const next = Math.max(-4, Math.min(4, (menuNode.rot ?? 0) + 1.5))
                void updateBoardNode(board.id, menuNode.id, { rot: Math.round(next * 10) / 10 })
              }}
            >
              Tilt
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void pinConnected(menuNode)
                setMenu(null)
              }}
            >
              Pin connected
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void removeNode(board.id, menuNode.id)
                setMenu(null)
              }}
            >
              Remove from board
            </button>
          </div>
        )}

        {edgePop && edgeEdit && (
          <div
            className="map-edge-pop"
            style={{
              left: Math.min(edgePop.x - (canvasRef.current?.getBoundingClientRect().left ?? 0), (canvasRef.current?.clientWidth ?? 400) - 200),
              top: Math.min(edgePop.y - (canvasRef.current?.getBoundingClientRect().top ?? 0), (canvasRef.current?.clientHeight ?? 400) - 200),
            }}
          >
            <div className="map-edge-pop-title">String</div>
            <label>
              Label
              <input
                defaultValue={edgeEdit.label ?? ''}
                onBlur={(e) => void updateBoardEdge(board.id, edgeEdit.id, {
                  label: e.target.value.trim() || undefined,
                })}
              />
            </label>
            <div className="map-swatches">
              {Object.entries(YARN_COLORS).map(([name, c]) => (
                <button
                  key={name}
                  type="button"
                  title={name}
                  className={edgeEdit.color === c ? 'on' : ''}
                  style={{ background: paintBoardInk(c, theme) }}
                  onClick={() => void updateBoardEdge(board.id, edgeEdit.id, { color: c })}
                />
              ))}
            </div>
            <label>
              Style
              <select
                value={edgeEdit.style ?? 'string'}
                onChange={(e) => void updateBoardEdge(board.id, edgeEdit.id, {
                  style: e.target.value as BoardEdgeStyle,
                })}
              >
                <option value="string">String</option>
                <option value="dashed">Dashed</option>
                <option value="thread">Thread</option>
              </select>
            </label>
            <button
              type="button"
              className="row-btn"
              onClick={() => {
                void removeEdge(board.id, edgeEdit.id)
                setEdgePop(null)
              }}
            >
              Delete string
            </button>
          </div>
        )}
      </div>
    </>
  )
}

function PinDrawer({
  projectId, presentTime, board, characters, events, timelines, entities, references,
  onPin, onCreatedEntity,
}: {
  projectId: ID
  presentTime: number
  board: Board
  characters: Character[]
  events: StoryEvent[]
  timelines: Timeline[]
  entities: Entity[]
  references: Reference[]
  onPin: (kind: EntityKind, refId: ID) => void
  onCreatedEntity: (ent: Entity) => void
}) {
  const [tab, setTab] = useState<typeof ENTITY_TABS[number]['id']>('character')
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const onBoard = useMemo(() => {
    const s = new Set(board.nodes.map((n) => `${n.kind}:${n.refId}`))
    return s
  }, [board.nodes])

  const rows = useMemo(() => {
    const qq = q.trim().toLowerCase()
    if (tab === 'character') {
      return characters
        .filter((c) => !qq || c.name.toLowerCase().includes(qq))
        .map((c) => ({
          key: c.id,
          kind: 'character' as EntityKind,
          refId: c.id,
          label: c.name,
          onBoard: onBoard.has(`character:${c.id}`),
        }))
    }
    if (tab === 'event') {
      return events
        .filter((e) => !qq || e.title.toLowerCase().includes(qq))
        .map((e) => ({
          key: e.id,
          kind: 'event' as EntityKind,
          refId: e.id,
          label: e.title,
          onBoard: onBoard.has(`event:${e.id}`),
        }))
    }
    if (tab === 'reference') {
      return references
        .filter((r) => !qq || [r.title, r.url, r.note].some((s) => s?.toLowerCase().includes(qq)))
        .map((r) => ({
          key: r.id,
          kind: 'reference' as EntityKind,
          refId: r.id,
          label: noteLabel(fromReference(r)),
          onBoard: onBoard.has(`reference:${r.id}`),
        }))
    }
    return entities
      .filter((e) => e.kind === tab)
      .filter((e) => !qq || e.name.toLowerCase().includes(qq) || e.body.toLowerCase().includes(qq))
      .map((e) => ({
        key: e.id,
        kind: e.kind as EntityKind,
        refId: e.id,
        label: e.name,
        onBoard: onBoard.has(`${e.kind}:${e.id}`),
      }))
  }, [tab, q, characters, events, entities, references, onBoard])

  const canCreateEntity = tab === 'location' || tab === 'faction' || tab === 'item' || tab === 'note'
  const canCreateCharacter = tab === 'character'
  const canCreateEvent = tab === 'event'

  const emptyHint = (() => {
    if (rows.length > 0) return null
    if (tab === 'character') return 'No characters yet. Add them in Characters, or create one below.'
    if (tab === 'event') return 'No events yet. Events come from your Timelines, or create one below.'
    if (tab === 'reference') return null
    if (tab === 'location') return 'No places yet. Create one below.'
    if (tab === 'faction') return 'No factions yet. Create one below.'
    if (tab === 'item') return 'No items yet. Create one below.'
    if (tab === 'note') return 'No cards yet. Create one below.'
    return null
  })()

  return (
    <div className="map-drawer">
      <strong>Pin to board</strong>
      <div className="map-drawer-tabs">
        {ENTITY_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? 'on' : ''}
            onClick={() => { setTab(t.id); setName(''); setBody('') }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <input
        placeholder="Search…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <ul className="map-drawer-list">
        {rows.map((r) => (
          <li key={r.key} className={`map-drawer-row ${r.onBoard ? 'on-board' : ''}`}>
            <span className="grow">{r.label}</span>
            {r.onBoard ? (
              <span className="hint">on board</span>
            ) : (
              <button type="button" className="btn" onClick={() => onPin(r.kind, r.refId)}>Pin</button>
            )}
          </li>
        ))}
        {emptyHint && <li className="map-drawer-empty">{emptyHint}</li>}
        {tab === 'reference' && (
          <li className="map-drawer-empty">
            Add notes on the <Link to={`/p/${projectId}/references`}>Notes</Link> page.
          </li>
        )}
      </ul>
      {canCreateCharacter && (
        <div className="map-create-mini">
          <input
            placeholder="New character name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="button"
            className="btn primary"
            disabled={!name.trim() || busy}
            onClick={async () => {
              const trimmed = name.trim()
              if (!trimmed || busy) return
              setBusy(true)
              try {
                const c = await createCharacter(projectId, trimmed)
                setName('')
                onPin('character', c.id)
              } finally {
                setBusy(false)
              }
            }}
          >
            Create & pin
          </button>
        </div>
      )}
      {canCreateEvent && (
        <div className="map-create-mini">
          <input
            placeholder="New event name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="button"
            className="btn primary"
            disabled={!name.trim() || busy}
            onClick={async () => {
              const trimmed = name.trim()
              if (!trimmed || busy) return
              setBusy(true)
              try {
                let tid = timelines[0]?.id
                if (!tid) {
                  const created = await createTimeline(projectId, 'Timeline 1')
                  tid = created.id
                }
                const ev = await createEvent({
                  projectId,
                  timelineId: tid,
                  title: trimmed,
                  storyTime: presentTime,
                })
                setName('')
                onPin('event', ev.id)
              } finally {
                setBusy(false)
              }
            }}
          >
            Create & pin
          </button>
        </div>
      )}
      {canCreateEntity && (
        <div className="map-create-mini">
          <input
            placeholder={`New ${tab === 'note' ? 'card' : tab} name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            placeholder="Body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
          />
          <button
            type="button"
            className="btn primary"
            disabled={!name.trim() || busy}
            onClick={async () => {
              const trimmed = name.trim()
              if (!trimmed || busy) return
              setBusy(true)
              try {
                const ent = await createEntity(projectId, tab, trimmed, body)
                setName('')
                setBody('')
                onCreatedEntity(ent)
              } finally {
                setBusy(false)
              }
            }}
          >
            Create & pin
          </button>
        </div>
      )}
    </div>
  )
}

function EntityPanel({
  entity, boards, onClose, onChanged,
}: {
  entity: Entity
  boards: Board[]
  onClose: () => void
  onChanged: () => void
}) {
  const [name, setName] = useState(entity.name)
  const [body, setBody] = useState(entity.body)
  useEffect(() => {
    setName(entity.name)
    setBody(entity.body)
  }, [entity.id, entity.name, entity.body])

  return (
    <aside className="map-entity-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <h3>{entity.kind === 'note' ? 'card' : entity.kind}</h3>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <label className="field">
        <span>Name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            void updateEntity(entity.id, { name: name.trim() || 'Untitled' }).then(onChanged)
          }}
        />
      </label>
      <label className="field">
        <span>Body</span>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onBlur={() => {
            void updateEntity(entity.id, { body }).then(onChanged)
          }}
        />
      </label>
      <p className="hint">
        Appears on boards:{' '}
        {boards.length === 0 ? '—' : boards.map((b) => b.name).join(', ')}
      </p>
      <button
        type="button"
        className="btn danger-ghost"
        onClick={async () => {
          if (!confirm(`Delete "${entity.name}"? It will leave every board.`)) return
          await deleteEntity(entity.id)
          onClose()
        }}
      >
        Delete
      </button>
    </aside>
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
    <div className="map-veil" onClick={onCancel}>
      <form
        className="parchment-card map-veil-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!name.trim() || busy) return
          setBusy(true)
          try { await onSubmit(name.trim()) }
          finally { setBusy(false) }
        }}
      >
        <div className="map-veil-head">
          <h2>{title}</h2>
          <button type="button" className="btn" onClick={onCancel}>Close</button>
        </div>
        <label className="field">
          <span>Name</span>
          <input
            autoFocus
            value={name}
            placeholder={placeholder}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button type="submit" className="btn primary" disabled={!name.trim() || busy}>
          {submitLabel}
        </button>
      </form>
    </div>
  )
}
