import type { EngineIssue } from '../../db/schema'
import type { Paragraph } from '../paragraphs'
import type { GrammarSettings } from './settings'
import type { WorkerRequest, WorkerResponse } from './worker'

let worker: Worker | null = null

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  }
  return worker
}

export async function runNlpInWorker(opts: {
  paragraphs: Paragraph[]
  knownWords: string[]
  settings: GrammarSettings
  signal?: AbortSignal
  live?: boolean
  onProgress?: (done: number, total: number) => void
}): Promise<EngineIssue[]> {
  // Node / tests: no Worker
  if (typeof Worker === 'undefined') {
    const { runLocalEngine } = await import('./engine')
    return runLocalEngine(opts)
  }

  const w = getWorker()
  const jobId = crypto.randomUUID()

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const msg: WorkerRequest = { type: 'abort', jobId }
      w.postMessage(msg)
      cleanup()
      reject(new DOMException('Cancelled', 'AbortError'))
    }

    const onMessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data
      if (msg.jobId !== jobId) return
      if (msg.type === 'progress') {
        opts.onProgress?.(msg.done, msg.total)
        return
      }
      cleanup()
      if (msg.type === 'result') resolve(msg.issues)
      else reject(new Error(msg.error))
    }

    const cleanup = () => {
      w.removeEventListener('message', onMessage)
      opts.signal?.removeEventListener('abort', onAbort)
    }

    if (opts.signal?.aborted) {
      onAbort()
      return
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    w.addEventListener('message', onMessage)

    const req: WorkerRequest = {
      type: 'check',
      jobId,
      paragraphs: opts.paragraphs,
      knownWords: opts.knownWords,
      settings: opts.settings,
      live: opts.live,
    }
    w.postMessage(req)
  })
}
