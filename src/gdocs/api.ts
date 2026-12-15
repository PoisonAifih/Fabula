import { ensureGoogleToken, getGoogleAccessToken } from './auth'
import { documentTabToText } from './body'
import { flattenTabs, type FlatTab } from './tabs'

export type FetchedDoc = {
  title: string
  tabs: (FlatTab & { text: string })[]
}

export class GDocsApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'GDocsApiError'
  }
}

export function gdocsUserMessage(err: unknown): string {
  if (err instanceof GDocsApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Google Docs request failed.'
}

async function docsFetch(docId: string, token: string) {
  const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}?includeTabsContent=true`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 401) {
    throw new GDocsApiError(401, 'Google session expired. Reconnect in Settings.')
  }
  if (res.status === 403 || res.status === 404) {
    throw new GDocsApiError(
      res.status,
      "Fabula can't read this doc. Make sure your Google account has access.",
    )
  }
  if (!res.ok) {
    throw new GDocsApiError(res.status, `Google Docs API error (${res.status})`)
  }
  return res.json() as Promise<{
    title?: string
    tabs?: unknown[]
    body?: { content?: unknown[] }
  }>
}

export async function fetchGoogleDocument(
  docId: string,
  prevRoles?: { tabId: string; title: string; role: 'chapter' | 'notes' | 'ignore' }[],
): Promise<FetchedDoc> {
  const token = getGoogleAccessToken() ?? await ensureGoogleToken()
  const json = await docsFetch(docId, token)

  // Legacy docs without tabs: single body
  if (!json.tabs?.length && json.body) {
    return {
      title: json.title ?? 'Untitled',
      tabs: [{
        tabId: 't.0',
        title: json.title ?? 'Document',
        index: 0,
        nestingLevel: 0,
        defaultRole: 'chapter',
        isNew: true,
        text: documentTabToText({ body: json.body }),
      }],
    }
  }

  type ApiTab = {
    tabProperties?: { tabId?: string; title?: string; index?: number; nestingLevel?: number }
    childTabs?: ApiTab[]
    documentTab?: { body?: { content?: unknown[] } }
  }

  const flat = flattenTabs(json.tabs as ApiTab[], prevRoles)
  const textById = new Map<string, string>()
  const collect = (list: ApiTab[] | undefined) => {
    if (!list) return
    for (const tab of list) {
      const id = tab.tabProperties?.tabId
      if (id) textById.set(id, documentTabToText(tab.documentTab))
      collect(tab.childTabs)
    }
  }
  collect(json.tabs as ApiTab[])

  return {
    title: json.title ?? 'Untitled',
    tabs: flat.map((t) => ({
      ...t,
      text: textById.get(t.tabId) ?? '',
    })),
  }
}
