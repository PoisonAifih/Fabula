import assert from 'node:assert/strict'

type Store = Map<string, string>

function makeStorage(map: Store): Storage {
  return {
    get length() { return map.size },
    clear() { map.clear() },
    getItem(key: string) { return map.has(key) ? map.get(key)! : null },
    key(i: number) { return [...map.keys()][i] ?? null },
    removeItem(key: string) { map.delete(key) },
    setItem(key: string, value: string) { map.set(key, String(value)) },
  }
}

const sessionMap: Store = new Map()
const localMap: Store = new Map()

;(globalThis as { window?: unknown }).window = globalThis
;(globalThis as { sessionStorage: Storage }).sessionStorage = makeStorage(sessionMap)
;(globalThis as { localStorage: Storage }).localStorage = makeStorage(localMap)

let loginPrompted = false
;(globalThis as { google?: unknown }).google = {
  accounts: {
    oauth2: {
      initTokenClient() {
        return {
          requestAccessToken() {
            loginPrompted = true
          },
        }
      },
      revoke() { /* */ },
    },
  },
}

const auth = await import('../src/gdocs/auth.ts')
const api = await import('../src/gdocs/api.ts')

const {
  DOCS_SCOPE,
  __googleAuthTest,
  setGoogleApiKey,
  getGoogleApiKey,
} = auth

const {
  fetchGoogleDocument,
  GDocsApiError,
  PUBLIC_DOC_NOT_PUBLIC_MSG,
  PUBLIC_DOC_NO_KEY_MSG,
} = api

const SAMPLE_DOC = {
  title: 'Public Novel',
  tabs: [
    {
      tabProperties: { tabId: 't.1', title: 'Chapter 1', index: 0, nestingLevel: 0 },
      documentTab: {
        body: {
          content: [
            { paragraph: { elements: [{ textRun: { content: 'It was a bright cold day.\n' } }] } },
            { paragraph: { elements: [{ textRun: { content: 'The clocks struck thirteen.\n' } }] } },
          ],
        },
      },
    },
    {
      tabProperties: { tabId: 't.2', title: '!Notes', index: 1, nestingLevel: 0 },
      documentTab: {
        body: {
          content: [
            { paragraph: { elements: [{ textRun: { content: 'Keep the tone crisp.\n' } }] } },
          ],
        },
      },
    },
  ],
}

type CapturedCall = {
  url: string
  headers: Record<string, string>
}

const calls: CapturedCall[] = []
let nextStatus = 200
let nextBody: unknown = SAMPLE_DOC

;(globalThis as { fetch: typeof fetch }).fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  const headers: Record<string, string> = {}
  if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
    for (const [k, v] of Object.entries(init.headers)) {
      if (typeof v === 'string') headers[k.toLowerCase()] = v
    }
  }
  calls.push({ url, headers })
  return {
    ok: nextStatus >= 200 && nextStatus < 300,
    status: nextStatus,
    json: async () => nextBody,
  } as Response
}) as typeof fetch

// 1. Anonymous success (no token, API key set)
__googleAuthTest.resetMemory()
sessionMap.clear()
localMap.clear()
loginPrompted = false
setGoogleApiKey('AIzaTestPublicKey123')
assert.equal(getGoogleApiKey(), 'AIzaTestPublicKey123')

calls.length = 0
nextStatus = 200
nextBody = SAMPLE_DOC
const anonDoc = await fetchGoogleDocument('DOC_PUBLIC_1')
assert.equal(loginPrompted, false, 'anonymous fetch must not prompt for login')
assert.equal(calls.length, 1)
assert.equal(
  calls[0].url,
  'https://docs.googleapis.com/v1/documents/DOC_PUBLIC_1?includeTabsContent=true&key=AIzaTestPublicKey123',
)
assert.equal(calls[0].headers['authorization'], undefined)
assert.equal(anonDoc.title, 'Public Novel')
assert.equal(anonDoc.tabs.length, 2)
assert.equal(anonDoc.tabs[0].text, 'It was a bright cold day.\n\nThe clocks struck thirteen.')
assert.equal(anonDoc.tabs[1].defaultRole, 'notes')

// 2. 403 private doc (no token, API key set)
calls.length = 0
nextStatus = 403
await assert.rejects(
  () => fetchGoogleDocument('DOC_PRIVATE_1'),
  (err: unknown) => {
    assert.ok(err instanceof GDocsApiError)
    assert.equal(err.status, 403)
    assert.equal(err.code, 'not-public')
    assert.equal(err.message, PUBLIC_DOC_NOT_PUBLIC_MSG)
    return true
  },
)
assert.equal(loginPrompted, false, '403 private doc must not auto-prompt login')
assert.equal(calls.length, 1)

// 3. 404 doc (no token, API key set)
calls.length = 0
nextStatus = 404
await assert.rejects(
  () => fetchGoogleDocument('DOC_MISSING_1'),
  (err: unknown) => {
    assert.ok(err instanceof GDocsApiError)
    assert.equal(err.status, 404)
    assert.equal(err.code, 'not-public')
    assert.equal(err.message, PUBLIC_DOC_NOT_PUBLIC_MSG)
    return true
  },
)
assert.equal(loginPrompted, false)
assert.equal(calls.length, 1)

// 4. No API key configured (no token, no API key)
setGoogleApiKey('')
assert.equal(getGoogleApiKey(), '')
calls.length = 0
await assert.rejects(
  () => fetchGoogleDocument('DOC_NO_KEY'),
  (err: unknown) => {
    assert.ok(err instanceof GDocsApiError)
    assert.equal(err.code, 'no-api-key')
    assert.equal(err.message, PUBLIC_DOC_NO_KEY_MSG)
    assert.match(err.message, /\.docx\/\.txt/)
    assert.match(err.message, /Paste text/)
    return true
  },
)
assert.equal(calls.length, 0, 'should not fetch when neither token nor API key is set')
assert.equal(loginPrompted, false)

// 5. Token present (uses Bearer token, ignores API key, produces identical result)
setGoogleApiKey('AIzaTestPublicKey123')
__googleAuthTest.applyTokenForTest('live-bearer-token', Date.now() + 3600_000, [DOCS_SCOPE])
calls.length = 0
nextStatus = 200
nextBody = SAMPLE_DOC
const authedDoc = await fetchGoogleDocument('DOC_PUBLIC_1')
assert.equal(calls.length, 1)
assert.equal(
  calls[0].url,
  'https://docs.googleapis.com/v1/documents/DOC_PUBLIC_1?includeTabsContent=true',
)
assert.equal(calls[0].headers['authorization'], 'Bearer live-bearer-token')
assert.deepEqual(authedDoc, anonDoc, 'anonymous and signed-in imports must match identically')

__googleAuthTest.resetMemory()
console.log('gdocs-public-check: ok')
process.exit(0)
