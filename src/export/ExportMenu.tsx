import { useEffect, useMemo, useRef, useState } from 'react'
import type { Chapter, Project } from '../db/schema'
import { docxMarginInches, loadPagePrefs } from '../screens/manuscript/pageLayout'
import { downloadExport } from './runExport'
import type { DocxOptions, ExportFormat, ExportScope, TxtOptions } from './types'
import { ChevronDown } from 'lucide-react'

export default function ExportMenu({
  project,
  chapter,
  chapters,
  selectedIds,
  includeWorkSkinDefault = true,
  nameById,
  author,
}: {
  project: Project
  chapter?: Chapter | null
  chapters: Chapter[]
  selectedIds?: string[]
  includeWorkSkinDefault?: boolean
  nameById?: Map<string, string>
  author?: string
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [scope, setScope] = useState<ExportScope>(chapter ? 'chapter' : 'manuscript')
  const [format, setFormat] = useState<ExportFormat>('docx')
  const [txt, setTxt] = useState<TxtOptions>({ crlf: false, bom: false })
  const [docx, setDocx] = useState<DocxOptions>(() => {
    const p = loadPagePrefs()
    return {
      doubleSpacing: false,
      titlePage: true,
      marginInches: docxMarginInches(p),
      pageSize: p.size,
    }
  })
  const [includeWorkSkin, setIncludeWorkSkin] = useState(includeWorkSkinDefault)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const p = loadPagePrefs()
    setDocx((d) => ({
      ...d,
      marginInches: docxMarginInches(p),
      pageSize: p.size,
    }))
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const canSelected = (selectedIds?.length ?? 0) > 0
  const scopeOk = useMemo(() => {
    if (scope === 'chapter') return !!chapter
    if (scope === 'selected') return canSelected
    return chapters.length > 0
  }, [scope, chapter, canSelected, chapters.length])

  const run = async () => {
    setBusy(true)
    setErr(null)
    setToast(null)
    try {
      const result = await downloadExport({
        project,
        chapters,
        chapter,
        selectedIds,
        scope,
        format,
        txt,
        docx,
        includeWorkSkin,
        author,
        nameById,
      })
      setToast(`Downloaded ${result.filename}`)
      setOpen(false)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Export failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ed-save" ref={rootRef}>
      <button
        type="button"
        className="btn"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        Export <ChevronDown size={16} />
      </button>
      {open && (
        <div className="ed-save-menu" role="menu" style={{ minWidth: 220 }}>
          <fieldset className="ed-export-fieldset">
            <legend>Scope</legend>
            <label>
              <input
                type="radio"
                name="export-scope"
                checked={scope === 'chapter'}
                disabled={!chapter}
                onChange={() => setScope('chapter')}
              />
              This chapter
            </label>
            <label>
              <input
                type="radio"
                name="export-scope"
                checked={scope === 'selected'}
                disabled={!canSelected}
                onChange={() => setScope('selected')}
              />
              Selected chapters
            </label>
            <label>
              <input
                type="radio"
                name="export-scope"
                checked={scope === 'manuscript'}
                disabled={!chapters.length}
                onChange={() => setScope('manuscript')}
              />
              Whole story
            </label>
          </fieldset>

          <fieldset className="ed-export-fieldset">
            <legend>Format</legend>
            {(['docx', 'txt', 'html', 'md'] as ExportFormat[]).map((f) => (
              <label key={f}>
                <input
                  type="radio"
                  name="export-format"
                  checked={format === f}
                  onChange={() => setFormat(f)}
                />
                .{f}
              </label>
            ))}
          </fieldset>

          {format === 'txt' && (
            <fieldset className="ed-export-fieldset">
              <legend>.txt</legend>
              <label>
                <input
                  type="checkbox"
                  checked={txt.crlf}
                  onChange={(e) => setTxt((t) => ({ ...t, crlf: e.target.checked }))}
                />
                CRLF line endings
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={txt.bom}
                  onChange={(e) => setTxt((t) => ({ ...t, bom: e.target.checked }))}
                />
                UTF-8 BOM
              </label>
            </fieldset>
          )}

          {format === 'docx' && (
            <fieldset className="ed-export-fieldset">
              <legend>.docx</legend>
              <label>
                <input
                  type="checkbox"
                  checked={docx.doubleSpacing}
                  onChange={(e) => setDocx((d) => ({ ...d, doubleSpacing: e.target.checked }))}
                />
                Double spacing
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={docx.titlePage}
                  onChange={(e) => setDocx((d) => ({ ...d, titlePage: e.target.checked }))}
                />
                Title page
              </label>
            </fieldset>
          )}

          {format === 'html' && (
            <label className="ed-export-fieldset" style={{ display: 'block' }}>
              <input
                type="checkbox"
                checked={includeWorkSkin}
                onChange={(e) => setIncludeWorkSkin(e.target.checked)}
              />
              Include work skin
            </label>
          )}

          <button
            type="button"
            role="menuitem"
            className="btn primary"
            disabled={busy || !scopeOk}
            onClick={() => void run()}
          >
            {busy ? 'Exporting…' : `Download .${format}`}
          </button>
        </div>
      )}
      {err && <span className="ed-hint" style={{ color: 'var(--accent)' }}>{err}</span>}
      {toast && <span className="ed-progress" role="status">{toast}</span>}
    </div>
  )
}
