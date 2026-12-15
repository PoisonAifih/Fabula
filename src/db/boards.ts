import { db, newId } from './db'
import type {
  Board, BoardEdge, BoardEdgeStyle, BoardNode, EntityKind, ID,
} from './schema'

const now = () => Date.now()

export const PIN_COLORS = ['#9e3b2a', '#3d5a73', '#5a7048', '#8a6f3e', '#6b4a62', '#222222']
export const YARN_COLORS = {
  red: '#b42318',
  blue: '#2f5d8a',
  green: '#3d6b45',
  black: '#2a2420',
} as const

export function randomTilt() {
  return Math.round(((Math.random() * 8) - 4) * 10) / 10
}

export async function createBoard(projectId: ID, name: string) {
  const t = now()
  const board: Board = {
    id: newId(),
    projectId,
    name: name.trim() || 'Untitled board',
    nodes: [],
    edges: [],
    createdAt: t,
    updatedAt: t,
  }
  await db.boards.add(board)
  return board
}

export function updateBoard(
  id: ID,
  changes: Partial<Omit<Board, 'id' | 'projectId' | 'createdAt'>>,
) {
  return db.boards.update(id, { ...changes, updatedAt: now() })
}

export function deleteBoard(id: ID) {
  const t = now()
  return db.boards.update(id, { deletedAt: t, updatedAt: t })
}

export function listBoards(projectId: ID) {
  return db.boards
    .where('projectId').equals(projectId)
    .filter((b) => !b.deletedAt)
    .sortBy('name')
}

export async function addNode(
  boardId: ID,
  input: {
    kind: EntityKind
    refId: ID
    x: number
    y: number
    w?: number
    h?: number
    rot?: number
    pinColor?: string
  },
) {
  return db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(boardId)
    if (!board || board.deletedAt) return null
    const existing = board.nodes.find((n) => n.kind === input.kind && n.refId === input.refId)
    if (existing) return existing
    const node: BoardNode = {
      id: newId(),
      kind: input.kind,
      refId: input.refId,
      x: input.x,
      y: input.y,
      w: input.w,
      h: input.h,
      rot: input.rot ?? randomTilt(),
      pinColor: input.pinColor ?? PIN_COLORS[Math.floor(Math.random() * PIN_COLORS.length)],
    }
    await updateBoard(boardId, { nodes: [...board.nodes, node] })
    return node
  })
}

export async function connectNodes(
  boardId: ID,
  from: ID,
  to: ID,
  opts: { label?: string; color?: string; style?: BoardEdgeStyle } = {},
) {
  return db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(boardId)
    if (!board || board.deletedAt) return null
    if (from === to) return null
    if (!board.nodes.some((n) => n.id === from) || !board.nodes.some((n) => n.id === to)) return null
    const existing = board.edges.find((e) =>
      (e.from === from && e.to === to) || (e.from === to && e.to === from),
    )
    if (existing) return existing
    const edge: BoardEdge = {
      id: newId(),
      from,
      to,
      label: opts.label,
      color: opts.color ?? YARN_COLORS.red,
      style: opts.style ?? 'string',
    }
    await updateBoard(boardId, { edges: [...board.edges, edge] })
    return edge
  })
}

export async function removeNode(boardId: ID, nodeId: ID) {
  return removeNodes(boardId, [nodeId])
}

export async function removeNodes(boardId: ID, ids: ID[]) {
  return db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(boardId)
    if (!board || board.deletedAt) return 0
    const drop = new Set(ids)
    if (drop.size === 0) return 0
    const nodes = board.nodes.filter((n) => !drop.has(n.id))
    const edges = board.edges.filter((e) => !drop.has(e.from) && !drop.has(e.to))
    await updateBoard(boardId, { nodes, edges })
    return board.nodes.length - nodes.length
  })
}

export async function moveNodes(
  boardId: ID,
  positions: { id: ID; x: number; y: number }[],
) {
  return db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(boardId)
    if (!board || board.deletedAt) return 0
    if (positions.length === 0) return 0
    const byId = new Map(positions.map((p) => [p.id, p]))
    let changed = 0
    const nodes = board.nodes.map((n) => {
      const p = byId.get(n.id)
      if (!p) return n
      if (n.x === p.x && n.y === p.y) return n
      changed++
      return { ...n, x: p.x, y: p.y }
    })
    if (changed) await updateBoard(boardId, { nodes })
    return changed
  })
}

export async function removeEdge(boardId: ID, edgeId: ID) {
  return db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(boardId)
    if (!board || board.deletedAt) return 0
    const edges = board.edges.filter((e) => e.id !== edgeId)
    if (edges.length === board.edges.length) return 0
    await updateBoard(boardId, { edges })
    return 1
  })
}

export async function updateBoardNode(
  boardId: ID,
  nodeId: ID,
  patch: Partial<Omit<BoardNode, 'id' | 'kind' | 'refId'>>,
) {
  return db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(boardId)
    if (!board || board.deletedAt) return 0
    if (!board.nodes.some((n) => n.id === nodeId)) return 0
    const nodes = board.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n))
    await updateBoard(boardId, { nodes })
    return 1
  })
}

export async function updateBoardEdge(
  boardId: ID,
  edgeId: ID,
  patch: Partial<Omit<BoardEdge, 'id' | 'from' | 'to'>>,
) {
  return db.transaction('rw', db.boards, async () => {
    const board = await db.boards.get(boardId)
    if (!board || board.deletedAt) return 0
    if (!board.edges.some((e) => e.id === edgeId)) return 0
    const edges = board.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e))
    await updateBoard(boardId, { edges })
    return 1
  })
}

/** Drop every board pin that points at this ref (and its strings). */
export async function removeRefFromAllBoards(projectId: ID, refId: ID) {
  const boards = await listBoards(projectId)
  await Promise.all(boards.map((b) => db.transaction('rw', db.boards, async () => {
    const live = await db.boards.get(b.id)
    if (!live || live.deletedAt) return
    const drop = new Set(live.nodes.filter((n) => n.refId === refId).map((n) => n.id))
    if (drop.size === 0) return
    await updateBoard(live.id, {
      nodes: live.nodes.filter((n) => !drop.has(n.id)),
      edges: live.edges.filter((e) => !drop.has(e.from) && !drop.has(e.to)),
    })
  })))
}
