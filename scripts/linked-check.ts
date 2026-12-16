import assert from 'node:assert/strict'
import {
  fabulaCopyPath, isBusyError, tmpPath, writeAtomic,
} from '../src/linkedFile/writeAtomic'
import type { FsAdapter } from '../src/linkedFile/types'
import { previewImportFromDocx, previewImportFromTxt } from '../src/linkedFile/importDoc'
import { buildDocxBlob } from '../src/export/docxExport'
import type { Chapter, Project } from '../src/db/schema'

assert.equal(tmpPath('a/b.docx'), 'a/b.docx.tmp')
assert.equal(fabulaCopyPath('story.docx'), 'story (Fabula copy).docx')
assert.equal(fabulaCopyPath('C:\\x\\story.docx'), 'C:\\x\\story (Fabula copy).docx')
assert.ok(isBusyError(Object.assign(new Error('sharing violation'), { code: 'EBUSY' })))
assert.ok(!isBusyError(new Error('ENOENT')))

{
  const files = new Map<string, string | Uint8Array>()
  let renames = 0
  const fs: FsAdapter = {
    async writeBytes(path, data) { files.set(path, data) },
    async writeText(path, text) { files.set(path, text) },
    async rename(from, to) {
      renames += 1
      const v = files.get(from)
      if (v === undefined) throw new Error('missing tmp')
      files.delete(from)
      files.set(to, v)
    },
    async exists(path) { return files.has(path) },
    async remove(path) { files.delete(path) },
  }
  const result = await writeAtomic({ fs, path: 'out.docx', data: 'hello' })
  assert.equal(result.path, 'out.docx')
  assert.equal(result.usedCopy, false)
  assert.equal(files.get('out.docx'), 'hello')
  assert.ok(!files.has('out.docx.tmp'))
  assert.ok(renames >= 1)
}

{
  const files = new Map<string, string | Uint8Array>()
  let fails = 0
  const fs: FsAdapter = {
    async writeBytes(path, data) { files.set(path, data) },
    async writeText(path, text) { files.set(path, text) },
    async rename(from, to) {
      if (to === 'locked.docx' && fails < 3) {
        fails += 1
        const err = Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
        throw err
      }
      const v = files.get(from)
      if (v === undefined) throw new Error('missing tmp')
      files.delete(from)
      files.set(to, v)
    },
    async exists(path) { return files.has(path) },
    async remove(path) { files.delete(path) },
  }
  const retries: number[] = []
  const result = await writeAtomic({
    fs,
    path: 'locked.docx',
    data: 'body',
    retries: 5,
    backoffMs: 1,
    sleep: async () => {},
    onRetry: (_e, n) => { retries.push(n) },
  })
  assert.equal(result.path, 'locked.docx')
  assert.equal(result.usedCopy, false)
  assert.ok(retries.length >= 1)
  assert.equal(files.get('locked.docx'), 'body')
}

{
  const files = new Map<string, string | Uint8Array>()
  const fs: FsAdapter = {
    async writeBytes(path, data) { files.set(path, data) },
    async writeText(path, text) { files.set(path, text) },
    async rename(from, to) {
      if (!to.includes('Fabula copy')) {
        throw Object.assign(new Error('sharing violation'), { code: 'EBUSY' })
      }
      const v = files.get(from)
      if (v === undefined) throw new Error('missing tmp')
      files.delete(from)
      files.set(to, v)
    },
    async exists(path) { return files.has(path) },
    async remove(path) { files.delete(path) },
  }
  const result = await writeAtomic({
    fs,
    path: 'busy.docx',
    data: 'safe',
    retries: 2,
    backoffMs: 1,
    sleep: async () => {},
  })
  assert.equal(result.usedCopy, true)
  assert.equal(result.path, 'busy (Fabula copy).docx')
  assert.ok(!files.has('busy.docx'))
  assert.equal(files.get('busy (Fabula copy).docx'), 'safe')
}

{
  let calls = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const schedule = (fn: () => void, ms: number) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(fn, ms)
  }
  const run = () => { calls += 1 }
  schedule(run, 20)
  schedule(run, 20)
  schedule(run, 20)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(calls, 1)
}

{
  const chapters = await previewImportFromTxt(
    'Opening\n=======\n\nHello there.\n\n\nLater\n=====\n\nSecond body.\n',
  )
  assert.equal(chapters.length, 2)
  assert.equal(chapters[0]!.title, 'Opening')
  assert.ok(chapters[0]!.plain.includes('Hello'))
  assert.equal(chapters[1]!.title, 'Later')
}

{
  const project: Project = {
    id: 'p1', createdAt: 1, updatedAt: 1, title: 'Fixture', cover: 'oxblood',
    anchorLabel: 'Now', presentTime: 0,
  }
  const tipTap = JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Round trip text.' }] }],
  })
  const ch: Chapter[] = [{
    id: 'c1', projectId: 'p1', createdAt: 1, updatedAt: 1,
    title: 'Alpha', order: 0, content: tipTap,
  }]
  const { bytes } = await buildDocxBlob({
    project, chapters: ch, docx: { doubleSpacing: false, titlePage: false },
  })
  const preview = await previewImportFromDocx(bytes)
  assert.ok(preview.length >= 1)
  assert.ok(preview.some((p) => p.plain.includes('Round trip text') || p.title.includes('Alpha')))
}

console.log('linked-check ok')
