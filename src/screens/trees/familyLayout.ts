/**
 * Placement of a family chart, one row per generation.
 *
 * 1. People joined by marriage or partnership form one rigid "unit".
 * 2. Rows are ordered by walking the family: a set of children is laid down
 *    together (oldest first), relatives with no recorded parents stand beside
 *    the person they are linked to, then each unit's children and parents follow.
 * 3. Units slide sideways until children sit under the middle of their parents
 *    and parents over the middle of their children, without changing the order.
 *
 * Everything is decided by ids, dates and input order, so the result is stable.
 */
import type { ID } from '../../db/schema'

export type LayoutFamily = {
  /** One or two parents. */
  parents: ID[]
  /** Children in birth order. A child belongs to one family only. */
  kids: ID[]
}

export type LayoutInput = {
  /** Cards and line waypoints, in a stable order. */
  ids: ID[]
  gen: Map<ID, number>
  widthOf: (id: ID) => number
  couples: [ID, ID][]
  families: LayoutFamily[]
  /** Same-generation links (siblings) that keep two units side by side. */
  beside: [ID, ID][]
  gap: number
  coupleGap: number
}

type Unit = {
  ids: ID[]
  /** Centre of each member, measured from the unit's left edge. */
  off: number[]
  width: number
  row: number
  x: number
  block: number
}

