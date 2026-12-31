import { useEffect, useRef, useState } from 'react'
import type { Character, Entity, Project } from '../../db/schema'
import { matchesSelectAll } from '../../lib/shortcuts'
import CheckPanel from './CheckPanel'
import { useChapterCheck } from './useChapterCheck'
import { Textarea } from '../../ui/Field'

export default function PasteCheckView({
  project,
  characters,
  entities,
}: {
  project: Project
  characters: Character[]
  entities: Entity[]
}) {
  const [pasteText, setPasteText] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !matchesSelectAll(e)) return
      const target = (e.target instanceof HTMLElement ? e.target : document.activeElement) as HTMLElement | null
      if (target?.closest?.('[role="dialog"]')) return
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
      if (target?.isContentEditable) return
      const area = wrapRef.current?.querySelector<HTMLTextAreaElement>('.ms-paste')
      if (!area) return
      e.preventDefault()
      area.focus()
      area.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const check = useChapterCheck({
    project,
    chapter: null,
    isPaste: true,
    pasteText,
    characters,
    entities,
  })

  const copyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setToast(message)
      window.setTimeout(() => setToast(null), 3000)
    } catch {
      setToast('Copy failed')
    }
  }

  return (
    <div className="ms-check-layout" ref={wrapRef}>
      <div className="ms-page-wrap">
        <div className="ms-panel">
          <h2 className="section-label" style={{ marginTop: 0 }}>Paste text</h2>
          <p className="ms-check-hint">Check only — nothing is saved to a chapter.</p>
          <Textarea
            className="ms-paste"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Paste text to check…"
            aria-label="Text to check"
          />
          {toast && <p className="ms-check-progress" role="status">{toast}</p>}
        </div>
      </div>
      <CheckPanel
        visibleIssues={check.visibleIssues}
        visibleFixed={check.visibleFixed}
        filter={check.filter}
        counts={check.counts}
        summary={check.summary}
        activeId={check.activeId}
        pasteMode
        gdocSource={false}
        busy={check.busy}
        progress={check.progress}
        error={check.error}
        onFilter={check.setFilter}
        onSelectIssue={check.setActiveId}
        onAccept={() => {}}
        onIgnore={(iss) => void check.ignoreIssue(iss)}
        onDone={(iss) => void check.doneIssue(iss)}
        onAcceptAllType={() => {}}
        onAddToDictionary={(w) => void check.addToDictionary(w)}
        onCopyText={(t, m) => void copyText(t, m)}
        onFindInDocs={() => {}}
        onCheck={() => void check.runGrammar()}
        onCancel={check.cancel}
      />
    </div>
  )
}
