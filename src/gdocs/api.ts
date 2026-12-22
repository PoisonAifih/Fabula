import { getGoogleAccessToken, getGoogleApiKey } from './auth'
import { documentTabToText } from './body'
import { flattenTabs, type FlatTab } from './tabs'

export type FetchedDoc = {
  title: string
  tabs: (FlatTab & { text: string })[]
}

export type GDocsErrorCode = 'unauthorized' | 'not-public' | 'no-api-key' | 'forbidden' | 'http'

export const PUBLIC_DOC_NOT_PUBLIC_MSG =
  "This document isn't public. Set sharing to 'Anyone with the link', or connect Google to open private documents."

export const PUBLIC_DOC_NO_KEY_MSG =
  `${PUBLIC_DOC_NOT_PUBLIC_MSG} Or download it as .docx/.txt and use Paste text.`

export class GDocsApiError extends Error {
  status: number
  code?: GDocsErrorCode
  constructor(status: number, message: string, code?: GDocsErrorCode) {
    super(message)
    this.status = status
    this.code = code
    this.name = 'GDocsApiError'
  }
}

export function gdocsUserMessage(err: unknown): string {
  if (err instanceof GDocsApiError) return err.message
  if (err instanceof Error) return err.message
  return 'Google Docs request failed.'
}

type RawDocResponse = {
  title?: string
  tabs?: unknown[]
  body?: { content?: unknown[] }
}

async function docsFetchWithToken(docId: string, token: string): Promise<RawDocResponse> {
  const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}?includeTabsContent=true`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 401) {
    throw new GDocsApiError(401, 'Google session expired. Log in again in Settings.', 'unauthorized')
  }
  if (res.status === 403 || res.status === 404) {
    throw new GDocsApiError(
      res.status,
      "Fabula can't read this doc. Make sure your Google account has access.",
      'forbidden',
    )
  }
  if (!res.ok) {
    throw new GDocsApiError(res.status, `Google Docs API error (${res.status})`, 'http')
  }
  return res.json() as Promise<RawDocResponse>
}

async function docsFetchWithApiKey(docId: string, apiKey: string): Promise<RawDocResponse> {
  const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}?includeTabsContent=true&key=${encodeURIComponent(apiKey)}`
  const res = await fetch(url)
  if (res.status === 403 || res.status === 404) {
    throw new GDocsApiError(res.status, PUBLIC_DOC_NOT_PUBLIC_MSG, 'not-public')
  }
  if (!res.ok) {
    throw new GDocsApiError(res.status, `Google Docs API error (${res.status})`, 'http')
  }
  return res.json() as Promise<RawDocResponse>
}

export async function fetchGoogleDocument(
  docId: string,
  prevRoles?: { tabId: string; title: string; role: 'chapter' | 'notes' | 'ignore' }[],
): Promise<FetchedDoc> {
  const token = getGoogleAccessToken()
  let json: RawDocResponse
  if (token) {
    json = await docsFetchWithToken(docId, token)
  } else {
    const apiKey = getGoogleApiKey()
    if (!apiKey) {
      throw new GDocsApiError(403, PUBLIC_DOC_NO_KEY_MSG, 'no-api-key')
    }
    json = await docsFetchWithApiKey(docId, apiKey)
  }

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