/** Returns the centre x of every id. */
export function layoutFamily(input: LayoutInput): Map<ID, number> {
  const { ids, gen, families, gap } = input
  const units = buildUnits(input)
  const unitOf = new Map<ID, Unit>()
  for (const u of units) for (const id of u.ids) unitOf.set(id, u)

  const familyOfKid = new Map<ID, LayoutFamily>()
  for (const f of families) for (const k of f.kids) familyOfKid.set(k, f)
  const familiesOfParent = new Map<ID, LayoutFamily[]>()
  for (const f of families) {
    for (const p of f.parents) push(familiesOfParent, p, f)
  }

  const rows = orderRows(input, units, unitOf, familyOfKid, familiesOfParent)
  reduceCrossings(rows, families, unitOf)

  for (const row of rows) {
    let x = 0
    for (const u of row) {
      u.x = x
      x += u.width + gap
    }
  }

  const solve = () => {
    for (let round = 0; round < 8; round++) {
      for (let i = rows.length - 1; i >= 0; i--) settle(rows[i], 'up')
      for (const row of rows) tighten(row)
      for (const row of rows) settle(row, 'down')
    }
  }

  const centre = (id: ID) => {
    const u = unitOf.get(id)!
    return u.x + u.off[u.ids.indexOf(id)]
  }
  const anchor = (f: LayoutFamily) => mean(f.parents.map(centre))
  const middle = (f: LayoutFamily) => {
    const xs = f.kids.map(centre)
    return (Math.min(...xs) + Math.max(...xs)) / 2
  }
  /** How far a unit wants to move to line up with its children or parents. */
  const pull = (u: Unit, dir: 'up' | 'down') => {
    const deltas: number[] = []
    for (const id of u.ids) {
      if (dir === 'down') {
        const f = familyOfKid.get(id)
        if (f) deltas.push(anchor(f) - middle(f))
      } else {
        for (const f of familiesOfParent.get(id) ?? []) {
          if (f.kids.length) deltas.push(middle(f) - anchor(f))
        }
      }
    }
    return deltas.length ? mean(deltas) : null
  }

  function settle(row: Unit[], dir: 'up' | 'down') {
    const want: number[] = []
    const weight: number[] = []
    for (let i = 0; i < row.length; i++) {
      const u = row[i]
      const own = pull(u, dir) ?? pull(u, dir === 'up' ? 'down' : 'up')
      if (own != null) {
        want.push(u.x + own)
        weight.push(1)
        continue
      }
      // No parents and no children: stay beside the linked neighbour.
      const left = row[i - 1]
      const right = row[i + 1]
      if (left && left.block === u.block) want.push(left.x + left.width + gap)
      else if (right && right.block === u.block) want.push(right.x - u.width - gap)
      else want.push(u.x)
      weight.push(0.05)
    }
    spread(row, want, weight, gap)
  }

  /** Childless brothers and sisters close up to their siblings. */
  function tighten(row: Unit[]) {
    const childless = (u: Unit) => u.ids.every((id) => !familiesOfParent.get(id)?.length)
    const sameParents = (a: Unit, b: Unit) => a.ids.some((i) => {
      const f = familyOfKid.get(i)
      return !!f && b.ids.some((j) => familyOfKid.get(j) === f)
    })
    for (let i = row.length - 2; i >= 0; i--) {
      const u = row[i]
      if (childless(u) && sameParents(u, row[i + 1])) u.x = row[i + 1].x - u.width - gap
    }
    for (let i = 1; i < row.length; i++) {
      const u = row[i]
      if (childless(u) && sameParents(u, row[i - 1])) u.x = row[i - 1].x + row[i - 1].width + gap
    }
  }

  solve()
  // Turn couples so each partner faces their own relatives, then settle again.
  if (orientUnits(units, input, centre, familyOfKid, anchor)) solve()

  const out = new Map<ID, number>()
  for (const id of ids) if (gen.has(id)) out.set(id, centre(id))
  return out
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

function mean(xs: number[]) {
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

/** Order-preserving least squares: pool neighbours that would collide. */
function spread(row: Unit[], want: number[], weight: number[], gap: number) {
  const lead: number[] = []
  let at = 0
  for (const u of row) {
    lead.push(at)
    at += u.width + gap
  }
  const pools: { sum: number; w: number; n: number }[] = []
  for (let i = 0; i < row.length; i++) {
    pools.push({ sum: (want[i] - lead[i]) * weight[i], w: weight[i], n: 1 })
    while (pools.length > 1) {
      const b = pools[pools.length - 1]
      const a = pools[pools.length - 2]
      if (a.sum / a.w < b.sum / b.w) break
      pools.pop()
      a.sum += b.sum
      a.w += b.w
      a.n += b.n
    }
  }
  let i = 0
  for (const p of pools) {
    for (let k = 0; k < p.n; k++, i++) row[i].x = p.sum / p.w + lead[i]
  }
}

function buildUnits({ ids, gen, couples, widthOf, coupleGap }: LayoutInput): Unit[] {
  const rank = new Map(ids.map((id, i) => [id, i]))
  const mates = new Map<ID, ID[]>()
  for (const [a, b] of couples) {
    if (a === b || gen.get(a) !== gen.get(b)) continue
    if (!mates.get(a)?.includes(b)) push(mates, a, b)
    if (!mates.get(b)?.includes(a)) push(mates, b, a)
  }
  for (const list of mates.values()) list.sort((a, b) => rank.get(a)! - rank.get(b)!)

  const seen = new Set<ID>()
  const units: Unit[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    const group: ID[] = [id]
    seen.add(id)
    for (let i = 0; i < group.length; i++) {
      for (const m of mates.get(group[i]) ?? []) {
        if (!seen.has(m)) {
          seen.add(m)
          group.push(m)
        }
      }
    }
    const chain = coupleChain(group, mates, rank)
    const off: number[] = []
    let x = 0
    for (const m of chain) {
      off.push(x + widthOf(m) / 2)
      x += widthOf(m) + coupleGap
    }
    units.push({ ids: chain, off, width: x - coupleGap, row: gen.get(id) ?? 0, x: 0, block: -1 })
  }
  return units
}

/** Put married people next to each other; someone married twice goes between. */
function coupleChain(group: ID[], mates: Map<ID, ID[]>, rank: Map<ID, number>): ID[] {
  if (group.length < 3) return [...group].sort((a, b) => rank.get(a)! - rank.get(b)!)
  const degree = (id: ID) => mates.get(id)?.length ?? 0
  const hub = [...group].sort((a, b) => degree(b) - degree(a) || rank.get(a)! - rank.get(b)!)[0]
  const chain: ID[] = [hub]
  const used = new Set<ID>([hub])
  const grow = (from: ID, atStart: boolean) => {
    for (const m of mates.get(from) ?? []) {
      if (used.has(m)) continue
      used.add(m)
      if (atStart) chain.unshift(m)
      else chain.push(m)
      grow(m, atStart)
    }
  }
  let atStart = true
  for (const m of mates.get(hub) ?? []) {
    if (used.has(m)) continue
    used.add(m)
    if (atStart) chain.unshift(m)
    else chain.push(m)
    grow(m, atStart)
    atStart = !atStart
  }
  return chain
}

function orderRows(
  input: LayoutInput,
  units: Unit[],
  unitOf: Map<ID, Unit>,
  familyOfKid: Map<ID, LayoutFamily>,
  familiesOfParent: Map<ID, LayoutFamily[]>,
): Unit[][] {
  const links = new Map<ID, ID[]>()
  for (const [a, b] of input.beside) {
    if (input.gen.get(a) !== input.gen.get(b)) continue
    // Two people with recorded parents already have their own places.
    if (familyOfKid.has(a) && familyOfKid.has(b)) continue
    push(links, a, b)
    push(links, b, a)
  }

  const count = Math.max(0, ...units.map((u) => u.row)) + 1
  const rows: Unit[][] = Array.from({ length: count }, () => [])
  const placed = new Set<Unit>()
  let block = 0

  /** A unit and everyone who has to stand beside it, left to right. */
  const cluster = (seed: Unit, taken: Set<Unit>) => {
    const list = [seed]
    taken.add(seed)
    for (let i = 0; i < list.length; i++) {
      const u = list[i]
      u.ids.forEach((id, member) => {
        for (const other of links.get(id) ?? []) {
          const v = unitOf.get(other)!
          if (taken.has(v)) continue
          taken.add(v)
          if (u === seed && member === 0 && u.ids.length > 1) list.unshift(v)
          else list.push(v)
        }
      })
    }
    return list
  }

  const place = (group: Unit[]) => {
    const fresh: Unit[] = []
    const taken = new Set(placed)
    for (const seed of group) {
      if (taken.has(seed)) continue
      const list = cluster(seed, taken)
      for (const u of list) u.block = block
      block++
      fresh.push(...list)
    }
    for (const u of fresh) {
      placed.add(u)
      rows[u.row].push(u)
    }
    for (const u of fresh) {
      for (const id of u.ids) {
        for (const f of familiesOfParent.get(id) ?? []) place(f.kids.map((k) => unitOf.get(k)!))
      }
      for (const id of u.ids) {
        const f = familyOfKid.get(id)
        if (f) place(f.parents.map((p) => unitOf.get(p)!))
      }
    }
  }

  const rank = new Map(input.ids.map((id, i) => [id, i]))
  const first = (u: Unit) => Math.min(...u.ids.map((id) => rank.get(id)!))
  for (const u of [...units].sort((a, b) => a.row - b.row || first(a) - first(b))) place([u])
  return rows
}

/** Swap neighbouring branches when that untangles parent lines. Siblings keep their order. */
function reduceCrossings(rows: Unit[][], families: LayoutFamily[], unitOf: Map<ID, Unit>) {
  const above = new Map<Unit, Unit[]>()
  const below = new Map<Unit, Unit[]>()
  const parentsKey = new Map<Unit, Set<LayoutFamily>>()
  for (const f of families) {
    for (const k of f.kids) {
      const ku = unitOf.get(k)!
      if (!parentsKey.has(ku)) parentsKey.set(ku, new Set())
      parentsKey.get(ku)!.add(f)
      const pu = unitOf.get(f.parents[0])!
      push(above, ku, pu)
      push(below, pu, ku)
    }
  }
  for (let sweep = 0; sweep < 4; sweep++) {
    let changed = false
    for (const row of rows) {
      const index = new Map<Unit, number>()
      for (const r of rows) r.forEach((u, i) => index.set(u, i))
      const blocks: Unit[][] = []
      for (const u of row) {
        const last = blocks[blocks.length - 1]
        if (last && last[0].block === u.block) last.push(u)
        else blocks.push([u])
      }
      const crossings = (a: Unit[], b: Unit[], near: Map<Unit, Unit[]>) => {
        const left = a.flatMap((u) => near.get(u) ?? []).map((u) => index.get(u)!)
        const right = b.flatMap((u) => near.get(u) ?? []).map((u) => index.get(u)!)
        let n = 0
        for (const l of left) for (const r of right) if (l > r) n++
        return n
      }
      const shares = (a: Unit[], b: Unit[]) => a.some((u) => [...(parentsKey.get(u) ?? [])]
        .some((f) => b.some((v) => parentsKey.get(v)?.has(f))))
      for (let i = 0; i + 1 < blocks.length; i++) {
        const a = blocks[i]
        const b = blocks[i + 1]
        if (shares(a, b)) continue
        const now = crossings(a, b, above) + crossings(a, b, below)
        const swapped = crossings(b, a, above) + crossings(b, a, below)
        if (swapped < now) {
          blocks[i] = b
          blocks[i + 1] = a
          changed = true
        }
      }
      row.splice(0, row.length, ...blocks.flat())
    }
    if (!changed) break
  }
}

function orientUnits(
  units: Unit[],
  input: LayoutInput,
  centre: (id: ID) => number,
  familyOfKid: Map<ID, LayoutFamily>,
  anchor: (f: LayoutFamily) => number,
) {
  const linked = new Map<ID, ID[]>()
  for (const [a, b] of input.beside) {
    push(linked, a, b)
    push(linked, b, a)
  }
  let changed = false
  for (const u of units) {
    if (u.ids.length < 2) continue
    const mirrored = u.off.map((o) => u.width - o)
    const cost = (off: number[]) => u.ids.reduce((sum, id, i) => {
      const at = u.x + off[i]
      const f = familyOfKid.get(id)
      let c = f ? Math.abs(at - anchor(f)) : 0
      for (const other of linked.get(id) ?? []) c += Math.abs(at - centre(other))
      return sum + c
    }, 0)
    if (cost(mirrored) + 1 < cost(u.off)) {
      u.ids.reverse()
      u.off = mirrored.reverse()
      changed = true
    }
  }
  return changed
}
