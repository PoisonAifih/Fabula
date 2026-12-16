import assert from 'node:assert/strict'
import { inflateRawSync } from 'node:zlib'
import { buildDocxBlob } from '../src/export/docxExport'
import { buildTxtExport } from '../src/export/txtExport'
import { sanitizeFilename } from '../src/export/select'
import { chaptersForScope } from '../src/export/select'
import type { Chapter, Project } from '../src/db/schema'

const project: Project = {
  id: 'p1',
  createdAt: 1,
  updatedAt: 1,
  title: 'Fixture Story',
  cover: 'oxblood',
  anchorLabel: 'Now',
  presentTime: 0,
}

const tipTap = JSON.stringify({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Hello ' },
        { type: 'text', text: 'italic', marks: [{ type: 'italic' }] },
        { type: 'text', text: ' world.' },
      ],
    },
    {
      type: 'blockquote',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A quote.' }] }],
    },
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Scene' }],
    },
  ],
})

const chapters: Chapter[] = [
  {
    id: 'c1', projectId: 'p1', createdAt: 1, updatedAt: 1,
    title: 'Opening', order: 0, content: tipTap,
  },
  {
    id: 'c2', projectId: 'p1', createdAt: 1, updatedAt: 1,
    title: 'Later', order: 1, content: JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second chapter body.' }] }],
    }),
  },
]

assert.equal(sanitizeFilename('Bad<>:"/\\|?*name'), 'Badname')
assert.equal(sanitizeFilename('   '), 'chapter')
assert.equal(sanitizeFilename('x'.repeat(200)).length, 120)

{
  const ordered = chaptersForScope({
    chapters: [chapters[1]!, chapters[0]!],
    scope: 'manuscript',
  })
  assert.deepEqual(ordered.map((c) => c.id), ['c1', 'c2'])
  const one = chaptersForScope({ chapters, chapter: chapters[1], scope: 'chapter' })
  assert.equal(one.length, 1)
  assert.equal(one[0]!.id, 'c2')
  const sel = chaptersForScope({ chapters, selectedIds: ['c2'], scope: 'selected' })
  assert.equal(sel.length, 1)
}

{
  const lf = buildTxtExport({
    project, chapters, txt: { crlf: false, bom: false }, titlePage: true,
  })
  assert.ok(lf.filename.endsWith('.txt'))
  assert.ok(!lf.text.startsWith('\uFEFF'))
  assert.ok(!lf.text.includes('\r\n'))
  assert.ok(lf.text.includes('Opening'))
  assert.ok(lf.text.includes('Later'))
  assert.ok(lf.text.includes('Hello italic world.'))

  const crlf = buildTxtExport({
    project, chapters, txt: { crlf: true, bom: true }, titlePage: true,
  })
  assert.ok(crlf.text.startsWith('\uFEFF'))
  assert.ok(crlf.text.includes('\r\n'))
}

function zipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Map<string, Uint8Array>()
  let i = 0
  while (i + 4 <= bytes.length && view.getUint32(i, true) === 0x04034b50) {
    const method = view.getUint16(i + 8, true)
    const comp = view.getUint32(i + 18, true)
    const nameLen = view.getUint16(i + 26, true)
    const extraLen = view.getUint16(i + 28, true)
    const nameStart = i + 30
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen))
    const dataStart = nameStart + nameLen + extraLen
    const compressed = bytes.subarray(dataStart, dataStart + comp)
    const data = method === 0 ? compressed : new Uint8Array(inflateRawSync(compressed))
    out.set(name, data)
    i = dataStart + comp
  }
  return out
}

{
  const { bytes, filename } = await buildDocxBlob({
    project,
    chapters,
    docx: { doubleSpacing: false, titlePage: true },
    author: 'Test Author',
  })
  assert.ok(filename.endsWith('.docx'))
  assert.equal(bytes[0], 0x50)
  assert.equal(bytes[1], 0x4b)
  const entries = zipEntries(bytes)
  assert.ok(entries.has('word/document.xml'))
  assert.ok(entries.has('word/styles.xml'))
  const document = new TextDecoder().decode(entries.get('word/document.xml')!)
  const styles = new TextDecoder().decode(entries.get('word/styles.xml')!)
  assert.ok(document.includes('Opening'))
  assert.ok(document.includes('Later'))
  assert.ok(document.includes('italic') || document.includes('Hello'))
  assert.ok(document.includes('<w:i') || document.includes('w:i '))
  assert.ok(document.includes('w:br') && document.includes('type="page"'))
  assert.ok(styles.includes('Heading 1') || styles.includes('Heading1'))
  assert.ok(styles.includes('Quote'))

  const mammoth = await import('mammoth')
  const round = await mammoth.extractRawText({ buffer: Buffer.from(bytes) })
  assert.ok(round.value.includes('Opening'))
  assert.ok(round.value.includes('Hello'))
  assert.ok(round.value.includes('Later'))
  assert.ok(round.value.includes('Second chapter body'))
}

console.log('export-check ok')
