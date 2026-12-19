import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import BackLink from '../../components/BackLink'
import {
  formatSyncPill, refreshOwner, signOutOwner, useDeviceFlow,
  useOwnerState, useSyncStatus,
} from '../../api/owner'
import { apiEnabled } from '../../api/config'
import { syncEngine } from '../../sync/engine'
import { inspectGoogleDriveSync } from '../../sync/gdriveProvider'
import {
  getLastBackupAt, getStorageProviderId, needsBackupWarning, setLastBackupAt,
  setStorageProviderId,
} from '../../sync/settings'
import {
  clearS3Credentials, emptyS3Credentials, getS3Credentials, setS3Credentials,
  type S3Credentials,
} from '../../sync/s3/credentials'
import { testS3Connection } from '../../sync/s3Provider'
import type { ProviderId } from '../../sync/provider'
import { db, updateProject } from '../../db/db'
import {
  BackupError, backupFilename, downloadBackup, exportAll, importBackup,
} from '../../lib/backup'
import {
  getLanguageToolConfig, isPublicLanguageToolUrl, PUBLIC_LT_BASE,
  setLanguageToolConfig, type LanguageToolConfig,
} from '../../editor/nlp/languagetool'
import {
  getGrammarSettings, patchGrammarSettings, RULE_DOCS,
  type EnglishVariant, type GrammarSettings, type RuleFamily,
} from '../../editor/nlp/settings'
import {
  connectGoogleDocs, disconnectGoogleDocs, DRIVE_APPDATA_SCOPE, DRIVE_FILE_SCOPE,
  ensureAppDataToken, getGoogleClientId, getGoogleRemembered, googleNeedsReconnect,
  grantedGoogleScopes, isGoogleConnected, isGoogleSessionKnown, isTauriShell,
  setGoogleClientId, subscribeGoogleAuth,
} from '../../gdocs/auth'
import { useTheme } from '../../theme/useTheme'
import './settings.css'

