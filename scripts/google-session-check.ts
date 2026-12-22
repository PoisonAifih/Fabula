import assert from 'node:assert/strict'
import { friendlyGoogleError } from '../src/gdocs/friendlyError.ts'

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
let lastScope = ''
let lastHint: string | undefined
let shouldFail = false
let tokenSeq = 0

;(globalThis as { google?: unknown }).google = {
  accounts: {
    oauth2: {
      initTokenClient(cfg: {
        scope: string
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
            lastScope = cfg.scope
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
              scope: cfg.scope,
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
  googleNeedsSilentRefresh,
  googleSilentRefreshFailed,
  isGoogleConnected,
  isGoogleSessionKnown,
  pickGooglePrompt,
  trySilentGoogleRefresh,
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
  __googleAuthTest.resetMemory()
  __googleAuthTest.applyTokenForTest('fresh', Date.now() + 50 * 60_000, [DOCS_SCOPE])
  assert.equal(googleNeedsSilentRefresh(), false)
}

{
  __googleAuthTest.resetMemory()
  __googleAuthTest.applyTokenForTest('soon', Date.now() + 2 * 60_000, [DOCS_SCOPE])
  assert.equal(googleNeedsSilentRefresh(), true)
  lastPrompt = undefined
  const ok = await trySilentGoogleRefresh()
  assert.equal(ok, true)
  assert.equal(lastPrompt, '')
  assert.equal(googleSilentRefreshFailed(), false)
}

{
  __googleAuthTest.resetMemory()
  localMap.set(__googleAuthTest.REMEMBER_KEY, JSON.stringify({
    scopes: [DOCS_SCOPE],
    loginHint: 'writer@example.com',
    at: Date.now(),
  }))
  shouldFail = true
  lastPrompt = undefined
  const ok = await trySilentGoogleRefresh()
  shouldFail = false
  assert.equal(ok, false)
  assert.equal(lastPrompt, '')
  assert.equal(googleSilentRefreshFailed(), true)
}

{
  __googleAuthTest.resetMemory()
  __googleAuthTest.applyTokenForTest('keep-me', Date.now() + 2 * 60_000, [DOCS_SCOPE])
  shouldFail = true
  const ok = await trySilentGoogleRefresh()
  shouldFail = false
  assert.equal(ok, false)
  assert.equal(getGoogleAccessToken(), 'keep-me')
  assert.equal(googleSilentRefreshFailed(), true)
}

{
  const noId = friendlyGoogleError(new Error('Google sign-in is not available on this copy of Fabula yet.'))
  assert.match(noId.headline, /isn't available on this copy/)
  assert.equal(noId.action, 'backup')
  const popup = friendlyGoogleError(new Error('popup_failed_to_open'))
  assert.match(popup.headline, /blocked the Google window/)
  const reconnect = friendlyGoogleError(new Error('Silent re-auth failed.'))
  assert.match(reconnect.headline, /Log in again/)
  assert.equal(reconnect.actionLabel, 'Log in again')
  const drive = friendlyGoogleError(new Error('missing permission'))
  assert.match(drive.headline, /Drive did not allow/)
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
{
  const profile = { name: 'Test Writer', email: 'writer@example.com', picture: 'https://example.com/avatar' }
  const originalFetch = globalThis.fetch
  let request = ''
  globalThis.fetch = async (url, init) => {
    request = String(url)
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + getGoogleAccessToken())
    return Response.json({ ...profile, sub: 'ignored' })
  }
  const token = await auth.ensureAppDataToken({ interactive: true })
  assert.deepEqual(lastScope.split(' '), [auth.DRIVE_APPDATA_SCOPE, 'openid', 'email', 'profile'])
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(request, 'https://openidconnect.googleapis.com/v1/userinfo')
  assert.deepEqual(JSON.parse(localMap.get('fabula.google.profile')!), profile)
  assert.equal([...localMap.values()].some(value => value.includes(token)), false)
  disconnectGoogleDocs()
  assert.equal(auth.getGoogleProfile(), null)
  assert.equal(getGoogleRemembered(), null)
  assert.equal(__googleAuthTest.readSession(), null)
  globalThis.fetch = originalFetch
}

console.log('google-session-check: ok')
process.exit(0)
