import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { applyDetectResults } from '../../cast/apply'
import {
  detectCharacters, gatherSourceBlocks, getCachedDetect,
  toReviewDefaults,
} from '../../cast/detect'
import { normalizeName } from '../../cast/names'
import type {
  DetectScope, MatchAction, ReviewRow,
} from '../../cast/types'
import { listChapters } from '../../db/chapters'
import { listCharacters } from '../../db/characters'
import { listEntitiesByKind } from '../../db/entities'
import type { ID, Project } from '../../db/schema'
import { refreshProjectFromGdoc } from '../../gdocs/sync'
import { ArrowLeft, Sparkles, X } from 'lucide-react'
import Button from '../../ui/Button'
import { Dialog } from '../../ui/Popup'
import { Input, Select } from '../../ui/Field'

type Step = 'setup' | 'results'

export default function DetectDrawer({
  project,
  onClose,
}: {
  project: Project
  onClose: () => void
}) {
  const chapters = useLiveQuery(() => listChapters(project.id), [project.id], [])
  const characters = useLiveQuery(() => listCharacters(project.id), [project.id], [])
  const notes = useLiveQuery(() => listEntitiesByKind(project.id, 'note'), [project.id], [])

  const [step, setStep] = useState<Step>('setup')
  const [scopeKind, setScopeKind] = useState<'all' | 'chapters' | 'one'>('all')
  const [pickedIds, setPickedIds] = useState<ID[]>([])
  const [oneId, setOneId] = useState<ID>('')
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [openEvidence, setOpenEvidence] = useState<Record<string, boolean>>({})
  const abortRef = useRef<AbortController | null>(null)

  const scope: DetectScope = useMemo(() => {
    if (scopeKind === 'one' && oneId) return { kind: 'one', chapterId: oneId }
    if (scopeKind === 'chapters') return { kind: 'chapters', chapterIds: pickedIds }
    return { kind: 'all' }
  }, [scopeKind, oneId, pickedIds])

  const { blocks, gdocStale } = useMemo(
    () => gatherSourceBlocks(chapters, notes, scope),
    [chapters, notes, scope],
  )

  useEffect(() => {
    const cached = getCachedDetect(project.id)
    if (cached) {
      setRows(toReviewDefaults(cached.candidates))
      setStep('results')
    }
  }, [project.id])

  const run = async () => {
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setError(null)
    setProgress(null)
    setToast(null)
    try {
      const result = await detectCharacters({
        projectId: project.id,
        chapters,
        notes,
        existing: characters,
        scope,
        signal: ctrl.signal,
        onProgress: setProgress,
      })
      setRows(toReviewDefaults(result.candidates))
      setStep('results')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Detection failed.')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const patchRow = (id: string, patch: Partial<ReviewRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const chosen = rows.filter((r) => r.selected)
  const ready = chosen.filter((r) => r.action !== 'skip').length
  const selectAll = (selected: boolean) => setRows((prev) => prev.map((r) => ({ ...r, selected })))
  const placeholders = (asPlaceholder: boolean) => {
    setRows((prev) => prev.map((r) => (r.selected ? { ...r, asPlaceholder } : r)))
  }

  const mergeInto = (fromId: string, intoId: string) => {
    if (!intoId || fromId === intoId) return
    setRows((prev) => {
      const from = prev.find((r) => r.id === fromId)
      const into = prev.find((r) => r.id === intoId)
      if (!from || !into) return prev
      const aliases = [...new Set([...into.aliases, ...from.aliases, from.name])]
        .filter((a) => normalizeName(a) !== normalizeName(into.name))
      const facts = [...into.facts]
      for (const f of from.facts) if (!facts.includes(f)) facts.push(f)
      const evidence = [...into.evidence]
      for (const e of from.evidence) {
        if (evidence.length >= 3) break
        if (!evidence.some((x) => x.quote === e.quote)) evidence.push(e)
      }
      return prev
        .filter((r) => r.id !== fromId)
        .map((r) => (r.id === intoId
          ? {
              ...r,
              aliases,
              facts,
              evidence,
              mentions: r.mentions + from.mentions,
              selected: r.selected || from.selected,
            }
          : r))
    })
  }

  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
      const summary = await applyDetectResults({
        project,
        rows,
        relations: [],
        existing: characters,
      })
      setToast(
        `Added ${summary.added} characters, updated ${summary.updated}, ${summary.relations} relations`,
      )
      setTimeout(onClose, 1200)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Apply failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog className="detect-drawer" label="Detect characters" onClose={onClose}>
      <header className="detect-head">
        <h2><Sparkles size={20} /> Detect from story</h2>
        <div className="detect-head-actions">
          <Button className="detect-close" onClick={onClose}>Close</Button>
        </div>
      </header>

      {step === 'setup' && (
        <div className="detect-body">
          <p className="hand" style={{ marginTop: 0 }}>
            Scan the story for people, then review before adding them to the roster.
          </p>

          <fieldset className="detect-scope">
            <legend>Scope</legend>
            <label>
              <input
                type="radio"
                name="scope"
                checked={scopeKind === 'all'}
                onChange={() => setScopeKind('all')}
              />
              Whole story
            </label>
            <label>
              <input
                type="radio"
                name="scope"
                checked={scopeKind === 'one'}
                onChange={() => setScopeKind('one')}
              />
              One chapter
            </label>
            {scopeKind === 'one' && (
              <Select aria-label="Chapter" value={oneId} onChange={(e) => setOneId(e.target.value)}>
                <option value="">— pick —</option>
                {chapters.map((c) => (
                  <option key={c.id} value={c.id}>{c.title || 'Untitled'}</option>
                ))}
              </Select>
            )}
            <label>
              <input
                type="radio"
                name="scope"
                checked={scopeKind === 'chapters'}
                onChange={() => setScopeKind('chapters')}
              />
              Selected chapters
            </label>
            {scopeKind === 'chapters' && (
              <ul className="detect-chapter-picks">
                {chapters.map((c) => (
                  <li key={c.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={pickedIds.includes(c.id)}
                        onChange={(e) => {
                          setPickedIds((prev) => e.target.checked
                            ? [...prev, c.id]
                            : prev.filter((id) => id !== c.id))
                        }}
                      />
                      {c.title || 'Untitled'}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>

          {gdocStale.length > 0 && (
            <p className="detect-warn">
              {gdocStale.length} Google Doc chapter{gdocStale.length === 1 ? '' : 's'} missing synced text.{' '}
              <Button
                disabled={busy || !project.googleDoc?.id}
                onClick={() => {
                  setBusy(true)
                  void refreshProjectFromGdoc(project)
                    .catch((e) => setError(e instanceof Error ? e.message : 'Refresh failed'))
                    .finally(() => setBusy(false))
                }}
              >
                Refresh from Google Docs first
              </Button>
            </p>
          )}

          <p className="detect-hint">
            Guesses names from how capitalised words are used. Nothing leaves this device.
          </p>

          <div className="detect-actions">
            <Button
              variant="primary"
              disabled={busy || !blocks.length || (scopeKind === 'one' && !oneId)
                || (scopeKind === 'chapters' && !pickedIds.length)}
              onClick={() => void run()}
            >
              {busy ? 'Running…' : 'Run'}
            </Button>
            {busy && (
              <Button onClick={() => abortRef.current?.abort()}>
                Cancel
              </Button>
            )}
            {progress && <span className="detect-hint">{progress}</span>}
          </div>
          {error && <p className="detect-err">{error}</p>}
        </div>
      )}

      {step === 'results' && (
        <div className="detect-body">
          <p className="detect-warn">
            A guess from how capitalised words are used, so some may be places or things.
          </p>
          <div className="detect-actions detect-bar">
            <Button onClick={() => setStep('setup')}><ArrowLeft size={16} /> Scope</Button>
            <Button
              variant="primary"
              disabled={busy || !ready}
              onClick={() => void apply()}
            >
              Apply{ready ? ` (${ready})` : ''}
            </Button>
            <Button disabled={busy} onClick={() => void run()}>
              Re-run
            </Button>
            {rows.length > 0 && (
              <>
                <Button disabled={busy || chosen.length === rows.length} onClick={() => selectAll(true)}>
                  Select all
                </Button>
                <Button disabled={busy || !chosen.length} onClick={() => selectAll(false)}>
                  Deselect all
                </Button>
                <Button
                  disabled={busy || !chosen.some((r) => !r.asPlaceholder)}
                  onClick={() => placeholders(true)}
                >
                  Selected → placeholders
                </Button>
                <Button
                  disabled={busy || !chosen.some((r) => r.asPlaceholder)}
                  onClick={() => placeholders(false)}
                >
                  Selected → full characters
                </Button>
                <span className="detect-hint" role="status">
                  {chosen.length} of {rows.length} selected
                </span>
              </>
            )}
          </div>
          {error && <p className="detect-err">{error}</p>}
          {toast && <p className="detect-toast">{toast}</p>}

          <div className="detect-cards">
            {rows.length === 0 && <p className="hand">No candidates.</p>}
            {rows.map((row) => (
              <article key={row.id} className={`detect-card${row.selected ? ' on' : ''}`}>
                <label className="detect-check">
                  <input
                    aria-label={`Include ${row.name}`}
                    type="checkbox"
                    checked={row.selected}
                    onChange={(e) => patchRow(row.id, { selected: e.target.checked })}
                  />
                </label>
                <div className="detect-card-main">
                  <div className="detect-card-top">
                    <Input
                      aria-label="Name"
                      className="detect-name"
                      value={row.name}
                      onChange={(e) => patchRow(row.id, { name: e.target.value })}
                    />
                    <span className={`detect-imp ${row.importance}`}>{row.importance}</span>
                    <span className="detect-status">
                      {row.matchKind === 'new' && 'New'}
                      {row.matchKind === 'exact' && `Matches ${row.matchName}`}
                      {row.matchKind === 'possible' && `Possible match ${row.matchName}?`}
                    </span>
                  </div>

                  <div className="detect-aliases">
                    {row.aliases.map((a) => (
                      <button
                        key={a}
                        type="button"
                        className="detect-chip"
                        title="Remove alias"
                        aria-label={`Remove alias ${a}`}
                        onClick={() => patchRow(row.id, {
                          aliases: row.aliases.filter((x) => x !== a),
                        })}
                      >
                        {a} <X size={14} />
                      </button>
                    ))}
                  </div>

                  {row.role && <p className="detect-role">{row.role}</p>}
                  <p className="detect-hint">
                    First seen: {row.firstChapterTitle} · {row.mentions} mention
                    {row.mentions === 1 ? '' : 's'}
                  </p>

                  {row.evidence.length > 0 && (
                    <div>
                      <Button
                        onClick={() => setOpenEvidence((o) => ({ ...o, [row.id]: !o[row.id] }))}
                      >
                        Evidence ({row.evidence.length})
                      </Button>
                      {openEvidence[row.id] && (
                        <ul className="detect-evidence">
                          {row.evidence.map((e) => (
                            <li key={e.quote + e.chapterId}>
                              “{e.quote}” — {e.chapterTitle}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {row.facts.length > 0 && (
                    <ul className="detect-facts">
                      {row.facts.map((f) => <li key={f}>{f}</li>)}
                    </ul>
                  )}

                  {row.action === 'create' && (
                    <label className="detect-inline">
                      <input
                        type="checkbox"
                        checked={row.asPlaceholder}
                        onChange={(e) => patchRow(row.id, { asPlaceholder: e.target.checked })}
                      />
                      Add as placeholder
                    </label>
                  )}

                  {(row.matchKind === 'exact' || row.matchKind === 'possible') && (
                    <Select
                      aria-label="What to do with the match"
                      value={row.action}
                      onChange={(e) => patchRow(row.id, { action: e.target.value as MatchAction })}
                    >
                      <option value="update">Update existing (add aliases/facts)</option>
                      <option value="create">Create separate</option>
                      <option value="skip">Skip</option>
                    </Select>
                  )}

                  <label className="detect-inline">
                    Merge with…
                    <Select
                      value=""
                      onChange={(e) => {
                        const v = e.target.value
                        if (v) mergeInto(row.id, v)
                      }}
                    >
                      <option value="">—</option>
                      {rows.filter((r) => r.id !== row.id).map((r) => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </Select>
                  </label>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

    </Dialog>
  )
}
