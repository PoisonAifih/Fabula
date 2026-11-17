import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Background, BaseEdge, Controls, EdgeLabelRenderer, Handle, MarkerType, MiniMap, Position,
  ReactFlow, ReactFlowProvider, getSmoothStepPath, getStraightPath, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type NodeTypes,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  addRelation, createCharacter, isDuplicateRelation, listCharacters, listRelations,
  updateCharacter,
} from '../../db/characters'
import { createTree, deleteTree, listTrees, updateTree } from '../../db/trees'
import type { Character, FamilyTree, ID, Project, Relation, RelationType } from '../../db/schema'
import { monogram } from '../../lib/portrait'
import { buildFamilyGraph, TREE_NODE_H, TREE_NODE_W, TREE_UNION_SIZE } from './layout'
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
  const [addingRelative, setAddingRelative] = useState<AddingRelative | null>(null)
  const [menu, setMenu] = useState<{ id: ID; x: number; y: number } | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const memberIdSet = useMemo(() => new Set(graph.members.map((m) => m.id)), [graph.members])

  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu])

  const nodes: Node[] = useMemo(
    () => [
      ...graph.members.map((m) => ({
        id: m.id,
        type: 'person' as const,
        position: graph.positions.get(m.id) ?? { x: 0, y: 0 },
        data: { character: m.character, ordinal: graph.ordinals.get(m.id) },
        selected: m.id === selectedNode,
      })),
      ...graph.unions.map((u) => ({
        id: u.id,
        type: 'union' as const,
        position: graph.positions.get(u.id) ?? { x: 0, y: 0 },
        data: { coupleType: u.type },
        selectable: false,
        focusable: false,
      })),
    ],
    [graph, selectedNode],
  )

  const memberChars = useMemo(
    () => graph.members.map((m) => m.character),
    [graph.members],
  )

  const edges: Edge[] = useMemo(
    () => graph.links.map((l) => {
      const vertical = ['parent', 'adopted'].includes(l.type)
      const sx = graph.positions.get(l.source)?.x ?? 0
      const tx = graph.positions.get(l.target)?.x ?? 0
      const flip = !vertical && sx > tx
      const source = flip ? l.target : l.source
      const target = flip ? l.source : l.target
      const tooltip = l.label ? `${l.type} (${l.label})` : l.type
      return {
        id: l.id,
        source,
        target,
        sourceHandle: vertical ? 'bottom' : 'right',
        targetHandle: vertical ? 'top' : 'left',
        type: 'family',
        label: l.label || undefined,
        className: `tree-edge type-${l.type}`,
        markerEnd: ['parent', 'adopted'].includes(l.type)
          ? { type: MarkerType.ArrowClosed, width: 14, height: 14, color: 'var(--accent)' }
          : undefined,
        data: {
          pathKind: vertical ? 'smoothstep' : 'straight',
          tooltip,
        },
        style: {
          stroke: 'var(--paper-ink)',
          strokeWidth: 1.4,
          opacity: 0.7,
          strokeDasharray: l.type === 'partner' ? '6 4' : undefined,
        },
      }
    }),
    [graph.links, graph.positions],
  )

  useEffect(() => {
    const t = window.setTimeout(() => fitView({ padding: 0.2, duration: 200 }), 50)
    return () => window.clearTimeout(t)
  }, [tree.id, graph.members.length, graph.unions.length, fitView])

  const onNodeClick = useCallback((e: React.MouseEvent, node: Node) => {
    if (node.type === 'union') return
    setSelectedNode(node.id)
    const box = canvasRef.current?.getBoundingClientRect()
    if (!box) return
    const x = Math.min(e.clientX - box.left, box.width - 210)
    const y = Math.min(e.clientY - box.top, box.height - 280)
    setMenu({ id: node.id, x: Math.max(8, x), y: Math.max(8, y) })
  }, [])

  const menuChar = menu ? byId.get(menu.id) : undefined
  const isRoot = menu ? tree.rootIds.includes(menu.id) : false
  const menuPartners = menu
    ? partnersInTree(menu.id, relations, memberIdSet).map((id) => byId.get(id)!).filter(Boolean)
    : []
  const menuSiblingGroup = menu
    ? graph.siblingGroups.find((g) => g.includes(menu.id))
    : undefined
  const menuSiblingIndex = menuSiblingGroup && menu
    ? menuSiblingGroup.indexOf(menu.id)
    : -1

  const moveSibling = async (dir: -1 | 1) => {
    if (!menu || !menuSiblingGroup || menuSiblingIndex < 0) return
    const j = menuSiblingIndex + dir
    if (j < 0 || j >= menuSiblingGroup.length) return
    const next = [...menuSiblingGroup]
    ;[next[menuSiblingIndex], next[j]] = [next[j], next[menuSiblingIndex]]
    await Promise.all(next.map((id, i) => updateCharacter(id, { birthOrder: i + 1 })))
    setMenu(null)
  }

  const openRelative = (kind: RelativeKind, secondParentId?: ID, lockSecond = false) => {
    if (!menu) return
    const defaultSecond = secondParentId
      ?? (kind === 'child' && menuPartners[0] ? menuPartners[0].id : '')
    setAddingRelative({
      fromId: menu.id,
      kind,
      secondParentId: defaultSecond || '',
      lockSecond,
    })
    setMenu(null)
  }

  const nodeTypes = useMemo(() => ({ person: PersonNode, union: UnionNode }) satisfies NodeTypes, [])
  const edgeTypes = useMemo(() => ({ family: FamilyEdge }), [])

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
          edgeTypes={edgeTypes}
          onNodeClick={onNodeClick}
          onPaneClick={() => { setSelectedNode(null); setMenu(null) }}
          onMoveStart={() => setMenu(null)}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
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
            {menuPartners.map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                onClick={() => openRelative('child', p.id, true)}
              >
                Add child with {p.name}
              </button>
            ))}
            <button type="button" role="menuitem" onClick={() => openRelative('spouse')}>Add spouse</button>
            <button type="button" role="menuitem" onClick={() => openRelative('sibling')}>Add sibling</button>
            {menuSiblingGroup && menuSiblingGroup.length > 1 && (
              <>
                <hr />
                {menuSiblingIndex > 0 && (
                  <button type="button" role="menuitem" onClick={() => moveSibling(-1)}>
                    Move older ←
                  </button>
                )}
                {menuSiblingIndex >= 0 && menuSiblingIndex < menuSiblingGroup.length - 1 && (
                  <button type="button" role="menuitem" onClick={() => moveSibling(1)}>
                    Move younger →
                  </button>
                )}
              </>
            )}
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
          defaultSecondParentId={addingRelative.secondParentId}
          lockSecondParent={addingRelative.lockSecond}
          treeMembers={memberChars}
          characters={characters}
          onCancel={() => setAddingRelative(null)}
          onDone={() => setAddingRelative(null)}
        />
      )}
    </div>
  )
}

