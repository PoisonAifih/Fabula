const HONORIFICS = /^(mr|mrs|ms|miss|dr|prof|professor|lord|lady|sir|dame|master|mistress)\b\.?\s*/i
const TRAILING_PUNCT = /[.,;:!?'"”’]+$/g
const MULTI_SPACE = /\s+/g

export function stripHonorific(name: string): string {
  let s = name.trim().replace(TRAILING_PUNCT, '').replace(MULTI_SPACE, ' ')
  s = s.replace(HONORIFICS, '').trim()
  return s
}

/** Lowercase, strip honorifics/punctuation for matching. */
export function normalizeName(name: string): string {
  return stripHonorific(name).toLowerCase().replace(TRAILING_PUNCT, '').replace(MULTI_SPACE, ' ').trim()
}

export function nameTokens(name: string): string[] {
  return normalizeName(name).split(' ').filter(Boolean)
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  const m = a.length
  const n = b.length
  const prev = new Array<number>(n + 1)
  const cur = new Array<number>(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    cur[0] = i
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= n; j++) prev[j] = cur[j]
  }
  return prev[n]
}

export function fuzzyNameEqual(a: string, b: string): boolean {
  const na = normalizeName(a)
  const nb = normalizeName(b)
  if (!na || !nb) return false
  if (na === nb) return true
  const minLen = Math.min(na.length, nb.length)
  if (minLen < 6) return false
  return editDistance(na, nb) <= 2
}

/** Forms of the same person within / across chunks. */
export function namesReferToSame(a: string, b: string, aliasesA: string[] = [], aliasesB: string[] = []): boolean {
  const allA = [a, ...aliasesA]
  const allB = [b, ...aliasesB]
  for (const x of allA) {
    for (const y of allB) {
      if (normalizeName(x) === normalizeName(y)) return true
      if (fuzzyNameEqual(x, y)) return true
    }
  }
  // surname + first name overlap (Harry Potter ↔ Potter, Harry ↔ Harry Potter)
  const ta = nameTokens(a)
  const tb = nameTokens(b)
  if (ta.length && tb.length) {
    const setA = new Set(ta)
    const setB = new Set(tb)
    const shared = ta.filter((t) => setB.has(t))
    if (shared.length >= 1) {
      const longer = ta.length >= tb.length ? ta : tb
      const shorter = ta.length >= tb.length ? tb : ta
      if (shorter.length === 1 && longer.includes(shorter[0])) return true
      if (shorter.every((t) => longer.includes(t))) return true
      // same surname + shared first
      if (ta.length >= 2 && tb.length >= 2 && ta[ta.length - 1] === tb[tb.length - 1] && shared.length >= 2) {
        return true
      }
      if (ta[ta.length - 1] === tb[tb.length - 1] && setA.has(tb[0])) return true
      if (ta[ta.length - 1] === tb[tb.length - 1] && setB.has(ta[0])) return true
    }
  }
  // alias is subset of other full name
  for (const x of allA) {
    const tx = nameTokens(x)
    for (const y of allB) {
      const ty = nameTokens(y)
      if (tx.length === 1 && ty.includes(tx[0]) && ty.length >= 2) return true
      if (ty.length === 1 && tx.includes(ty[0]) && tx.length >= 2) return true
    }
  }
  return false
}

export function pickFullestName(names: string[]): string {
  let best = names[0] ?? ''
  for (const n of names) {
    if (stripHonorific(n).length > stripHonorific(best).length) best = n
  }
  return best
}

export function mergeAliasLists(primary: string, lists: string[][]): string[] {
  const normPrimary = normalizeName(primary)
  const out: string[] = []
  const seen = new Set<string>([normPrimary])
  for (const list of lists) {
    for (const a of list) {
      const n = normalizeName(a)
      if (!n || seen.has(n)) continue
      seen.add(n)
      out.push(a.trim())
    }
  }
  return out
}
