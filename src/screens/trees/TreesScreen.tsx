import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Background, BaseEdge, Controls, EdgeLabelRenderer, Handle, MarkerType, MiniMap, Position,
  ReactFlow, ReactFlowProvider, getSmoothStepPath, getStraightPath, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type NodeTypes,
} from '@xyflow/react'
import { RELATION_STYLE, RELATION_TYPES, relationCss, relationDash } from './relationStyle'
import { arrowPath, avoidPath, bracketLanes, bracketPath, facingSideHandles, parseQuadratic, type Obstacle } from './treePaths'
import '@xyflow/react/dist/style.css'
import {
  addRelation, applyTreeLineDelete, createCharacter, deleteCharacter, isDuplicateRelation,
  listCharacters, listRelations, removeRelation, restoreTreeLineDelete, updateCharacter, updateRelation,
} from '../../db/characters'
import { isPlaceholder } from '../../lib/checks'
import { db } from '../../db/db'
import { createTree, deleteTree, listTrees, updateTree } from '../../db/trees'
import type { Character, FamilyTree, ID, Project, Relation, RelationType } from '../../db/schema'
import { monogram } from '../../lib/portrait'
import { toDisplayYear } from '../../lib/time'
import {
  buildFamilyGraph, CONNECT_CHOICES, connectBannerText, connectChoiceRelation, coupleHalves,
  lineDeleteChoices, lineDeleteKeyAction, lineMenuTitle, otherChartsShowingRelations, planDeleteLine, planRemoveFromTree,
  refuseConnect, TREE_GAP_H, TREE_GAP_W, TREE_NODE_H, TREE_NODE_W, TREE_UNION_SIZE,
  type ConnectChoice, type TreeGap, type TreeLink,
} from './layout'
import { applyPositions, moveCard, rebasePositions, snapSpot, type SavedSpots, type Spot } from './positions'
import './trees.css'
import { ArrowLeft, ArrowRight, ArrowUpRight, Network, Plus, CircleQuestionMark } from 'lucide-react'
import Button from '../../ui/Button'
import { Dialog } from '../../ui/Popup'
import { Field, Input, Select } from '../../ui/Field'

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
  const routed = useLiveQuery(async () => {
    if (!treeId) return { id: null as ID | null, t: null as FamilyTree | null }
    const t = await db.trees.get(treeId)
    return { id: treeId, t: t && !t.deletedAt ? t : null }
  }, [treeId])
  const [creating, setCreating] = useState(false)

  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const memberSets = useMemo(() => {
    const map = new Map<ID, Set<ID>>()
    for (const t of trees) {
      const g = buildFamilyGraph(t.rootIds, relations, byId)
      map.set(t.id, new Set(g.members.map((m) => m.id)))
    }
    return map
  }, [trees, relations, byId])

  const routedReady = routed !== undefined && routed.id === (treeId ?? null)
  const routedTree = routedReady ? routed.t : undefined
  const selected: FamilyTree | null = !treeId
    ? null
    : (routedTree ?? trees.find((t) => t.id === treeId) ?? null)

  if (routedReady && treeId && routed.t === null) {
    return <Navigate to={`/p/${project.id}/trees`} replace />
  }

  return (
    <div className="trees">
      <aside className="trees-rail">
        <div className="trees-rail-head">
          <h2 className="section-label"><Network size={20} /> Charts</h2>
          <Button size="small" onClick={() => setCreating(true)}><Plus size={16} /> New tree</Button>
        </div>
        {trees.length === 0 ? (
          <p className="hand empty-hint">No lineage charts yet.</p>
        ) : (
          <ul className="trees-list">
            {trees.map((t) => {
              const members = memberSets.get(t.id)
              let links = 0
              if (members && members.size > 0) {
                for (const other of trees) {
                  if (other.id === t.id) continue
                  const om = memberSets.get(other.id)
                  if (!om) continue
                  for (const id of members) {
                    if (om.has(id)) { links++; break }
                  }
                }
              }
              return (
                <li key={t.id}>
                  <Link
                    to={`/p/${project.id}/trees/${t.id}`}
                    className={`trees-item ${t.id === treeId ? 'on' : ''}`}
                  >
                    {t.name}
                    {links > 0 && <span className="trees-links">links: {links}</span>}
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </aside>

      <div className="trees-main">
        {selected ? (
          <TreeView
            key={selected.id}
            tree={selected}
            trees={trees}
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

/** Lines drawn as a bracket over two people of one generation. */
const BRACKETED: RelationType[] = ['sibling', 'cousin']

const TREE_MIN_ZOOM = 0.2
const TREE_MAX_ZOOM = 2
const TREE_FOCUS_ZOOM = 1.3
const TREE_NARROW = 600

function treeViewPadding(canvasW: number, legendOpen: boolean) {
  if (canvasW > 0 && canvasW < TREE_NARROW) return 0.18
  return {
    top: '28px' as const,
    left: '28px' as const,
    right: '236px' as const,
    bottom: legendOpen ? '360px' as const : '200px' as const,
  }
}

function TreeView({ tree, trees, project, characters, relations, onDeleted }: {
  tree: FamilyTree
  trees: FamilyTree[]
  project: Project
  characters: Character[]
  relations: Awaited<ReturnType<typeof listRelations>>
  onDeleted: () => void
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const { fitView, setCenter, zoomIn, zoomOut } = useReactFlow()
  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  // Keyed by content: saving a card's place must not redo the layout or refit the view.
  const rootKey = tree.rootIds.join()
  const auto = useMemo(
    () => buildFamilyGraph(rootKey ? rootKey.split(',') : [], relations, byId),
    [rootKey, relations, byId],
  )
  // Shown ahead of the database while a save is on its way.
  const [local, setLocal] = useState<SavedSpots | null>(null)
  const saving = useRef(0)
  useEffect(() => {
    if (!saving.current) setLocal(null)
  }, [tree.updatedAt])
  const saved = local ?? tree.positions
  const savedRef = useRef(saved)
  savedRef.current = saved
  const placed = useMemo(() => applyPositions(auto, saved), [auto, saved])
  const [drag, setDrag] = useState<{ id: ID; at: Spot } | null>(null)
  const graph = useMemo(
    () => (drag ? moveCard(placed, drag.id, drag.at) : placed),
    [placed, drag],
  )
  /** The places as they were before the last move. */
  const [lastMove, setLastMove] = useState<{ before: SavedSpots } | null>(null)
  const nudged = useRef<ID | null>(null)

  const savePositions = useCallback((next: SavedSpots) => {
    savedRef.current = next
    setLocal(next)
    saving.current++
    void updateTree(tree.id, { positions: Object.keys(next).length ? next : undefined })
      .finally(() => { saving.current-- })
  }, [tree.id])

  const moveTo = (id: ID, at: Spot, isNudge = false) => {
    const before = savedRef.current ?? {}
    if (!isNudge || nudged.current !== id) setLastMove({ before })
    nudged.current = isNudge ? id : null
    savePositions({ ...before, [id]: at })
  }

  const undoMove = () => {
    if (!lastMove) return
    savePositions(lastMove.before)
    setLastMove(null)
    nudged.current = null
  }

  const movedCount = graph.members.filter((m) => saved?.[m.id]).length

  const tidyUp = () => {
    if (!confirm('Put every card back where the chart would place it?')) return
    setLastMove({ before: savedRef.current ?? {} })
    nudged.current = null
    savePositions({})
  }

  const onCanvasKey = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('input, textarea, select, [role="menu"]')) return
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      undoMove()
      return
    }
    const step = e.altKey ? 1 : e.shiftKey ? 40 : 10
    const by = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    }[e.key]
    const id = target.closest<HTMLElement>('.react-flow__node')?.dataset.id
    const from = id ? graph.positions.get(id) : undefined
    if (!by || connect || !id || !from || !byId.has(id)) return
    e.preventDefault()
    e.stopPropagation()
    moveTo(id, { x: from.x + by[0], y: from.y + by[1] }, true)
  }

  // The chart takes the keyboard, so arrows and Ctrl+Z work after a click or a drag.
  const focusChart = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('button, input, textarea, select, a, [role="menu"]')) return
    const node = target.closest<HTMLElement>('.react-flow__node-person')
    ;(node ?? canvasRef.current)?.focus({ preventScroll: true })
  }

  // Capture focus target once on mount so later autofit / re-renders cannot steal it.
  const focusIdRef = useRef<ID | null>(
    (location.state as { focusCharacterId?: ID } | null)?.focusCharacterId ?? null,
  )
  const skipMountFit = !!focusIdRef.current
  const skipNextAutofitRef = useRef(skipMountFit)
  const didCenterFocusRef = useRef(false)
  const [rfReady, setRfReady] = useState(false)
  const [pulseId, setPulseId] = useState<ID | null>(null)

  const [selectedNode, setSelectedNode] = useState<ID | null>(null)
  const [pickingRoot, setPickingRoot] = useState(false)
  const [addingRelative, setAddingRelative] = useState<AddingRelative | null>(null)
  const [menu, setMenu] = useState<{ id: ID; x: number; y: number } | null>(null)
  const [gapMenu, setGapMenu] = useState<{ gap: TreeGap; x: number; y: number } | null>(null)
  const [lineMenu, setLineMenu] = useState<{ linkId: ID; x: number; y: number } | null>(null)
  const [selectedLinkId, setSelectedLinkId] = useState<ID | null>(null)
  const [hoverLinkId, setHoverLinkId] = useState<ID | null>(null)
  const [toast, setToast] = useState<{ text: string; undo: () => Promise<void> } | null>(null)
  const toastTimer = useRef<number | null>(null)
  const [connect, setConnect] = useState<{
    fromId: ID
    choice: ConnectChoice
    hoverId: ID | null
    error: string
  } | null>(null)
  const [pickingConnect, setPickingConnect] = useState(false)
  const [connectPtr, setConnectPtr] = useState<{ x: number; y: number } | null>(null)
  const [startingTree, setStartingTree] = useState<{ id: ID; name: string } | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const memberIdSet = useMemo(() => new Set(graph.members.map((m) => m.id)), [graph.members])

  const [legendOpen, setLegendOpen] = useState(() => {
    try {
      const stored = localStorage.getItem('fabula.treeLegendOpen')
      if (stored === '0') return false
      if (stored === '1') return true
    } catch { /* */ }
    return true
  })

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const apply = () => {
      try {
        if (localStorage.getItem('fabula.treeLegendOpen') != null) return
      } catch { return }
      if (el.clientWidth > 0 && el.clientWidth < TREE_NARROW) setLegendOpen(false)
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
  }, [rfReady])

  const fitHome = useCallback((duration = 200) => {
    const canvasW = canvasRef.current?.clientWidth ?? 0
    const padding = treeViewPadding(canvasW, legendOpen)
    const ids = [...graph.homeIds].filter((id) => memberIdSet.has(id))
    if (ids.length === 0) {
      fitView({ padding, duration })
      return
    }
    fitView({
      nodes: ids.map((id) => ({ id })),
      padding,
      duration,
      maxZoom: TREE_FOCUS_ZOOM,
    })
  }, [graph.homeIds, memberIdSet, fitView, legendOpen])

  const otherTreeMembers = useMemo(() => {
    return trees
      .filter((t) => t.id !== tree.id)
      .map((t) => ({
        id: t.id,
        name: t.name,
        members: new Set(buildFamilyGraph(t.rootIds, relations, byId).members.map((m) => m.id)),
      }))
  }, [trees, tree.id, relations, byId])

  useEffect(() => {
    if (!menu && !gapMenu && !lineMenu) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMenu(null); setGapMenu(null); setLineMenu(null) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu, gapMenu, lineMenu])

  useEffect(() => () => {
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current)
  }, [])

  useEffect(() => {
    if (didCenterFocusRef.current) return
    const focusId = focusIdRef.current
    if (!focusId || !rfReady) return
    if (graph.members.length === 0) return

    if (!memberIdSet.has(focusId)) {
      didCenterFocusRef.current = true
      focusIdRef.current = null
      navigate(location.pathname, { replace: true, state: null })
      fitHome(200)
      return
    }

    const pos = graph.positions.get(focusId)
    if (!pos) return

    didCenterFocusRef.current = true
    setSelectedNode(focusId)
    setPulseId(focusId)
    const zoom = Math.min(TREE_MAX_ZOOM, Math.max(TREE_MIN_ZOOM, TREE_FOCUS_ZOOM))
    setCenter(pos.x + TREE_NODE_W / 2, pos.y + TREE_NODE_H / 2, { zoom, duration: 400 })
    navigate(location.pathname, { replace: true, state: null })
    focusIdRef.current = null

    const t = window.setTimeout(() => setPulseId(null), 1200)
    return () => window.clearTimeout(t)
  }, [
    rfReady, memberIdSet, graph.members.length, graph.positions,
    setCenter, fitHome, navigate, location.pathname,
  ])

  const nodes: Node[] = useMemo(
    () => [
      ...graph.members.map((m) => ({
        id: m.id,
        type: 'person' as const,
        position: graph.positions.get(m.id) ?? { x: 0, y: 0 },
        width: TREE_NODE_W,
        height: TREE_NODE_H,
        measured: { width: TREE_NODE_W, height: TREE_NODE_H },
        data: {
          character: m.character,
          ordinal: graph.ordinals.get(m.id),
          otherTrees: otherTreeMembers
            .filter((t) => t.members.has(m.id))
            .map(({ id, name }) => ({ id, name })),
          pulse: pulseId === m.id,
          outsideHome: !graph.homeIds.has(m.id),
          yearLabel: personYearLabel(m.character, project),
          connectSource: connect?.fromId === m.id,
          connectHover: connect?.hoverId === m.id && connect.fromId !== m.id,
        },
        selected: m.id === selectedNode,
        draggable: !connect,
      })),
      // unions
      ...graph.unions.map((u) => ({
        id: u.id,
        type: 'union' as const,
        position: graph.positions.get(u.id) ?? { x: 0, y: 0 },
        width: TREE_UNION_SIZE,
        height: TREE_UNION_SIZE,
        measured: { width: TREE_UNION_SIZE, height: TREE_UNION_SIZE },
        data: { coupleType: u.type },
        selectable: false,
        focusable: false,
        draggable: false,
        // A dot must never take a click or a drag meant for a card.
        style: { pointerEvents: 'none' as const },
      })),
      ...graph.gaps.map((gap) => ({
        id: gap.id,
        type: 'gap' as const,
        position: graph.positions.get(gap.id) ?? { x: 0, y: 0 },
        width: TREE_GAP_W,
        height: TREE_GAP_H,
        measured: { width: TREE_GAP_W, height: TREE_GAP_H },
        draggable: false,
        data: {
          gap,
          label: gap.generations == null
            ? '⋯ unknown generations ⋯'
            : `⋯ ${gap.generations} generations ⋯`,
        },
      })),
    ],
    [graph, selectedNode, otherTreeMembers, pulseId, project, connect],
  )

  const memberChars = useMemo(
    () => graph.members.map((m) => m.character),
    [graph.members],
  )

  const highlightIds = useMemo(() => {
    const ids = new Set<ID>()
    const mark = (linkId: ID | null) => {
      if (!linkId) return
      const link = graph.links.find((l) => l.id === linkId)
      if (!link) return
      for (const half of coupleHalves(graph, link)) ids.add(half.id)
    }
    mark(hoverLinkId)
    mark(selectedLinkId)
    return ids
  }, [graph, hoverLinkId, selectedLinkId])

  const legendTypes = useMemo(() => {
    const present = new Set(graph.links.map((l) => l.type))
    return RELATION_TYPES.filter((t) => present.has(t))
  }, [graph.links])

  const obstacles = useMemo(
    () => graph.members.map((m) => {
      const p = graph.positions.get(m.id) ?? { x: 0, y: 0 }
      return { id: m.id, x: p.x, y: p.y, w: TREE_NODE_W, h: TREE_NODE_H }
    }),
    [graph.members, graph.positions],
  )

  const lanes = useMemo(() => bracketLanes(graph.links
    .filter((l) => BRACKETED.includes(l.type))
    .map((l) => {
      const a = graph.positions.get(l.source)!
      const b = graph.positions.get(l.target)!
      return { id: l.id, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x), y: Math.min(a.y, b.y) }
    })), [graph.links, graph.positions])

  const edges: Edge[] = useMemo(
    () => graph.links.map((l) => {
      const bracket = BRACKETED.includes(l.type)
      const vertical = ['parent', 'adopted', 'descendant'].includes(l.type)
      const around = l.type === 'rival' || l.type === 'other' || l.type === 'incarnation' || bracket
      const sx = graph.positions.get(l.source)?.x ?? 0
      const sy = graph.positions.get(l.source)?.y ?? 0
      const tx = graph.positions.get(l.target)?.x ?? 0
      const ty = graph.positions.get(l.target)?.y ?? 0
      const flip = !vertical && !around && sx > tx
      const source = flip ? l.target : l.source
      const target = flip ? l.source : l.target
      const facing = around ? facingSideHandles(sx, sy, tx, ty) : null
      const tooltip = l.type === 'descendant'
        ? 'descendant'
        : l.label ? `${l.type} (${l.label})` : l.type
      const hot = highlightIds.has(l.id)
      const color = relationCss(l.type)
      return {
        id: l.id,
        source,
        target,
        sourceHandle: facing ? facing.sourceHandle : vertical ? 'bottom' : 'right',
        targetHandle: facing ? facing.targetHandle : vertical ? 'top' : 'left',
        type: 'family',
        label: l.label || undefined,
        className: `tree-edge type-${l.type}${hot ? ' hot' : ''}${l.id === selectedLinkId ? ' on' : ''}`,
        interactionWidth: 16,
        markerEnd: ['parent', 'adopted'].includes(l.type)
          ? { type: MarkerType.ArrowClosed, width: 14, height: 14, color }
          // Points at the later life.
          : l.type === 'incarnation'
            ? { type: MarkerType.ArrowClosed, width: 14, height: 14, color }
          : l.type === 'descendant'
            ? { type: MarkerType.ArrowClosed, width: 10, height: 10, color }
            : undefined,
        data: {
          pathKind: l.type === 'incarnation' ? 'arrow' : bracket ? 'bracket' : around ? 'avoid' : vertical ? 'smoothstep' : 'straight',
          lane: lanes.get(l.id),
          tooltip,
          obstacles: around ? obstacles : undefined,
          sourceId: l.source,
          targetId: l.target,
        },
        style: {
          stroke: color,
          strokeWidth: hot ? 2.6 : 2,
          opacity: 1,
          strokeDasharray: relationDash(l.type),
        },
      }
    }),
    [graph.links, graph.positions, highlightIds, selectedLinkId, obstacles, lanes],
  )

  useEffect(() => {
    if (!rfReady) return
    // After a focused jump, skip the first autofit so setCenter is not overridden.
    if (skipNextAutofitRef.current) {
      skipNextAutofitRef.current = false
      return
    }
    const t = window.setTimeout(() => fitHome(200), 50)
    return () => window.clearTimeout(t)
  }, [tree.id, graph.members.length, graph.unions.length, graph.gaps.length, rfReady, fitHome, legendOpen])

  const menuPos = useCallback((clientX: number, clientY: number, estW = 240, estH = 420) => {
    const box = canvasRef.current?.getBoundingClientRect()
    if (!box) return { x: 8, y: 8 }
    let x = clientX - box.left
    let y = clientY - box.top
    if (x + estW > box.width - 8) x = Math.max(8, box.width - estW - 8)
    if (y + estH > box.height - 8) y = Math.max(8, clientY - box.top - estH)
    if (y + estH > box.height - 8) y = Math.max(8, box.height - estH - 8)
    return { x: Math.max(8, x), y: Math.max(8, y) }
  }, [])

  useLayoutEffect(() => {
    if (!menu && !gapMenu && !lineMenu) return
    const el = menuRef.current
    const box = canvasRef.current?.getBoundingClientRect()
    if (!el || !box) return
    const r = el.getBoundingClientRect()
    let left = menu ? menu.x : gapMenu ? gapMenu.x : lineMenu!.x
    let top = menu ? menu.y : gapMenu ? gapMenu.y : lineMenu!.y
    if (left + r.width > box.width - 8) left = Math.max(8, box.width - r.width - 8)
    if (top + r.height > box.height - 8) top = Math.max(8, box.height - r.height - 8)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [menu, gapMenu, lineMenu])

  const showToast = useCallback((text: string, undo: () => Promise<void>) => {
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current)
    setToast({ text, undo })
    toastTimer.current = window.setTimeout(() => {
      setToast(null)
      toastTimer.current = null
    }, 8000)
  }, [])

  const deleteLineRelations = useCallback(async (relationIds: ID[]) => {
    if (relationIds.length === 0) return
    const prevRootIds = [...tree.rootIds]
    const plan = planDeleteLine(relationIds, tree.rootIds, relations, byId)
    await applyTreeLineDelete(tree.id, plan.relationIds, plan.nextRootIds)
    setLineMenu(null)
    setSelectedLinkId(null)
    setHoverLinkId(null)
    showToast('Line deleted', async () => {
      await restoreTreeLineDelete(tree.id, plan.relationIds, prevRootIds)
    })
  }, [tree.id, tree.rootIds, relations, byId, showToast])

  const openLineMenu = useCallback((e: React.MouseEvent, edge: Edge) => {
    e.preventDefault()
    e.stopPropagation()
    if (connect) return
    const pos = menuPos(e.clientX, e.clientY, 240, 180)
    setMenu(null)
    setGapMenu(null)
    setSelectedNode(null)
    setSelectedLinkId(edge.id)
    setLineMenu({ linkId: edge.id, ...pos })
  }, [menuPos, connect])

  const cancelConnect = useCallback(() => {
    setConnect(null)
    setPickingConnect(false)
    setConnectPtr(null)
  }, [])

  const finishConnect = useCallback(async (otherId: ID) => {
    if (!connect) return
    const why = refuseConnect(connect.fromId, otherId, connect.choice, relations, isDuplicateRelation)
    if (why) {
      setConnect({ ...connect, error: why, hoverId: otherId })
      return
    }
    const mapped = connectChoiceRelation(connect.fromId, otherId, connect.choice)
    const created = await addRelation({ projectId: project.id, ...mapped })
    cancelConnect()
    showToast('Line added', async () => {
      await removeRelation(created.id)
    })
  }, [connect, relations, project.id, cancelConnect, showToast])

  const openPersonMenu = useCallback((clientX: number, clientY: number, id: ID) => {
    const pos = menuPos(clientX, clientY, 240, 480)
    setGapMenu(null)
    setLineMenu(null)
    setSelectedLinkId(null)
    setSelectedNode(id)
    setMenu({ id, ...pos })
  }, [menuPos])

  const onNodeClick = useCallback((e: React.MouseEvent, node: Node) => {
    if (node.type === 'union') return
    if (connect) {
      e.stopPropagation()
      if (node.type === 'person') void finishConnect(node.id)
      return
    }
    const pos = menuPos(e.clientX, e.clientY)
    if (node.type === 'gap') {
      const gap = (node.data as { gap: TreeGap }).gap
      setMenu(null)
      setLineMenu(null)
      setSelectedLinkId(null)
      setGapMenu({ gap, ...pos })
      return
    }
    openPersonMenu(e.clientX, e.clientY, node.id)
  }, [menuPos, connect, finishConnect, openPersonMenu])

  const onNodeContextMenu = useCallback((e: React.MouseEvent, node: Node) => {
    e.preventDefault()
    if (connect) return
    if (node.type !== 'person') return
    openPersonMenu(e.clientX, e.clientY, node.id)
  }, [connect, openPersonMenu])

  const selectedLine: TreeLink | undefined = selectedLinkId
    ? graph.links.find((l) => l.id === selectedLinkId)
    : undefined
  const lineMenuLink = lineMenu ? graph.links.find((l) => l.id === lineMenu.linkId) : undefined
  const lineMenuChoices = lineMenuLink ? lineDeleteChoices(lineMenuLink, relations, byId) : []
  const lineOtherCharts = lineMenuLink
    ? otherChartsShowingRelations(
      lineMenuLink.relationIds,
      relations,
      byId,
      trees.filter((t) => t.id !== tree.id).map((t) => ({ id: t.id, rootIds: t.rootIds })),
    )
    : 0

  useEffect(() => {
    if (!connect || pickingConnect) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        cancelConnect()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [connect, cancelConnect, pickingConnect])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
      const active = document.activeElement as HTMLElement | null
      const nodeEl = active?.closest('.react-flow__node') as HTMLElement | null
      const id = nodeEl?.dataset.id
      if (!id || !memberIdSet.has(id)) return
      e.preventDefault()
      const r = nodeEl!.getBoundingClientRect()
      openPersonMenu(r.left + 12, r.top + 12, id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [memberIdSet, openPersonMenu])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (connect || !selectedLine) return
      e.preventDefault()
      const choices = lineDeleteChoices(selectedLine, relations, byId)
      if (lineDeleteKeyAction(choices.length) === 'choose') {
        const path = canvasRef.current?.querySelector(
          `.react-flow__edge[data-id="${CSS.escape(selectedLine.id)}"] .react-flow__edge-path`,
        ) as SVGPathElement | null
        const box = canvasRef.current?.getBoundingClientRect()
        const r = path?.getBoundingClientRect()
        const clientX = r ? r.left + r.width / 2 : (box?.left ?? 0) + 80
        const clientY = r ? r.top + r.height / 2 : (box?.top ?? 0) + 80
        const pos = menuPos(clientX, clientY, 240, 180)
        setMenu(null)
        setGapMenu(null)
        setLineMenu({ linkId: selectedLine.id, ...pos })
        return
      }
      void deleteLineRelations(selectedLine.relationIds)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedLine, deleteLineRelations, connect, relations, byId, menuPos])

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
  const menuOtherTrees = menu
    ? otherTreeMembers.filter((t) => t.members.has(menu.id)).map(({ id, name }) => ({ id, name }))
    : []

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

  const nodeTypes = useMemo(
    () => ({ person: PersonNode, union: UnionNode, gap: GapNode }) satisfies NodeTypes,
    [],
  )
  const edgeTypes = useMemo(() => ({ family: FamilyEdge }), [])

  return (
    <div className="tree-view">
      <div className="tree-meta">
        <Field label="Chart name">
          <Input
            defaultValue={tree.name}
            onBlur={(e) => e.target.value.trim() && updateTree(tree.id, { name: e.target.value.trim() })}
          />
        </Field>
        <Button
          variant="danger"
          onClick={async () => {
            if (!confirm(`Discard the chart "${tree.name}"?`)) return
            await deleteTree(tree.id)
            onDeleted()
          }}
        >
          Delete tree
        </Button>
      </div>

      {graph.hasCycle && (
        <div className="cycle-warn" role="alert">
          Parent cycle detected — layout may be incomplete. Check parent/adopted relations.
        </div>
      )}

      <div className="tree-toolbar">
        <Button onClick={() => setPickingRoot(true)}>Add root character</Button>
        <Button
          disabled={memberChars.length === 0}
          onClick={() => setAddingRelative({ fromId: selectedNode ?? memberChars[0]?.id ?? '', kind: 'child' })}
        >
          Add relative
        </Button>
        <Button onClick={() => zoomIn({ duration: 150 })}>Zoom in</Button>
        <Button onClick={() => zoomOut({ duration: 150 })}>Zoom out</Button>
        <Button onClick={() => fitHome(200)}>Fit view</Button>
        <Button disabled={!lastMove} onClick={undoMove}>Undo move</Button>
        <Button disabled={movedCount === 0} onClick={tidyUp}>Tidy up</Button>
        <Button
          onClick={() => fitView({
            padding: treeViewPadding(canvasRef.current?.clientWidth ?? 0, legendOpen),
            duration: 200,
          })}
        >
          Show all
        </Button>
      </div>

      <div
        className="tree-canvas"
        ref={canvasRef}
        tabIndex={-1}
        onKeyDownCapture={onCanvasKey}
        onPointerDownCapture={focusChart}
        onContextMenu={(e) => e.preventDefault()}
        onMouseMove={(e) => {
          if (!connect) return
          const box = canvasRef.current?.getBoundingClientRect()
          if (!box) return
          setConnectPtr({ x: e.clientX - box.left, y: e.clientY - box.top })
        }}
      >
        {connect && (
          <div className="connect-banner" role="status">
            <span>{connect.error || connectBannerText(byId.get(connect.fromId)?.name ?? 'this person', connect.choice)}</span>
            <Button
              onClick={() => setPickingConnect(true)}
            >
              Someone not on this chart...
            </Button>
            <Button onClick={cancelConnect}>Cancel</Button>
          </div>
        )}
        {connect && connectPtr && (
          <ConnectPreview
            canvas={canvasRef.current}
            fromId={connect.fromId}
            x={connectPtr.x}
            y={connectPtr.y}
            color={relationCss(connectChoiceRelation(connect.fromId, connect.fromId, connect.choice).type)}
          />
        )}
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodeClick={onNodeClick}
          onNodeContextMenu={onNodeContextMenu}
          onNodeMouseEnter={(_e, node) => {
            if (connect && node.type === 'person') {
              setConnect((cur) => cur ? { ...cur, hoverId: node.id } : cur)
            }
          }}
          onNodeMouseLeave={() => {
            if (connect) setConnect((cur) => cur ? { ...cur, hoverId: null } : cur)
          }}
          onEdgeClick={openLineMenu}
          onEdgeContextMenu={openLineMenu}
          onEdgeMouseEnter={(_e, edge) => setHoverLinkId(edge.id)}
          onEdgeMouseLeave={() => setHoverLinkId(null)}
          onPaneClick={() => {
            if (connect) {
              cancelConnect()
              return
            }
            setSelectedNode(null)
            setSelectedLinkId(null)
            setMenu(null)
            setGapMenu(null)
            setLineMenu(null)
          }}
          onPaneContextMenu={(e) => e.preventDefault()}
          onMoveStart={() => { setMenu(null); setGapMenu(null); setLineMenu(null) }}
          onInit={() => setRfReady(true)}
          onNodeDragStart={() => { setMenu(null); setGapMenu(null); setLineMenu(null) }}
          onNodeDrag={(e, node) => {
            setDrag({ id: node.id, at: e.altKey ? node.position : snapSpot(placed, node.id, node.position) })
          }}
          onNodeDragStop={(e, node) => {
            const at = e.altKey ? node.position : snapSpot(placed, node.id, node.position)
            const from = placed.positions.get(node.id)
            setDrag(null)
            if (from && (from.x !== at.x || from.y !== at.y)) moveTo(node.id, at)
          }}
          nodeDragThreshold={6}
          selectNodesOnDrag={false}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          nodesConnectable={false}
          elementsSelectable
          minZoom={TREE_MIN_ZOOM}
          maxZoom={TREE_MAX_ZOOM}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={22} color="color-mix(in srgb, var(--paper-muted) 35%, transparent)" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor="var(--gold-dim)"
            maskColor="color-mix(in srgb, var(--paper-2) 70%, transparent)"
            style={{ width: 200, height: 150 }}
          />
        </ReactFlow>

        {legendTypes.length > 0 && (
          <div className={`tree-legend ${legendOpen ? 'open' : 'shut'}`}>
            <button
              type="button"
              className="tree-legend-toggle"
              onClick={() => {
                setLegendOpen((v) => {
                  const next = !v
                  try { localStorage.setItem('fabula.treeLegendOpen', next ? '1' : '0') } catch { /* */ }
                  return next
                })
              }}
            >
              Legend
            </button>
            {legendOpen && (
              <ul>
                {legendTypes.map((type) => (
                  <li key={type}>
                    <svg width="36" height="10" aria-hidden="true">
                      <line
                        x1="1" y1="5" x2="35" y2="5"
                        stroke={relationCss(type)}
                        strokeWidth="2"
                        strokeDasharray={RELATION_STYLE[type].dash}
                      />
                    </svg>
                    <span>{RELATION_STYLE[type].label}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {menu && menuChar && (
          <div
            ref={menuRef}
            className="node-menu"
            role="menu"
            style={{ left: menu.x, top: menu.y }}
          >
            <div className="node-menu-title">{menuChar.name}</div>
            <div className="node-menu-sub">Connect to...</div>
            {CONNECT_CHOICES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setConnect({ fromId: menu.id, choice: choice.id, hoverId: null, error: '' })
                  setMenu(null)
                  setConnectPtr(null)
                }}
              >
                {choice.label}
              </button>
            ))}
            <hr />
            <button type="button" role="menuitem" onClick={() => navigate(`/p/${project.id}/characters/${menu.id}`)}>
              Open character details
            </button>
            <hr />
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                const p = await createCharacter(project.id, 'Unknown', { placeholder: true })
                await addRelation({ projectId: project.id, fromId: p.id, toId: menu.id, type: 'parent' })
                setMenu(null)
              }}
            >
              Add unknown parent
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                const p = await createCharacter(project.id, 'Unknown', { placeholder: true })
                await addRelation({ projectId: project.id, fromId: menu.id, toId: p.id, type: 'spouse' })
                setMenu(null)
              }}
            >
              Add unknown spouse
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                const p = await createCharacter(project.id, 'Unknown', { placeholder: true })
                await addRelation({ projectId: project.id, fromId: menu.id, toId: p.id, type: 'parent' })
                setMenu(null)
              }}
            >
              Add unknown child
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
            <button type="button" role="menuitem" onClick={() => openRelative('cousin')}>Add cousin</button>
            <button type="button" role="menuitem" onClick={() => openRelative('descendant')}>
              Add distant descendant…
            </button>
            <button type="button" role="menuitem" onClick={() => openRelative('ancestor')}>
              Add distant ancestor…
            </button>
            {menuSiblingGroup && menuSiblingGroup.length > 1 && (
              <>
                <hr />
                {menuSiblingIndex > 0 && (
                  <button type="button" role="menuitem" onClick={() => moveSibling(-1)}>
                    Move older <ArrowLeft size={14} />
                  </button>
                )}
                {menuSiblingIndex >= 0 && menuSiblingIndex < menuSiblingGroup.length - 1 && (
                  <button type="button" role="menuitem" onClick={() => moveSibling(1)}>
                    Move younger <ArrowRight size={14} />
                  </button>
                )}
              </>
            )}
            {menuOtherTrees.length > 0 && (
              <>
                <hr />
                {menuOtherTrees.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      navigate(`/p/${project.id}/trees/${t.id}`, {
                        state: { focusCharacterId: menu.id },
                      })
                      setMenu(null)
                    }}
                  >
                    Open in {t.name}
                  </button>
                ))}
              </>
            )}
            {isPlaceholder(menuChar) && (
              <>
                <hr />
                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    const raw = window.prompt('Rename placeholder', menuChar.name)
                    if (raw === null) return
                    const name = raw.trim() || 'Unknown'
                    await updateCharacter(menu.id, { name })
                    setMenu(null)
                  }}
                >
                  Rename…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    await updateCharacter(menu.id, { placeholder: undefined })
                    setMenu(null)
                  }}
                >
                  Make real character
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  onClick={async () => {
                    if (!confirm(`Delete placeholder "${menuChar.name}" and its relations?`)) return
                    await deleteCharacter(menu.id)
                    setMenu(null)
                  }}
                >
                  Delete placeholder
                </button>
              </>
            )}
            <hr />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setStartingTree({ id: menu.id, name: menuChar.name })
                setMenu(null)
              }}
            >
              Start a new tree from {menuChar.name}…
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const rootIds = isRoot ? tree.rootIds.filter((id) => id !== menu.id) : [...tree.rootIds, menu.id]
                if (rootIds[0] !== tree.rootIds[0]) {
                  savePositions(rebasePositions(savedRef.current, auto, rootIds) ?? {})
                  setLastMove(null)
                }
                updateTree(tree.id, { rootIds })
                setMenu(null)
              }}
            >
              {isRoot ? 'Remove from roots' : 'Make root'}
            </button>
            <hr />
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={async () => {
                const plan = planRemoveFromTree(
                  menu.id,
                  tree.rootIds,
                  relations,
                  byId,
                  trees.filter((t) => t.id !== tree.id).map((t) => ({ id: t.id, rootIds: t.rootIds })),
                )
                const lines = [
                  `Remove "${menuChar.name}" from this tree?`,
                  plan.linksRemoved === 1
                    ? 'This removes 1 link.'
                    : `This removes ${plan.linksRemoved} links.`,
                ]
                if (plan.otherTreeCount > 0) {
                  lines.push(
                    plan.otherTreeCount === 1
                      ? 'Another tree also shows these links.'
                      : `${plan.otherTreeCount} other trees also show these links.`,
                  )
                }
                if (plan.collateralLeaving > 0) {
                  lines.push(
                    plan.collateralLeaving === 1
                      ? '1 other person would leave the chart.'
                      : `${plan.collateralLeaving} other people would leave the chart.`,
                  )
                }
                if (!confirm(lines.join('\n'))) return
                for (const id of plan.relationIdsToRemove) await removeRelation(id)
                const kept = { ...savedRef.current }
                delete kept[menu.id]
                savePositions(rebasePositions(kept, auto, plan.nextRootIds) ?? {})
                setLastMove(null)
                await updateTree(tree.id, { rootIds: plan.nextRootIds })
                setMenu(null)
              }}
            >
              Remove from this tree
            </button>
            {!isPlaceholder(menuChar) && (
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={async () => {
                  if (!confirm(
                    `Delete "${menuChar.name}"? This removes them from the whole project.`,
                  )) return
                  await deleteCharacter(menu.id)
                  setMenu(null)
                }}
              >
                Delete character…
              </button>
            )}
          </div>
        )}

        {gapMenu && (
          <div
            ref={menuRef}
            className="node-menu"
            role="menu"
            style={{ left: gapMenu.x, top: gapMenu.y }}
          >
            <div className="node-menu-title">Generation gap</div>
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                const raw = window.prompt(
                  'Generations in between (blank = unknown)',
                  gapMenu.gap.generations != null ? String(gapMenu.gap.generations) : '',
                )
                if (raw === null) return
                const trimmed = raw.trim()
                const n = trimmed === '' ? undefined : Number(trimmed)
                if (trimmed !== '' && (!Number.isFinite(n) || (n as number) < 0)) return
                await updateRelation(gapMenu.gap.relationId, { generations: n })
                setGapMenu(null)
              }}
            >
              Edit gap
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                if (!confirm('Remove this distant link?')) return
                await removeRelation(gapMenu.gap.relationId)
                setGapMenu(null)
              }}
            >
              Remove link
            </button>
          </div>
        )}

        {lineMenu && lineMenuLink && (
          <div
            ref={menuRef}
            className="node-menu"
            role="menu"
            style={{ left: lineMenu.x, top: lineMenu.y }}
          >
            <div className="node-menu-title">{lineMenuTitle(lineMenuLink, relations, byId)}</div>
            {lineOtherCharts > 0 && (
              <div className="node-menu-note">
                {lineOtherCharts === 1
                  ? 'Also shown in 1 other chart'
                  : `Also shown in ${lineOtherCharts} other charts`}
              </div>
            )}
            {lineMenuChoices.map((choice) => (
              <button
                key={choice.label}
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => { void deleteLineRelations(choice.relationIds) }}
              >
                {choice.label}
              </button>
            ))}
          </div>
        )}

        {toast && (
          <div className="tree-toast" role="status">
            <span>{toast.text}</span>
            <Button
              onClick={() => {
                if (toastTimer.current != null) window.clearTimeout(toastTimer.current)
                toastTimer.current = null
                void toast.undo().finally(() => setToast(null))
              }}
            >
              Undo
            </Button>
          </div>
        )}
      </div>

      {pickingRoot && (
        <Picker
          title="Add root character"
          projectId={project.id}
          characters={characters.filter((c) => !tree.rootIds.includes(c.id))}
          onCancel={() => setPickingRoot(false)}
          onPick={(id) => {
            updateTree(tree.id, { rootIds: [...tree.rootIds, id] })
            setPickingRoot(false)
          }}
          empty="No other characters yet."
        />
      )}

      {pickingConnect && connect && (
        <Picker
          title="Someone not on this chart"
          projectId={project.id}
          characters={characters.filter((c) => !memberIdSet.has(c.id))}
          onCancel={() => setPickingConnect(false)}
          onPick={(id) => {
            setPickingConnect(false)
            void finishConnect(id)
          }}
          empty="Everyone is already on this chart."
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

      {startingTree && (
        <VeilForm
          title={`New tree from ${startingTree.name}`}
          placeholder="House name"
          submitLabel="Draw chart"
          onCancel={() => setStartingTree(null)}
          onSubmit={async (name) => {
            const t = await createTree(project.id, name)
            await updateTree(t.id, { rootIds: [startingTree.id] })
            setStartingTree(null)
            navigate(`/p/${project.id}/trees/${t.id}`)
          }}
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

type PersonData = {
  character: Character
  ordinal?: string
  otherTrees?: { id: ID; name: string }[]
  pulse?: boolean
  outsideHome?: boolean
  yearLabel?: string
  connectSource?: boolean
  connectHover?: boolean
}

function personYearLabel(c: Character, project: Project) {
  const birth = c.birthTime != null ? String(toDisplayYear(c.birthTime, project)) : '?'
  const death = c.deathTime != null ? String(toDisplayYear(c.deathTime, project)) : ''
  const years = [birth, death].filter((x, i) => i === 0 || x).join('–')
  return years === '?' ? '—' : years
}

function PersonNode({ data, selected }: NodeProps<Node<PersonData>>) {
  const c = data.character
  const ph = isPlaceholder(c)
  const crossTitle = data.otherTrees?.length
    ? data.otherTrees.map((t) => t.name).join(', ')
    : undefined

  return (
    <div
      className={`person-node ${selected ? 'on' : ''} ${data.pulse ? 'pulse' : ''} ${ph ? 'placeholder' : ''} ${data.outsideHome ? 'outside-home' : ''} ${data.connectSource ? 'connect-source' : ''} ${data.connectHover ? 'connect-hover' : ''}`}
      style={{ width: TREE_NODE_W, height: TREE_NODE_H }}
      title={c.name}
    >
      <Handle type="target" position={Position.Top} id="top" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Top} id="top-out" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="bottom" className="person-handle" isConnectable={false} />
      <Handle type="target" position={Position.Bottom} id="bottom-in" className="person-handle" isConnectable={false} />
      <Handle type="target" position={Position.Left} id="left" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Left} id="left-out" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Right} id="right" className="person-handle" isConnectable={false} />
      <Handle type="target" position={Position.Right} id="right-in" className="person-handle" isConnectable={false} />
      <div className="person-inner">
        {data.ordinal && <span className="person-ordinal">{data.ordinal}</span>}
        {data.otherTrees && data.otherTrees.length > 0 && (
          <span className="person-cross-tab" title={crossTitle}><ArrowUpRight size={12} /></span>
        )}
        {ph && !c.portrait
          ? <span className="person-mono placeholder-sil"><CircleQuestionMark size={20} /></span>
          : c.portrait
            ? <img src={c.portrait} alt="" className="person-thumb" />
            : <span className="person-mono">{monogram(c.name)}</span>}
        <span className="person-text">
          <strong>{c.name}</strong>
          <span>{data.yearLabel ?? '—'}</span>
        </span>
      </div>
    </div>
  )
}

type GapData = { gap: TreeGap; label: string }

function GapNode({ data }: NodeProps<Node<GapData>>) {
  return (
    <div
      className="gap-node"
      style={{ width: TREE_GAP_W, height: TREE_GAP_H }}
      title={data.label}
    >
      <Handle type="target" position={Position.Top} id="top" className="person-handle" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="bottom" className="person-handle" isConnectable={false} />
      <span>{data.label}</span>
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

function ConnectPreview({ canvas, fromId, x, y, color }: {
  canvas: HTMLDivElement | null
  fromId: ID
  x: number
  y: number
  color: string
}) {
  if (!canvas) return null
  const node = canvas.querySelector(`.react-flow__node[data-id="${fromId}"]`) as HTMLElement | null
  const box = canvas.getBoundingClientRect()
  const nr = node?.getBoundingClientRect()
  const x1 = nr ? nr.left + nr.width / 2 - box.left : x
  const y1 = nr ? nr.top + nr.height / 2 - box.top : y
  return (
    <svg className="connect-preview" aria-hidden="true">
      <line x1={x1} y1={y1} x2={x} y2={y} style={{ stroke: color }} />
    </svg>
  )
}

function FamilyEdge({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  style, markerEnd, label, data, interactionWidth,
}: EdgeProps) {
  const pathKind = (data as { pathKind?: string } | undefined)?.pathKind ?? 'straight'
  const tooltip = (data as { tooltip?: string } | undefined)?.tooltip
  const obstacles = (data as { obstacles?: Obstacle[] } | undefined)?.obstacles
  const sourceId = (data as { sourceId?: ID } | undefined)?.sourceId
  const targetId = (data as { targetId?: ID } | undefined)?.targetId
  let edgePath: string
  let labelX: number
  let labelY: number
  if (pathKind === 'bracket' || pathKind === 'arrow') {
    const a = obstacles?.find((o) => o.id === sourceId)
    const b = obstacles?.find((o) => o.id === targetId)
    const line = !a || !b ? null
      : pathKind === 'arrow'
        ? arrowPath(a, b, obstacles ?? [])
        : bracketPath(a, b, obstacles ?? [], (data as { lane?: number }).lane)
    ;[edgePath, labelX, labelY] = line
      ? [line.d, line.labelX, line.labelY]
      : getStraightPath({ sourceX, sourceY, targetX, targetY })
  } else if (pathKind === 'avoid') {
    edgePath = avoidPath(sourceX, sourceY, targetX, targetY, obstacles ?? [], sourceId, targetId)
    const q = parseQuadratic(edgePath)
    if (q) {
      labelX = 0.25 * q.sx + 0.5 * q.cx + 0.25 * q.tx
      labelY = 0.25 * q.sy + 0.5 * q.cy + 0.25 * q.ty
    } else {
      labelX = (sourceX + targetX) / 2
      labelY = (sourceY + targetY) / 2
    }
  } else if (pathKind === 'smoothstep') {
    ;[edgePath, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  } else {
    ;[edgePath, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY })
  }

  return (
    <>
      {tooltip ? <title>{tooltip}</title> : null}
      <BaseEdge
        id={id}
        path={edgePath}
        style={style}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth ?? 16}
      />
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

type RelativeKind = 'parent' | 'child' | 'spouse' | 'sibling' | 'cousin' | 'descendant' | 'ancestor'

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
  const [mode, setMode] = useState<'existing' | 'new'>(() => (
    characters.some((c) => c.id !== defaultFromId) ? 'existing' : 'new'
  ))
  const [otherId, setOtherId] = useState(characters.find((c) => c.id !== defaultFromId)?.id ?? '')
  const [newName, setNewName] = useState('')
  const [asPlaceholder, setAsPlaceholder] = useState(false)
  const [secondParentId, setSecondParentId] = useState<ID | ''>(defaultSecondParentId || '')
  const [generations, setGenerations] = useState('')
  const [dupMsg, setDupMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const others = characters.filter((c) => c.id !== fromId)
  const secondOptions = characters.filter((c) => c.id !== fromId && c.id !== (mode === 'existing' ? otherId : ''))
  const anchors = treeMembers.length ? treeMembers : characters
  const isDistant = kind === 'descendant' || kind === 'ancestor'
  const leave = () => {
    const typed = (mode === 'new' && newName.trim()) || generations.trim()
    if (!typed || confirm('Discard what you typed?')) onCancel()
  }

  return (
    <Dialog label="Add relative" onClose={leave}>
      <form
        className="parchment-card"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!fromId || busy) return
          setBusy(true)
          try {
            let toId = otherId
            if (mode === 'new') {
              if (!asPlaceholder && !newName.trim()) return
              const c = await createCharacter(projectId, newName.trim() || 'Unknown', {
                placeholder: asPlaceholder,
              })
              toId = c.id
            }
            if (!toId) return

            const gensRaw = generations.trim()
            const gens = gensRaw === '' ? undefined : Number(gensRaw)
            if (gensRaw !== '' && (!Number.isFinite(gens) || (gens as number) < 0)) {
              setDupMsg('Generations must be a non-negative number.')
              return
            }

            const existing = await listRelations(projectId)
            const addIfNew = async (input: {
              fromId: ID
              toId: ID
              type: RelationType
              generations?: number
            }) => {
              if (isDuplicateRelation(existing, input.fromId, input.toId, input.type)) return false
              await addRelation({ projectId, ...input })
              existing.push({
                id: 'pending',
                projectId,
                fromId: input.fromId,
                toId: input.toId,
                type: input.type,
                generations: input.generations,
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
            } else if (kind === 'descendant') {
              if (!(await addIfNew({ fromId, toId, type: 'descendant', generations: gens }))) {
                setDupMsg('That bond is already recorded.')
                return
              }
            } else if (kind === 'ancestor') {
              if (!(await addIfNew({ fromId: toId, toId: fromId, type: 'descendant', generations: gens }))) {
                setDupMsg('That bond is already recorded.')
                return
              }
            } else {
              if (!(await addIfNew({ fromId, toId, type: kind }))) {
                setDupMsg('That bond is already recorded.')
                return
              }
            }

            onDone()
          } finally {
            setBusy(false)
          }
        }}
      >
        <h2>Add relative</h2>
        <Field label="Relative of">
          <Select value={fromId} onChange={(e) => { setFromId(e.target.value); setDupMsg('') }}>
            {anchors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Relation">
          <Select value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setDupMsg('') }}>
            <option value="parent">Parent</option>
            <option value="child">Child</option>
            <option value="spouse">Spouse</option>
            <option value="sibling">Sibling</option>
            <option value="cousin">Cousin</option>
            <option value="descendant">Distant descendant</option>
            <option value="ancestor">Distant ancestor</option>
          </Select>
        </Field>
        <Field label="Who">
          <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="existing">Existing character</option>
            <option value="new">Create new by name</option>
          </Select>
        </Field>
        {mode === 'existing' ? (
          <Field label="Character">
            <Select value={otherId} onChange={(e) => { setOtherId(e.target.value); setDupMsg('') }} disabled={!others.length}>
              {others.map((c) => <option key={c.id} value={c.id}>{c.name}{isPlaceholder(c) ? ' (placeholder)' : ''}</option>)}
            </Select>
          </Field>
        ) : (
          <>
            <Field label={<>Name{asPlaceholder ? ' (optional)' : ''}</>}>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={asPlaceholder ? 'Unknown' : 'New relative'}
                autoFocus
                data-autofocus
              />
            </Field>
            <label className="tl-approx">
              <input
                type="checkbox"
                checked={asPlaceholder}
                onChange={(e) => setAsPlaceholder(e.target.checked)}
              />
              Placeholder (unimportant / unknown)
            </label>
          </>
        )}
        {kind === 'child' && (
          <Field label="Second parent">
            <Select
              value={secondParentId}
              disabled={lockSecondParent}
              onChange={(e) => { setSecondParentId(e.target.value); setDupMsg('') }}
            >
              <option value="">— none —</option>
              {secondOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        {isDistant && (
          <Field label="Generations in between">
            <Input
              type="number"
              min={0}
              step={1}
              value={generations}
              onChange={(e) => { setGenerations(e.target.value); setDupMsg('') }}
              placeholder="optional"
            />
          </Field>
        )}
        {dupMsg && <p className="rel-dup" role="status">{dupMsg}</p>}
        <div className="card-actions">
          <Button data-autofocus onClick={leave}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || (mode === 'existing' ? !otherId || !fromId : (!asPlaceholder && !newName.trim()) || !fromId)}
          >
            Link
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function Picker({ title, projectId, characters, onCancel, onPick, empty }: {
  title: string
  projectId: ID
  characters: Character[]
  onCancel: () => void
  onPick: (id: ID) => void
  empty: string
}) {
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)

  const createAndAdd = async () => {
    const name = newName.trim()
    if (!name || busy) return
    setBusy(true)
    try {
      const c = await createCharacter(projectId, name)
      onPick(c.id)
    } finally {
      setBusy(false)
    }
  }

  const leave = () => { if (!newName.trim() || confirm('Discard what you typed?')) onCancel() }

  return (
    <Dialog label={title} onClose={leave}>
      <div className="parchment-card">
        <h2>{title}</h2>
        <form
          className="picker-create"
          onSubmit={(e) => {
            e.preventDefault()
            void createAndAdd()
          }}
        >
          <Field label="New character">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Name"
              data-autofocus={characters.length === 0 || undefined}
            />
          </Field>
          <Button type="submit" variant="primary" disabled={!newName.trim() || busy}>
            Create and add
          </Button>
        </form>
        {characters.length === 0 ? (
          <p className="hand empty-hint">{empty}</p>
        ) : (
          <ul className="picker-list">
            {characters.map((c) => (
              <li key={c.id}>
                <Button onClick={() => onPick(c.id)}>{c.name}</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="card-actions">
          <Button data-autofocus={characters.length > 0 || undefined} onClick={leave}>Cancel</Button>
        </div>
      </div>
    </Dialog>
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
  const leave = () => { if (!name.trim() || confirm('Discard what you typed?')) onCancel() }
  return (
    <Dialog label={title} onClose={leave}>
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
          <Button onClick={leave}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim()}>{submitLabel}</Button>
        </div>
      </form>
    </Dialog>
  )
}