function partnersInTree(id: ID, relations: Relation[], members: Set<ID>) {
  const out: ID[] = []
  for (const r of relations) {
    if (r.type !== 'spouse' && r.type !== 'partner') continue
    if (r.fromId === id && members.has(r.toId)) out.push(r.toId)
    else if (r.toId === id && members.has(r.fromId)) out.push(r.fromId)
  }
  return out
}

type PersonData = { character: Character; ordinal?: string }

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
      {data.ordinal && <span className="person-ordinal">{data.ordinal}</span>}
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

function UnionNode() {
  return (
    <div className="union-node" style={{ width: TREE_UNION_SIZE, height: TREE_UNION_SIZE }}>
      <Handle type="target" position={Position.Left} id="left" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Right} id="right" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="bottom" className="person-handle" isConnectable={false} />
      <Handle type="target" position={Position.Top} id="top" className="person-handle" isConnectable={false} />
    </div>
  )
}

function FamilyEdge({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  style, markerEnd, label, data,
}: EdgeProps) {
  const pathKind = (data as { pathKind?: string } | undefined)?.pathKind ?? 'straight'
  const tooltip = (data as { tooltip?: string } | undefined)?.tooltip
  const [edgePath, labelX, labelY] = pathKind === 'smoothstep'
    ? getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
    : getStraightPath({ sourceX, sourceY, targetX, targetY })

  return (
    <>
      {tooltip ? <title>{tooltip}</title> : null}
      <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} />
      {label ? (
        <EdgeLabelRenderer>
          <span
            className="tree-edge-label"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {String(label)}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}

type RelativeKind = 'parent' | 'child' | 'spouse' | 'sibling'

type AddingRelative = {
  fromId: ID
  kind: RelativeKind
  secondParentId?: ID | ''
  lockSecond?: boolean
}

function AddRelativeModal({
  projectId, defaultFromId, defaultKind = 'child', defaultSecondParentId = '',
  lockSecondParent = false, treeMembers, characters, onCancel, onDone,
}: {
  projectId: ID
  defaultFromId: ID
  defaultKind?: RelativeKind
  defaultSecondParentId?: ID | ''
  lockSecondParent?: boolean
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
  const [secondParentId, setSecondParentId] = useState<ID | ''>(defaultSecondParentId || '')
  const [dupMsg, setDupMsg] = useState('')

  const others = characters.filter((c) => c.id !== fromId)
  const secondOptions = characters.filter((c) => c.id !== fromId && c.id !== (mode === 'existing' ? otherId : ''))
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

          const existing = await listRelations(projectId)
          const addIfNew = async (input: { fromId: ID; toId: ID; type: RelationType }) => {
            if (isDuplicateRelation(existing, input.fromId, input.toId, input.type)) return false
            await addRelation({ projectId, ...input })
            existing.push({
              id: 'pending',
              projectId,
              fromId: input.fromId,
              toId: input.toId,
              type: input.type,
              createdAt: 0,
              updatedAt: 0,
            })
            return true
          }

          if (kind === 'parent') {
            if (!(await addIfNew({ fromId: toId, toId: fromId, type: 'parent' }))) {
              setDupMsg('That bond is already recorded.')
              return
            }
          } else if (kind === 'child') {
            let linked = await addIfNew({ fromId, toId, type: 'parent' })
            if (!linked) {
              setDupMsg('That bond is already recorded.')
              return
            }
            if (secondParentId && secondParentId !== toId) {
              linked = await addIfNew({ fromId: secondParentId, toId, type: 'parent' })
              if (!linked) setDupMsg('Second parent bond was already recorded.')
            }
          } else {
            const type: RelationType = kind === 'spouse' ? 'spouse' : 'sibling'
            if (!(await addIfNew({ fromId, toId, type }))) {
              setDupMsg('That bond is already recorded.')
              return
            }
          }

          onDone()
        }}
      >
        <h2>Add relative</h2>
        <label className="field">
          <span>Relative of</span>
          <select value={fromId} onChange={(e) => { setFromId(e.target.value); setDupMsg('') }}>
            {anchors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Relation</span>
          <select value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setDupMsg('') }}>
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
            <select value={otherId} onChange={(e) => { setOtherId(e.target.value); setDupMsg('') }} disabled={!others.length}>
              {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        ) : (
          <label className="field">
            <span>Name</span>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New relative" autoFocus />
          </label>
        )}
        {kind === 'child' && (
          <label className="field">
            <span>Second parent</span>
            <select
              value={secondParentId}
              disabled={lockSecondParent}
              onChange={(e) => { setSecondParentId(e.target.value); setDupMsg('') }}
            >
              <option value="">— none —</option>
              {secondOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {dupMsg && <p className="rel-dup" role="status">{dupMsg}</p>}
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
