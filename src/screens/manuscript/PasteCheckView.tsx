import { useState } from 'react'
import type { Character, Entity, Project } from '../../db/schema'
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
    <div className="ms-check-layout">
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
