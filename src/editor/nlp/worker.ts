/// <reference lib="webworker" />
import { runLocalEngine } from './engine'
import type { GrammarSettings } from './settings'
import type { Paragraph } from '../paragraphs'

export type WorkerRequest =
  | {
    type: 'check'
    jobId: string
    paragraphs: Paragraph[]
    knownWords: string[]
    settings: GrammarSettings
    live?: boolean
  }
  | { type: 'abort'; jobId: string }

export type WorkerResponse =
  | { type: 'progress'; jobId: string; done: number; total: number }
  | { type: 'result'; jobId: string; issues: import('../../db/schema').EditorIssue[] }
  | { type: 'error'; jobId: string; error: string }

const controllers = new Map<string, AbortController>()

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data
  if (msg.type === 'abort') {
    controllers.get(msg.jobId)?.abort()
    controllers.delete(msg.jobId)
    return
  }
  if (msg.type !== 'check') return

  const ctrl = new AbortController()
  controllers.set(msg.jobId, ctrl)

  void runLocalEngine({
    paragraphs: msg.paragraphs,
    knownWords: msg.knownWords,
    settings: msg.settings,
    live: msg.live,
    signal: ctrl.signal,
    onProgress: (done, total) => {
      const res: WorkerResponse = { type: 'progress', jobId: msg.jobId, done, total }
      self.postMessage(res)
    },
  })
    .then((issues) => {
      if (ctrl.signal.aborted) return
      const res: WorkerResponse = { type: 'result', jobId: msg.jobId, issues }
      self.postMessage(res)
    })
    .catch((e) => {
      if (ctrl.signal.aborted) return
      const res: WorkerResponse = {
        type: 'error',
        jobId: msg.jobId,
        error: e instanceof Error ? e.message : 'Grammar check failed',
      }
      self.postMessage(res)
    })
    .finally(() => {
      controllers.delete(msg.jobId)
    })
}