export default function SettingsScreen() {
  const owner = useOwnerState()
  const sync = useSyncStatus()
  const { theme, toggle } = useTheme()
  const device = useDeviceFlow()
  const [backupMsg, setBackupMsg] = useState<string | null>(null)
  const [firstSyncNote, setFirstSyncNote] = useState(() => {
    try {
      return localStorage.getItem('fabula.firstSyncNoteShown') !== '1'
    } catch {
      return true
    }
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const importMode = useRef<'merge' | 'copy'>('copy')

  const markNoteSeen = () => {
    try { localStorage.setItem('fabula.firstSyncNoteShown', '1') } catch { /* */ }
    setFirstSyncNote(false)
  }

  return (
    <main className="settings page">
      <header className="settings-head">
        <BackLink />
        <h1>Settings</h1>
      </header>

      <StorageSyncSettings />

      {apiEnabled() && (
        <section className="settings-section">
          <h2 className="section-label"><em>01b</em> Owner server</h2>
          {owner.status === 'loading' && <p className="hand">Checking sign-in…</p>}
          {owner.status === 'error' && (
            <p className="settings-err">
              {owner.message}{' '}
              <button type="button" className="btn" onClick={() => void refreshOwner()}>Retry</button>
            </p>
          )}
          {owner.status === 'signed_in' && (
            <div className="settings-stack">
              <p>Signed in as <strong>{owner.login}</strong></p>
              <p className="hand">{formatSyncPill(owner, sync) || 'Ready to sync'}</p>
              {firstSyncNote && (
                <p className="settings-note">
                  First sign-in on this device uploads your local stories; conflicts keep the newest edit.
                  <button type="button" className="btn" onClick={markNoteSeen}>Got it</button>
                </p>
              )}
              <div className="settings-row">
                <button type="button" className="btn" onClick={() => void syncEngine.syncNow()}>
                  Sync now
                </button>
                <button type="button" className="btn" onClick={signOutOwner}>Sign out</button>
              </div>
            </div>
          )}
          {(owner.status === 'signed_out' || owner.status === 'error') && (
            <div className="settings-stack">
              {device.state.phase === 'idle' || device.state.phase === 'done' ? (
                <button type="button" className="btn primary" onClick={() => void device.start()}>
                  Sign in as owner (GitHub)
                </button>
              ) : null}
              {device.state.phase === 'starting' && <p className="hand">Starting device sign-in…</p>}
              {device.state.phase === 'pending' && (() => {
                const started = device.state.started
                return (
                  <div className="device-flow">
                    <p className="device-code">{started.user_code}</p>
                    <div className="settings-row">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          void navigator.clipboard?.writeText(started.user_code)
                        }}
                      >
                        Copy
                      </button>
                      <a
                        className="btn"
                        href={started.verification_uri}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open GitHub
                      </a>
                      <button type="button" className="btn" onClick={device.cancel}>Cancel</button>
                    </div>
                    <p className="hand">Enter this code on GitHub, then wait here.</p>
                  </div>
                )
              })()}
              {device.state.phase === 'denied' && (
                <p className="settings-err">
                  This Fabula server is private to its owner.
                  <button type="button" className="btn" onClick={device.cancel}>OK</button>
                </p>
              )}
              {device.state.phase === 'error' && (
                <p className="settings-err">
                  {device.state.message}
                  <button type="button" className="btn" onClick={device.cancel}>OK</button>
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <GoogleDocsSettings />
      <GoogleDriveSettings />
      <GrammarSettingsPanel />

      <section className="settings-section">
        <h2 className="section-label"><em>05</em> Backup</h2>
        <div className="settings-row">
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                const data = await exportAll()
                downloadBackup(data, backupFilename('fabula-library', data.exportedAt))
                setLastBackupAt(Date.now())
                setBackupMsg(null)
              } catch (e) {
                setBackupMsg(e instanceof BackupError ? e.message : 'Export failed.')
              }
            }}
          >
            Export all
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => { importMode.current = 'merge'; fileRef.current?.click() }}
          >
            Import file… (Merge)
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => { importMode.current = 'copy'; fileRef.current?.click() }}
          >
            Import as copy…
          </button>
        </div>
        {backupMsg && <p className="settings-note">{backupMsg}</p>}
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            try {
              if (file.size > 50 * 1024 * 1024) throw new BackupError('File is larger than 50MB.')
              const result = await importBackup(await file.text(), importMode.current)
              setBackupMsg(`Imported ${result.projects} stories, ${result.rows} rows (${importMode.current}).`)
            } catch (err) {
              setBackupMsg(err instanceof BackupError ? err.message : 'Import failed.')
            }
          }}
        />
      </section>

      <section className="settings-section">
        <h2 className="section-label"><em>06</em> Appearance</h2>
        <button type="button" className="btn" onClick={toggle}>
          {theme === 'dark' ? 'Switch to parchment theme' : 'Switch to leather theme'}
        </button>
      </section>
    </main>
  )
}

