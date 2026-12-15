import type { EditorIssue } from '../db/schema'

export type ResolveResult = {
  remaining: EditorIssue[]
  fixedIds: string[]
}

export function resolveIssuesAgainstPlain(
  issues: EditorIssue[],
  plain: string,
  previouslyFixed: string[] = [],
): ResolveResult {
  const fixed = new Set(previouslyFixed)
  const remaining: EditorIssue[] = []
  for (const iss of issues) {
    if (fixed.has(iss.id)) continue
    if (!plain.includes(iss.quote)) {
      fixed.add(iss.id)
      continue
    }
    remaining.push(iss)
  }
  return { remaining, fixedIds: [...fixed] }
}