import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addIgnoredMarks, chapterPlainText, extractGoogleDocId, tipTapToPlain, updateChapter,
} from '../../db/chapters'
import { updateProject } from '../../db/db'
import type {
  Chapter, Character, EditorIssue, EditorIssueType, Entity, Project,
} from '../../db/schema'
import { applyIssueToTipTapJson, quoteStillPresent } from '../../editor/apply'
import { checkGrammar } from '../../editor/grammar'
import { buildKnownWords } from '../../editor/nlp/knownWords'
import { REVIEW_VERSION } from '../../editor/nlp/settings'
import { ignoredMarkKeys, ignoreKeyFor } from '../../editor/liveMarks/mistakes'
import { hashPlain, paragraphsFromTipTapJson } from '../../editor/paragraphs'
import { resolveIssuesAgainstPlain } from '../../gdocs/resolve'

const TYPE_ORDER: EditorIssueType[] = [
  'grammar', 'spelling', 'punctuation', 'style', 'clarity', 'mechanical',
]

export type CheckFilter = 'all' | EditorIssueType
export type VisibleIssue = EditorIssue & { stale?: boolean }

function splitParagraphs(text: string) {
  return text.split(/\n\s*\n/).map((t, index) => ({ index, text: t }))
}

export function useChapterCheck({
  project,
  chapter,
  isPaste,
  pasteText,
  useGdocText = false,
  characters,
  entities,
}: {
  project: Project
  chapter: Chapter | null
  isPaste: boolean
  pasteText: string
  /** When true, check against synced Google Doc plain text (no TipTap apply). */
  useGdocText?: boolean
  characters: Character[]
  entities: Entity[]
}) {
  const [issues, setIssues] = useState<EditorIssue[]>([])
  const [ignored, setIgnored] = useState<string[]>([])
  const [filter, setFilter] = useState<CheckFilter>('all')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const gdocId = chapter
    ? chapter.googleDocId
      ?? (chapter.googleDocUrl ? extractGoogleDocId(chapter.googleDocUrl) : null)
    : null
  const gdocSource = !!chapter && !!gdocId && !!useGdocText && !isPaste
  const pasteMode = isPaste
  const canPersist = !!chapter && !pasteMode
  const gdocText = gdocSource && chapter ? chapterPlainText(chapter) : ''

  // load review (discard outdated saved reviews from older checker versions)
  useEffect(() => {
    if (!chapter?.review || (chapter.review.version ?? 0) < REVIEW_VERSION) {
      setIssues([])
      setIgnored([])
      return
    }
    setIgnored(chapter.review.ignored)
    setIssues(chapter.review.issues)
  }, [chapter?.id, chapter?.review?.at, chapter?.review?.hash, chapter?.review?.version])

  const paras = useMemo(() => {
    if (pasteMode) return splitParagraphs(pasteText)
    if (gdocSource) return splitParagraphs(gdocText)
    if (!chapter) return []
    return paragraphsFromTipTapJson(chapter.content)
  }, [pasteMode, pasteText, gdocSource, gdocText, chapter])

  const ignoredKeys = useMemo(
    () => ignoredMarkKeys(chapter),
    [chapter?.ignoredMarks, chapter?.review, chapter?.content],
  )

  const unignored = useMemo(
    () => issues.filter((i) => !ignored.includes(i.id)
      && !ignoredKeys.has(ignoreKeyFor(i, paras[i.p]?.text ?? ''))),
    [issues, ignored, ignoredKeys, paras],
  )

  const resolved = useMemo(() => {
    if (!gdocSource || !gdocText) return null
    return resolveIssuesAgainstPlain(unignored, gdocText)
  }, [gdocSource, gdocText, unignored])

  const fixedIds = useMemo(() => new Set(resolved?.fixedIds ?? []), [resolved])

  const openIssues = useMemo(
    () => unignored.filter((i) => !fixedIds.has(i.id)),
    [unignored, fixedIds],
  )

  const fixedIssues = useMemo(
    () => unignored.filter((i) => fixedIds.has(i.id)),
    [unignored, fixedIds],
  )

  const visibleIssues = useMemo((): VisibleIssue[] => {
    return openIssues
      .filter((i) => filter === 'all' || i.type === filter)
      .map((i) => {
        if (!pasteMode && !gdocSource) {
          const stale = chapter ? !quoteStillPresent(chapter.content, i.p, i.quote) : false
          return { ...i, stale }
        }
        if (paras[i.p]?.text.includes(i.quote)) return { ...i, stale: false }
        const moved = gdocSource ? paras.findIndex((p) => p.text.includes(i.quote)) : -1
        if (moved >= 0) return { ...i, p: moved, stale: false }
        return { ...i, stale: true }
      })
  }, [openIssues, filter, chapter, pasteMode, gdocSource, paras])

  const visibleFixed = useMemo(
    () => fixedIssues.filter((i) => filter === 'all' || i.type === filter),
    [fixedIssues, filter],
  )

  const counts = useMemo(() => {
    const c: Partial<Record<EditorIssueType | 'all', number>> = { all: 0 }
    for (const i of openIssues) {
      c.all = (c.all ?? 0) + 1
      c[i.type] = (c[i.type] ?? 0) + 1
    }
    return c
  }, [openIssues])

  const summary = useMemo(() => {
    const total = counts.all ?? 0
    if (total === 0 && fixedIssues.length === 0) return 'No suggestions'
    const parts = [`${total} suggestion${total === 1 ? '' : 's'}`]
    for (const t of TYPE_ORDER) {
      if (counts[t]) parts.push(`${counts[t]} ${t}`)
    }
    if (fixedIssues.length) parts.push(`${fixedIssues.length} fixed`)
    return parts.join(' · ')
  }, [counts, fixedIssues.length])

  const knownWords = useMemo(
    () => buildKnownWords({
      characters,
      entities,
      dictionary: project.dictionary,
    }),
    [characters, entities, project.dictionary],
  )

  const persistReview = async (nextIssues: EditorIssue[], nextIgnored: string[]) => {
    if (!chapter || !canPersist) return
    await updateChapter(chapter.id, {
      review: {
        hash: hashPlain(chapterPlainText(chapter)),
        at: Date.now(),
        issues: nextIssues,
        ignored: nextIgnored,
        version: REVIEW_VERSION,
      },
    })
  }

  const cancel = () => {
    abortRef.current?.abort()
  }

  const runGrammar = async () => {
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setError(null)
    setProgress(null)
    try {
      const result = await checkGrammar({
        contentJson: chapter?.content ?? '{"type":"doc","content":[]}',
        pastedPlain: pasteMode ? pasteText : gdocSource ? gdocText : undefined,
        knownWords,
        signal: ctrl.signal,
        onProgress: (done, total) => setProgress(`${done} / ${total}`),
        onStatus: (msg) => setProgress(msg),
      })
      if (!result.ok) {
        setError(result.error)
        setProgress(null)
        if (result.issues.length) {
          setIssues(result.issues)
          setIgnored([])
        }
        return
      }
      setIssues(result.issues)
      setIgnored([])
      if (canPersist) {
        await persistReview(result.issues, [])
      }
      if (result.issues.length === 0) {
        setProgress('Local checks: clean')
      } else {
        setProgress(null)
      }
    } finally {
      setBusy(false)
    }
  }

  const acceptIssue = async (iss: VisibleIssue) => {
    if (!chapter || pasteMode || gdocSource || iss.stale) return
    const applied = applyIssueToTipTapJson(chapter.content, iss.p, iss.quote, iss.replacement)
    if (!applied.ok) return
    const nextIssues = issues.filter((x) => x.id !== iss.id)
    await updateChapter(chapter.id, {
      content: applied.content,
      review: {
        hash: hashPlain(tipTapToPlain(applied.content)),
        at: Date.now(),
        issues: nextIssues,
        ignored,
        version: REVIEW_VERSION,
      },
    })
    setIssues(nextIssues)
  }

  const ignoreIssue = async (iss: EditorIssue) => {
    const nextIgnored = [...ignored, iss.id]
    setIgnored(nextIgnored)
    if (!chapter || !canPersist) return
    await addIgnoredMarks(chapter.id, [ignoreKeyFor(iss, paras[iss.p]?.text ?? '')])
    await persistReview(issues, nextIgnored)
  }

  const doneIssue = async (iss: EditorIssue) => {
    const nextIssues = issues.filter((x) => x.id !== iss.id)
    setIssues(nextIssues)
    if (canPersist) await persistReview(nextIssues, ignored)
  }

  const acceptAllType = async (type: EditorIssueType) => {
    if (!chapter || pasteMode || gdocSource) return
    let content = chapter.content
    const remaining = [...issues]
    for (const iss of unignored) {
      if (iss.type !== type) continue
      const applied = applyIssueToTipTapJson(content, iss.p, iss.quote, iss.replacement)
      if (!applied.ok) continue
      content = applied.content
      const idx = remaining.findIndex((x) => x.id === iss.id)
      if (idx >= 0) remaining.splice(idx, 1)
    }
    await updateChapter(chapter.id, {
      content,
      review: {
        hash: hashPlain(tipTapToPlain(content)),
        at: Date.now(),
        issues: remaining,
        ignored,
        version: REVIEW_VERSION,
      },
    })
    setIssues(remaining)
  }

  const addToDictionary = async (word: string) => {
    const w = word.trim()
    if (!w) return
    const prev = project.dictionary ?? []
    if (prev.some((x) => x.toLowerCase() === w.toLowerCase())) return
    await updateProject(project.id, { dictionary: [...prev, w] })
    setIssues((list) => list.filter(
      (i) => i.type !== 'spelling' || i.quote.toLowerCase() !== w.toLowerCase(),
    ))
  }

  return {
    issues,
    ignored,
    filter,
    setFilter,
    activeId,
    setActiveId,
    busy,
    progress,
    error,
    openIssues,
    visibleIssues,
    visibleFixed,
    counts,
    summary,
    gdocSource,
    pasteMode,
    runGrammar,
    cancel,
    acceptIssue,
    ignoreIssue,
    doneIssue,
    acceptAllType,
    addToDictionary,
    knownWords,
    ignoredKeys,
  }
}