function GrammarSettingsPanel() {
  const projects = useLiveQuery(
    () => db.projects.filter((p) => !p.deletedAt).toArray(),
    [],
    [],
  )
  const [gs, setGs] = useState<GrammarSettings>(() => getGrammarSettings())
  const [projectId, setProjectId] = useState('')
  const project = projects.find((p) => p.id === projectId) ?? null
  const words = project?.dictionary ?? []

  const save = (next: GrammarSettings) => {
    setGs(next)
    patchGrammarSettings(next)
  }

  return (
    <section className="settings-section">
      <h2 className="section-label"><em>04</em> Grammar</h2>
      <p className="settings-note">
        Local offline engine (spelling + rule-based grammar). Runs in a background worker.
      </p>
      <label className="field">
        <span>English variant</span>
        <select
          value={gs.variant}
          onChange={(e) => save({ ...gs, variant: e.target.value as EnglishVariant })}
        >
          <option value="en-US">English (US)</option>
          <option value="en-GB">English (UK)</option>
        </select>
      </label>
      <label className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={gs.checkDialogue}
          onChange={(e) => save({ ...gs, checkDialogue: e.target.checked })}
        />
        <span>Check dialogue too (grammar/style inside quotes; spelling always runs)</span>
      </label>
      <label className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={gs.browserSpellcheck}
          onChange={(e) => save({ ...gs, browserSpellcheck: e.target.checked })}
        />
        <span>Use browser spellcheck too (red underlines; often flags invented names)</span>
      </label>

      <h3 className="hand" style={{ marginTop: 16 }}>Rules</h3>
      <div className="settings-stack">
        {RULE_DOCS.map((r) => (
          <label key={r.id} className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              checked={gs.rules[r.id]}
              onChange={(e) => {
                const rules = { ...gs.rules, [r.id]: e.target.checked } as Record<RuleFamily, boolean>
                save({ ...gs, rules })
              }}
            />
            <span>
              <strong>{r.label}</strong>
              {' — '}
              {r.why}
            </span>
          </label>
        ))}
      </div>

      <h3 className="hand" style={{ marginTop: 16 }}>Story dictionary</h3>
      <label className="field">
        <span>Story</span>
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">— pick —</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.title || 'Untitled'}</option>
          ))}
        </select>
      </label>
      {project && (
        <ul className="settings-stack" style={{ listStyle: 'none', padding: 0 }}>
          {words.length === 0 && <li className="hand">No custom words yet. Add them from spelling cards in the Editor.</li>}
          {words.map((w) => (
            <li key={w} className="settings-row" style={{ justifyContent: 'space-between' }}>
              <span>{w}</span>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void updateProject(project.id, {
                    dictionary: words.filter((x) => x !== w),
                  })
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <LanguageToolAdvanced />
    </section>
  )
}

function LanguageToolAdvanced() {
  const [open, setOpen] = useState(false)
  const [cfg, setCfg] = useState<LanguageToolConfig>(() => getLanguageToolConfig())
  const [urlDraft, setUrlDraft] = useState(() => getLanguageToolConfig().url)
  const [publicWarn, setPublicWarn] = useState(false)
  const [publicOk, setPublicOk] = useState(false)

  const saveCfg = (next: LanguageToolConfig) => {
    setLanguageToolConfig(next)
    setCfg(next)
    setUrlDraft(next.url)
  }

  const applyUrl = (raw: string) => {
    const url = raw.trim()
    if (!url) {
      saveCfg({ url: '', publicConfirmed: false })
      setPublicWarn(false)
      setPublicOk(false)
      return
    }
    if (isPublicLanguageToolUrl(url) && !cfg.publicConfirmed && !publicOk) {
      setPublicWarn(true)
      setUrlDraft(url)
      return
    }
    saveCfg({
      url,
      publicConfirmed: isPublicLanguageToolUrl(url)
        ? (cfg.publicConfirmed || publicOk)
        : false,
    })
    setPublicWarn(false)
  }

  return (
    <div style={{ marginTop: 20 }}>
      <button type="button" className="btn" onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide advanced' : 'Advanced'}
      </button>
      {open && (
        <div className="settings-stack" style={{ marginTop: 12 }}>
          <p className="settings-note">
            Optional LanguageTool server. Empty by default — local checks only, no network.
            Fabula does not host a LanguageTool server. Self-host locally, for example:
            {' '}
            <code>docker run -d -p 127.0.0.1:8010:8010 erikvl87/languagetool</code>
            {' '}
            (enable CORS with <code>--allow-origin &apos;*&apos;</code> if the browser blocks requests),
            then set the URL to <code>http://127.0.0.1:8010</code>. Or use the public service with
            an explicit confirmation below.
          </p>
          <label className="field">
            <span>LanguageTool server URL</span>
            <input
              value={urlDraft}
              placeholder="http://127.0.0.1:8010"
              onChange={(e) => setUrlDraft(e.target.value)}
              onBlur={() => applyUrl(urlDraft)}
            />
          </label>
          <div className="settings-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setPublicWarn(true)
                setPublicOk(false)
                setUrlDraft(PUBLIC_LT_BASE)
              }}
            >
              Use the public LanguageTool service
            </button>
            {cfg.url && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  saveCfg({ url: '', publicConfirmed: false })
                  setPublicWarn(false)
                  setPublicOk(false)
                }}
              >
                Clear
              </button>
            )}
          </div>
          {publicWarn && (
            <div className="settings-stack" style={{
              padding: 12,
              border: '1px solid color-mix(in srgb, var(--accent) 45%, transparent)',
              background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
            }}
            >
              <p className="settings-note" style={{ margin: 0 }}>
                Your text is sent to languagetool.org. Free tier has rate limits.
                Don&apos;t use this for unpublished work you want to keep private.
              </p>
              <label className="settings-note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  checked={publicOk}
                  onChange={(e) => setPublicOk(e.target.checked)}
                />
                <span>I understand and want to use the public service on this device</span>
              </label>
              <button
                type="button"
                className="btn primary"
                disabled={!publicOk}
                onClick={() => {
                  saveCfg({ url: PUBLIC_LT_BASE, publicConfirmed: true })
                  setPublicWarn(false)
                }}
              >
                Enable public LanguageTool
              </button>
            </div>
          )}
          {cfg.url && (
            <p className="hand" style={{ margin: 0, fontSize: '0.85rem' }}>
              Active: {cfg.url}
              {isPublicLanguageToolUrl(cfg.url) ? ' (public, confirmed on this device)' : ''}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function StorageSyncSettings() {
  const sync = useSyncStatus()
  const [provider, setProvider] = useState<ProviderId>(() => getStorageProviderId())
  const [s3, setS3] = useState<S3Credentials>(() => getS3Credentials())
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [authTick, setAuthTick] = useState(0)
  const [backupWarn] = useState(() => needsBackupWarning())
  const [driveCheck, setDriveCheck] = useState<string | null>(null)
  const lastBackup = getLastBackupAt()

  useEffect(() => subscribeGoogleAuth(() => setAuthTick((n) => n + 1)), [])
  void authTick

  const select = (id: ProviderId) => {
    setStorageProviderId(id)
    setProvider(id)
    syncEngine.startForProvider()
  }

  const corsSnippet = `[
  {
    "AllowedOrigins": [
      "https://YOUR_PAGES_DOMAIN",
      "http://localhost:5173",
      "tauri://localhost"
    ],
    "AllowedMethods": ["GET", "PUT", "DELETE", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"]
  }
]`

  return (
    <section className="settings-section">
      <h2 className="section-label"><em>01</em> Storage & sync</h2>
      <p className="settings-note">
        Dexie stays the working copy on this device. Sync runs in the background.
        Stored in your own Drive/bucket, readable by you — not encrypted in v1.
      </p>
      {backupWarn && (
        <p className="settings-err">
          This library has not synced or exported a backup in over 7 days.
          {lastBackup ? ` Last backup: ${new Date(lastBackup).toLocaleString()}.` : ''}
        </p>
      )}
      <div className="settings-stack">
        {([
          ['local', 'Local only'],
          ['gdrive', 'Google Drive'],
          ['s3', 'My own bucket'],
          ...(apiEnabled() ? [['owner', 'Owner server']] as const : []),
        ] as const).map(([id, label]) => (
          <label key={id} className="settings-note" style={{ display: 'flex', gap: 8 }}>
            <input
              type="radio"
              name="storage-provider"
              checked={provider === id}
              onChange={() => select(id)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <p className="hand settings-note">
        {sync.kind === 'syncing' && (sync.detail || 'Syncing…')}
        {sync.kind === 'idle' && (
          sync.detail
            ? `${sync.detail}${sync.lastAt ? ` · Last synced ${new Date(sync.lastAt).toLocaleString()}` : ''}`
            : (sync.lastAt
              ? `Last synced ${new Date(sync.lastAt).toLocaleString()}`
              : 'All changes synced (or local only)')
        )}
        {sync.kind === 'offline' && 'Offline — changes saved locally'}
        {sync.kind === 'needs-sign-in' && 'Sign in to keep syncing'}
        {sync.kind === 'error' && `Sync error: ${sync.message}`}
      </p>
      <div className="settings-row">
        <button type="button" className="btn" disabled={busy || provider === 'local'} onClick={() => void syncEngine.syncNow()}>
          Sync now
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              const data = await exportAll()
              downloadBackup(data, backupFilename('fabula-library', data.exportedAt))
              setLastBackupAt(Date.now())
              setMsg('Backup downloaded.')
            } catch (e) {
              setMsg(e instanceof BackupError ? e.message : 'Backup failed.')
            }
          }}
        >
          Download a full backup (.json)
        </button>
      </div>

      {provider === 'gdrive' && (
        <div className="settings-stack" style={{ marginTop: 8 }}>
          <p className="settings-note">
            Default: hidden app folder (<code>drive.appdata</code>). No full Drive access.
          </p>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void ensureAppDataToken({ interactive: true })
                .then(() => {
                  setMsg('Google Drive sync connected.')
                  syncEngine.startForProvider()
                })
                .catch((e) => setMsg(e instanceof Error ? e.message : 'Connect failed'))
                .finally(() => setBusy(false))
            }}
          >
            {googleNeedsReconnect() && grantedGoogleScopes().includes(DRIVE_APPDATA_SCOPE)
              ? (busy ? 'Reconnecting…' : 'Reconnect Google Drive sync')
              : (busy ? 'Connecting…' : 'Connect Google Drive sync')}
          </button>
          {isGoogleConnected() && grantedGoogleScopes().includes(DRIVE_APPDATA_SCOPE) && (
            <p className="hand">
              Google Drive: connected
              {getGoogleRemembered()?.loginHint ? ` as ${getGoogleRemembered()!.loginHint}` : ''}
            </p>
          )}
          {googleNeedsReconnect() && grantedGoogleScopes().includes(DRIVE_APPDATA_SCOPE) && (
            <p className="hand">Connected (reconnect needed)</p>
          )}
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void inspectGoogleDriveSync()
                .then((r) => setDriveCheck(r.text))
                .catch((e) => setDriveCheck(e instanceof Error ? e.message : 'Check failed'))
                .finally(() => setBusy(false))
            }}
          >
            Check what's on Drive
          </button>
          {driveCheck && (
            <pre className="settings-drive-check">{driveCheck}</pre>
          )}
        </div>
      )}

      {provider === 's3' && (
        <div className="settings-stack" style={{ marginTop: 8 }}>
          <p className="settings-note">
            <strong>Only if you know what this is.</strong> Works with R2 / B2 / MinIO / AWS.
            Keys stay in this browser profile only — never synced to Fabula servers.
            Anyone with this profile can read the keys; use a key scoped to ONE bucket/prefix.
          </p>
          {(['endpoint', 'region', 'bucket', 'prefix', 'accessKeyId', 'secretAccessKey'] as const).map((field) => (
            <label key={field} className="field">
              <span>{field}</span>
              <input
                type={field === 'secretAccessKey' ? 'password' : 'text'}
                value={s3[field]}
                onChange={(e) => {
                  const next = { ...s3, [field]: e.target.value }
                  setS3(next)
                  setS3Credentials(next)
                }}
              />
            </label>
          ))}
          <pre className="settings-note" style={{ whiteSpace: 'pre-wrap', fontSize: '0.75rem' }}>{corsSnippet}</pre>
          <div className="settings-row">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setS3Credentials(s3)
                setBusy(true)
                void testS3Connection(s3)
                  .then(() => {
                    setMsg('Bucket probe ok.')
                    syncEngine.startForProvider()
                  })
                  .catch((e) => setMsg(e instanceof Error ? e.message : 'Test failed'))
                  .finally(() => setBusy(false))
              }}
            >
              Test connection
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                clearS3Credentials()
                setS3(emptyS3Credentials())
                setMsg('Cleared bucket keys on this device.')
              }}
            >
              Clear keys
            </button>
          </div>
        </div>
      )}
      {msg && <p className="settings-note">{msg}</p>}
    </section>
  )
}

