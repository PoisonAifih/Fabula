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

let lastPrompt: string | undefined
let lastHint: string | undefined
let shouldFail = false
let tokenSeq = 0

;(globalThis as { google?: unknown }).google = {
  accounts: {
    oauth2: {
      initTokenClient(cfg: {
        callback: (resp: {
          access_token?: string
          expires_in?: number
          scope?: string
          error?: string
        }) => void
        hint?: string
      }) {
        return {
          requestAccessToken(override?: { prompt?: string; hint?: string }) {
            lastPrompt = override?.prompt
            lastHint = override?.hint ?? cfg.hint
            if (shouldFail) {
              cfg.callback({ error: 'access_denied' })
              return
            }
            tokenSeq += 1
            cfg.callback({
              access_token: `tok-${tokenSeq}`,
              expires_in: 3600,
              scope: 'https://www.googleapis.com/auth/documents.readonly',
            })
          },
        }
      },
      revoke() { /* */ },
    },
  },
}

const auth = await import('../src/gdocs/auth.ts')
const {
  DOCS_SCOPE,
  DRIVE_FILE_SCOPE,
  __googleAuthTest,
  connectGoogleDocs,
  disconnectGoogleDocs,
  getGoogleAccessToken,
  getGoogleRemembered,
  googleNeedsReconnect,
  isGoogleConnected,
  isGoogleSessionKnown,
  pickGooglePrompt,
} = auth

__googleAuthTest.resetMemory()
sessionMap.clear()
localMap.clear()
localMap.set('fabula.googleClientId', 'test-client.apps.googleusercontent.com')

{
  assert.equal(pickGooglePrompt([DOCS_SCOPE], false), '')
  assert.equal(pickGooglePrompt([DOCS_SCOPE], true), 'consent')
}

{
  await connectGoogleDocs({ interactive: true })
  assert.equal(lastPrompt, 'consent')
  assert.ok(getGoogleAccessToken()?.startsWith('tok-'))
  assert.equal(isGoogleConnected(), true)
  assert.equal(isGoogleSessionKnown(), true)
  assert.equal(googleNeedsReconnect(), false)

  const session = __googleAuthTest.readSession()
  assert.ok(session?.token)
  assert.ok(session!.expiry > Date.now())

  const remembered = getGoogleRemembered()
  assert.ok(remembered)
  assert.ok(remembered!.scopes.includes(DOCS_SCOPE))
}

{
  assert.equal(pickGooglePrompt([DOCS_SCOPE], true), '')
  assert.equal(pickGooglePrompt([DOCS_SCOPE, DRIVE_FILE_SCOPE], true), 'consent')
}

{
  const mem = __googleAuthTest.getMemory()
  __googleAuthTest.resetMemory()
  assert.equal(getGoogleAccessToken(), null)

  __googleAuthTest.restoreSessionFromStore()
  assert.equal(getGoogleAccessToken(), mem.accessToken)
  assert.equal(isGoogleConnected(), true)
}

{
  __googleAuthTest.resetMemory()
  __googleAuthTest.applyTokenForTest('old', Date.now() - 120_000, [DOCS_SCOPE])
  __googleAuthTest.writeSession()
  __googleAuthTest.resetMemory()
  __googleAuthTest.restoreSessionFromStore()
  assert.equal(getGoogleAccessToken(), null)
  assert.equal(__googleAuthTest.readSession(), null)
  assert.equal(isGoogleSessionKnown(), true)
  assert.equal(googleNeedsReconnect(), true)
}

{
  lastPrompt = undefined
  await connectGoogleDocs({ interactive: true })
  assert.equal(lastPrompt, '')
  assert.equal(isGoogleConnected(), true)
  assert.equal(googleNeedsReconnect(), false)
}

{
  localMap.set(__googleAuthTest.REMEMBER_KEY, JSON.stringify({
    scopes: [DOCS_SCOPE],
    loginHint: 'writer@example.com',
    at: Date.now(),
  }))
  lastHint = undefined
  await connectGoogleDocs({ interactive: true })
  assert.equal(lastHint, 'writer@example.com')
}

{
  disconnectGoogleDocs()
  assert.equal(getGoogleAccessToken(), null)
  assert.equal(__googleAuthTest.readSession(), null)
  assert.equal(getGoogleRemembered(), null)
  assert.equal(isGoogleSessionKnown(), false)
  assert.equal(googleNeedsReconnect(), false)
}

disconnectGoogleDocs()
console.log('google-session-check: ok')
process.exit(0)
