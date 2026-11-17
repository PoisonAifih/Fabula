import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, type Edge, type Node, type NodeProps, type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { addRelation, createCharacter, listCharacters, listRelations } from '../../db/characters'
import { createTree, deleteTree, listTrees, updateTree } from '../../db/trees'
import type { Character, FamilyTree, ID, Project, RelationType } from '../../db/schema'
import { monogram } from '../../lib/portrait'
import { buildFamilyGraph, TREE_NODE_H, TREE_NODE_W } from './layout'
import './trees.css'

export default function TreesScreen({ project }: { project: Project }) {
  return (
    <ReactFlowProvider>
      <TreesInner project={project} />
    </ReactFlowProvider>
  )
}

function TreesInner({ project }: { project: Project }) {
  const { entityId: treeId } = useParams()
  const navigate = useNavigate()
  const trees = useLiveQuery(() => listTrees(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const relations = useLiveQuery(() => listRelations(project.id), [project.id], [])
  const [creating, setCreating] = useState(false)

  const selected = treeId ? trees.find((t) => t.id === treeId) : null
  if (treeId && trees.length > 0 && !selected) {
    return <Navigate to={`/p/${project.id}/trees`} replace />
  }

  return (
    <div className="trees">
      <aside className="trees-rail">
        <div className="trees-rail-head">
          <h2 className="section-label"><em>⚘</em> Charts</h2>
          <button type="button" className="btn" onClick={() => setCreating(true)}>+ New tree</button>
        </div>
        {trees.length === 0 ? (
          <p className="hand empty-hint">No lineage charts yet.</p>
        ) : (
          <ul className="trees-list">
            {trees.map((t) => (
              <li key={t.id}>
                <Link
                  to={`/p/${project.id}/trees/${t.id}`}
                  className={`trees-item ${t.id === treeId ? 'on' : ''}`}
                >
                  {t.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="trees-main">
        {selected ? (
          <TreeView
            key={selected.id}
            tree={selected}
            project={project}
            characters={characters}
            relations={relations}
            onDeleted={() => navigate(`/p/${project.id}/trees`)}
          />
        ) : (
          <div className="coming">
            <h2>Family Trees</h2>
            <p className="hand">Open a chart, or draw a new one.</p>
          </div>
        )}
      </div>

      {creating && (
        <VeilForm
          title="New Family Tree"
          placeholder="House Ashen"
          submitLabel="Draw chart"
          onCancel={() => setCreating(false)}
          onSubmit={async (name) => {
            const t = await createTree(project.id, name)
            setCreating(false)
            navigate(`/p/${project.id}/trees/${t.id}`)
          }}
        />
      )}
    </div>
  )
}

function TreeView({ tree, project, characters, relations, onDeleted }: {
  tree: FamilyTree
  project: Project
  characters: Character[]
  relations: Awaited<ReturnType<typeof listRelations>>
  onDeleted: () => void
}) {
  const navigate = useNavigate()
  const { fitView, zoomIn, zoomOut } = useReactFlow()
  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const graph = useMemo(
    () => buildFamilyGraph(tree.rootIds, relations, byId),
    [tree.rootIds, relations, byId],
  )

  const [selectedNode, setSelectedNode] = useState<ID | null>(null)
  const [pickingRoot, setPickingRoot] = useState(false)
  const [addingRelative, setAddingRelative] = useState<{ fromId: ID; kind: RelativeKind } | null>(null)
  const [menu, setMenu] = useState<{ id: ID; x: number; y: number } | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu])

  const nodes: Node[] = useMemo(
    () => graph.members.map((m) => ({
      id: m.id,
      type: 'person',
      position: graph.positions.get(m.id) ?? { x: 0, y: 0 },
      data: { character: m.character },
      selected: m.id === selectedNode,
    })),
    [graph, selectedNode],
  )

  const memberChars = useMemo(
    () => graph.members.map((m) => m.character),
    [graph.members],
  )

  const edges: Edge[] = useMemo(
    () => graph.links.map((l) => {
      // Parent links run top to bottom; same-generation links (spouse, sibling...) run side to side.
      const vertical = ['parent', 'adopted'].includes(l.type)
      const sx = graph.positions.get(l.source)?.x ?? 0
      const tx = graph.positions.get(l.target)?.x ?? 0
      const flip = !vertical && sx > tx
      return {
      id: l.id,
      source: flip ? l.target : l.source,
      target: flip ? l.source : l.target,
      sourceHandle: vertical ? 'bottom' : 'right',
      targetHandle: vertical ? 'top' : 'left',
      type: vertical ? 'smoothstep' : 'straight',
      label: l.label ?? l.type,
      className: `tree-edge type-${l.type}`,
      markerEnd: ['parent', 'adopted'].includes(l.type)
        ? { type: MarkerType.ArrowClosed, width: 14, height: 14, color: 'var(--accent)' }
        : undefined,
      style: {
        stroke: 'var(--paper-ink)',
        strokeWidth: 1.4,
        opacity: 0.7,
        strokeDasharray: ['spouse', 'partner'].includes(l.type) ? '6 4' : undefined,
      },
    }}),
    [graph.links, graph.positions],
  )

  useEffect(() => {
    const t = window.setTimeout(() => fitView({ padding: 0.2, duration: 200 }), 50)
    return () => window.clearTimeout(t)
  }, [tree.id, graph.members.length, fitView])

  const onNodeClick = useCallback((e: React.MouseEvent, node: Node) => {
    setSelectedNode(node.id)
    const box = canvasRef.current?.getBoundingClientRect()
    if (!box) return
    // Keep the menu inside the canvas.
    const x = Math.min(e.clientX - box.left, box.width - 210)
    const y = Math.min(e.clientY - box.top, box.height - 250)
    setMenu({ id: node.id, x: Math.max(8, x), y: Math.max(8, y) })
  }, [])

  const menuChar = menu ? byId.get(menu.id) : undefined
  const isRoot = menu ? tree.rootIds.includes(menu.id) : false
  const openRelative = (kind: RelativeKind) => {
    if (!menu) return
    setAddingRelative({ fromId: menu.id, kind })
    setMenu(null)
  }

  const nodeTypes = useMemo(() => ({ person: PersonNode }) satisfies NodeTypes, [])

  return (
    <div className="tree-view">
      <div className="tree-meta">
        <label className="field">
          <span>Chart name</span>
          <input
            defaultValue={tree.name}
            onBlur={(e) => e.target.value.trim() && updateTree(tree.id, { name: e.target.value.trim() })}
          />
        </label>
        <button
          type="button"
          className="btn danger-ghost"
          onClick={async () => {
            if (!confirm(`Discard the chart "${tree.name}"?`)) return
            await deleteTree(tree.id)
            onDeleted()
          }}
        >
          Delete tree
        </button>
      </div>

      {graph.hasCycle && (
        <div className="cycle-warn" role="alert">
          Parent cycle detected — layout may be incomplete. Check parent/adopted relations.
        </div>
      )}

      <div className="tree-toolbar">
        <button type="button" className="btn" onClick={() => setPickingRoot(true)}>Add root character</button>
        <button
          type="button"
          className="btn"
          disabled={memberChars.length === 0}
          onClick={() => setAddingRelative({ fromId: selectedNode ?? memberChars[0]?.id ?? '', kind: 'child' })}
        >
          Add relative
        </button>
        <button type="button" className="btn" onClick={() => zoomIn({ duration: 150 })}>Zoom in</button>
        <button type="button" className="btn" onClick={() => zoomOut({ duration: 150 })}>Zoom out</button>
        <button type="button" className="btn" onClick={() => fitView({ padding: 0.2, duration: 200 })}>Fit view</button>
      </div>

      <div className="tree-canvas" ref={canvasRef}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodeClick={onNodeClick}
          onPaneClick={() => { setSelectedNode(null); setMenu(null) }}
          onMoveStart={() => setMenu(null)}
          nodesDraggable={false}
          nodesConnectable={false}
          fitView
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={22} color="color-mix(in srgb, var(--paper-muted) 35%, transparent)" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor="var(--gold-dim)"
            maskColor="color-mix(in srgb, var(--paper-2) 70%, transparent)"
          />
        </ReactFlow>

        {menu && menuChar && (
          <div className="node-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            <div className="node-menu-title">{menuChar.name}</div>
            <button type="button" role="menuitem" onClick={() => navigate(`/p/${project.id}/characters/${menu.id}`)}>
              Open character details
            </button>
            <hr />
            <button type="button" role="menuitem" onClick={() => openRelative('parent')}>Add parent</button>
            <button type="button" role="menuitem" onClick={() => openRelative('child')}>Add child</button>
            <button type="button" role="menuitem" onClick={() => openRelative('spouse')}>Add spouse</button>
            <button type="button" role="menuitem" onClick={() => openRelative('sibling')}>Add sibling</button>
            <hr />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                updateTree(tree.id, {
                  rootIds: isRoot ? tree.rootIds.filter((id) => id !== menu.id) : [...tree.rootIds, menu.id],
                })
                setMenu(null)
              }}
            >
              {isRoot ? 'Remove from roots' : 'Make root'}
            </button>
          </div>
        )}
      </div>

      {pickingRoot && (
        <Picker
          title="Add root character"
          characters={characters.filter((c) => !tree.rootIds.includes(c.id))}
          onCancel={() => setPickingRoot(false)}
          onPick={(id) => {
            updateTree(tree.id, { rootIds: [...tree.rootIds, id] })
            setPickingRoot(false)
          }}
          empty="All characters are already roots, or none exist."
        />
      )}

      {addingRelative && (
        <AddRelativeModal
          projectId={project.id}
          defaultFromId={addingRelative.fromId}
          defaultKind={addingRelative.kind}
          treeMembers={memberChars}
          characters={characters}
          onCancel={() => setAddingRelative(null)}
          onDone={() => setAddingRelative(null)}
        />
      )}
    </div>
  )
}

type PersonData = { character: Character }

function PersonNode({ data, selected }: NodeProps<Node<PersonData>>) {
  const c = data.character
  const years = [
    c.birthTime != null ? String(c.birthTime) : '?',
    c.deathTime != null ? String(c.deathTime) : '',
  ].filter((x, i) => i === 0 || x).join('–')

  return (
    <div
      className={`person-node ${selected ? 'on' : ''}`}
      style={{ width: TREE_NODE_W, height: TREE_NODE_H }}
      title={c.name}
    >
      <Handle type="target" position={Position.Top} id="top" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="bottom" className="person-handle" isConnectable={false} />
      <Handle type="target" position={Position.Left} id="left" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Right} id="right" className="person-handle" isConnectable={false} />
      {c.portrait
        ? <img src={c.portrait} alt="" className="person-thumb" />
        : <span className="person-mono">{monogram(c.name)}</span>}
      <span className="person-text">
        <strong>{c.name}</strong>
        <span>{years === '?' ? '—' : years}</span>
      </span>
    </div>
  )
}

type RelativeKind = 'parent' | 'child' | 'spouse' | 'sibling'

function AddRelativeModal({ projectId, defaultFromId, defaultKind = 'child', treeMembers, characters, onCancel, onDone }: {
  projectId: ID
  defaultFromId: ID
  defaultKind?: RelativeKind
  treeMembers: Character[]
  characters: Character[]
  onCancel: () => void
  onDone: () => void
}) {
  const [fromId, setFromId] = useState(defaultFromId)
  const [kind, setKind] = useState<RelativeKind>(defaultKind)
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [otherId, setOtherId] = useState(characters.find((c) => c.id !== defaultFromId)?.id ?? '')
  const [newName, setNewName] = useState('')

  const others = characters.filter((c) => c.id !== fromId)
  const anchors = treeMembers.length ? treeMembers : characters

  return (
    <div className="veil" onClick={onCancel}>
      <form
        className="parchment-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!fromId) return
          let toId = otherId
          if (mode === 'new') {
            if (!newName.trim()) return
            const c = await createCharacter(projectId, newName.trim())
            toId = c.id
          }
          if (!toId) return

          const type: RelationType =
            kind === 'parent' || kind === 'child' ? 'parent'
              : kind === 'spouse' ? 'spouse'
                : 'sibling'

          if (kind === 'parent') await addRelation({ projectId, fromId: toId, toId: fromId, type: 'parent' })
          else if (kind === 'child') await addRelation({ projectId, fromId, toId, type: 'parent' })
          else await addRelation({ projectId, fromId, toId, type })

          onDone()
        }}
      >
        <h2>Add relative</h2>
        <label className="field">
          <span>Relative of</span>
          <select value={fromId} onChange={(e) => setFromId(e.target.value)}>
            {anchors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Relation</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="parent">Parent</option>
            <option value="child">Child</option>
            <option value="spouse">Spouse</option>
            <option value="sibling">Sibling</option>
          </select>
        </label>
        <label className="field">
          <span>Who</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="existing">Existing character</option>
            <option value="new">Create new by name</option>
          </select>
        </label>
        {mode === 'existing' ? (
          <label className="field">
            <span>Character</span>
            <select value={otherId} onChange={(e) => setOtherId(e.target.value)} disabled={!others.length}>
              {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        ) : (
          <label className="field">
            <span>Name</span>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New relative" autoFocus />
          </label>
        )}
        <div className="card-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button
            type="submit"
            className="btn primary"
            disabled={mode === 'existing' ? !otherId || !fromId : !newName.trim() || !fromId}
          >
            Link
          </button>
        </div>
      </form>
    </div>
  )
}

function Picker({ title, characters, onCancel, onPick, empty }: {
  title: string
  characters: Character[]
  onCancel: () => void
  onPick: (id: ID) => void
  empty: string
}) {
  return (
    <div className="veil" onClick={onCancel}>
      <div className="parchment-card" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {characters.length === 0 ? (
          <p className="hand empty-hint">{empty}</p>
        ) : (
          <ul className="picker-list">
            {characters.map((c) => (
              <li key={c.id}>
                <button type="button" className="btn" onClick={() => onPick(c.id)}>{c.name}</button>
              </li>
            ))}
          </ul>
        )}
        <div className="card-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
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
    <div className="veil" onClick={onCancel}>
      <form
        className="parchment-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) onSubmit(name.trim())
        }}
      >
        <h2>{title}</h2>
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholder} />
        </label>
        <div className="card-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>{submitLabel}</button>
        </div>
      </form>
    </div>
  )
}