function GoogleDocsSettings() {
  const [clientId, setClientIdState] = useState(() => getGoogleClientId())
  const [live, setLive] = useState(() => isGoogleConnected())
  const [known, setKnown] = useState(() => isGoogleSessionKnown())
  const [needsReconnect, setNeedsReconnect] = useState(() => googleNeedsReconnect())
  const [hint, setHint] = useState(() => getGoogleRemembered()?.loginHint)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const envId = typeof import.meta.env.VITE_GOOGLE_CLIENT_ID === 'string'
    && !!import.meta.env.VITE_GOOGLE_CLIENT_ID.trim()

  useEffect(() => subscribeGoogleAuth(() => {
    setLive(isGoogleConnected())
    setKnown(isGoogleSessionKnown())
    setNeedsReconnect(googleNeedsReconnect())
    setHint(getGoogleRemembered()?.loginHint)
  }), [])

  const statusLabel = live
    ? `Connected${hint ? ` as ${hint}` : ''} · documents.readonly`
    : needsReconnect
      ? `Connected (reconnect needed)${hint ? ` · ${hint}` : ''}`
      : 'Not connected'

  return (
    <section className="settings-section">
      <h2 className="section-label"><em>02</em> Google Docs</h2>
      {!clientId && (
        <div className="settings-stack">
          <p className="settings-note">
            Create an OAuth client of type Web in Google Cloud, enable the Google Docs API,
            and add your Pages origin plus http://localhost:5173 as authorised JavaScript origins.
            Then paste the client ID below (or set VITE_GOOGLE_CLIENT_ID).
          </p>
        </div>
      )}
      <label className="field">
        <span>Google OAuth client ID{envId ? ' (env overrides localStorage)' : ''}</span>
        <input
          value={clientId}
          placeholder="….apps.googleusercontent.com"
          onChange={(e) => setClientIdState(e.target.value)}
          onBlur={() => setGoogleClientId(clientId)}
          disabled={envId}
        />
      </label>
      <div className="settings-row">
        {live ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              disconnectGoogleDocs()
              setMsg('Disconnected.')
            }}
          >
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={busy || !clientId || isTauriShell()}
            onClick={() => {
              setGoogleClientId(clientId)
              setBusy(true)
              setMsg(null)
              void connectGoogleDocs({ interactive: true })
                .then(() => {
                  setMsg(needsReconnect || known ? 'Reconnected (read-only).' : 'Connected (read-only).')
                })
                .catch((e) => {
                  setMsg(e instanceof Error ? e.message : 'Connect failed.')
                })
                .finally(() => setBusy(false))
            }}
          >
            {busy
              ? (needsReconnect ? 'Reconnecting…' : 'Connecting…')
              : (needsReconnect ? 'Reconnect' : 'Connect')}
          </button>
        )}
        <span className="hand settings-note">{statusLabel}</span>
      </div>
      {isTauriShell() && (
        <p className="settings-note">
          Connect from the web version, or paste the text. The desktop shell cannot open the Google sign-in popup.
        </p>
      )}
      {msg && <p className="settings-note">{msg}</p>}
    </section>
  )
}

