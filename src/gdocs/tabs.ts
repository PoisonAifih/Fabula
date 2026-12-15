export type GDocTabRole = 'chapter' | 'notes' | 'ignore'

export type FlatTab = {
  tabId: string
  title: string
  index: number
  nestingLevel: number
  /** Default role before user override. */
  defaultRole: GDocTabRole
  /** True if this tab was not in the previous project.googleDoc.tabs list. */
  isNew?: boolean
  /** Tab text when fetched with includeTabsContent. */
  text?: string
}

type ApiTab = {
  tabProperties?: {
    tabId?: string
    title?: string
    index?: number
    nestingLevel?: number
  }
  childTabs?: ApiTab[]
  documentTab?: {
    body?: { content?: unknown[] }
  }
}

export function defaultRoleForTab(title: string, nestingLevel: number): GDocTabRole {
  if (nestingLevel > 0) return 'notes'
  if (title.trimStart().startsWith('!')) return 'notes'
  return 'chapter'
}

/** Depth-first flatten of Docs API tabs[]. */
export function flattenTabs(
  tabs: ApiTab[] | undefined,
  prevRoles?: { tabId: string; title: string; role: GDocTabRole }[],
): FlatTab[] {
  const prev = new Map((prevRoles ?? []).map((t) => [t.tabId, t]))
  const out: FlatTab[] = []
  const walk = (list: ApiTab[] | undefined, depth = 0) => {
    if (!list) return
    for (const tab of list) {
      const props = tab.tabProperties ?? {}
      const tabId = props.tabId ?? ''
      if (!tabId) continue
      const title = props.title ?? 'Untitled'
      const nestingLevel = props.nestingLevel ?? depth
      const index = props.index ?? out.length
      out.push({
        tabId,
        title,
        index,
        nestingLevel,
        defaultRole: defaultRoleForTab(title, nestingLevel),
        isNew: prev.size > 0 ? !prev.has(tabId) : false,
      })
      walk(tab.childTabs, depth + 1)
    }
  }
  walk(tabs)
  return out
}

export function applyRememberedRoles(
  flat: FlatTab[],
  remembered?: { tabId: string; role: GDocTabRole }[],
): { tabId: string; title: string; role: GDocTabRole; nestingLevel: number; isNew?: boolean }[] {
  const map = new Map((remembered ?? []).map((t) => [t.tabId, t.role]))
  return flat.map((t) => ({
    tabId: t.tabId,
    title: t.title,
    nestingLevel: t.nestingLevel,
    isNew: t.isNew,
    role: map.get(t.tabId) ?? t.defaultRole,
  }))
}