function GoogleDriveSettings() {
  const [scopes, setScopes] = useState(() => grantedGoogleScopes())
  const [live, setLive] = useState(() => isGoogleConnected())
  const [needsReconnect, setNeedsReconnect] = useState(() => googleNeedsReconnect())

  useEffect(() => subscribeGoogleAuth(() => {
    setScopes(grantedGoogleScopes())
    setLive(isGoogleConnected())
    setNeedsReconnect(googleNeedsReconnect())
  }), [])

  const hasFile = scopes.includes(DRIVE_FILE_SCOPE)

  return (
    <section className="settings-section">
      <h2 className="section-label"><em>03</em> Google Drive export</h2>
      <p className="settings-note">
        One-off chapter .txt download and “Save .txt to Drive” use the <code>drive.file</code> scope only
        (folders Fabula creates, or folders you pick). Pasted folder links only work for folders this app
        created or that you chose in the Google Picker — not arbitrary Drive URLs.
      </p>
      <p className="settings-note">
        Enable the <strong>Google Drive API</strong> in Google Cloud. Consent screen scopes:
        <code>drive.appdata</code> (sync) and <code>drive.file</code> (exports). Stored in your own Drive,
        readable by you — Fabula does not encrypt sync files in v1.
      </p>
      <p className="hand settings-note">
        {hasFile && live
          ? 'Drive export scope: drive.file'
          : hasFile && needsReconnect
            ? 'Drive export: Connected (reconnect needed)'
            : 'Drive export not connected yet (requested on first Save to Drive).'}
      </p>
    </section>
  )
}
