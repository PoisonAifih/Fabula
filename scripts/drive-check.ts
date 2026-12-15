import assert from 'node:assert/strict'
import { tipTapToPlain } from '../src/db/chapters'
import { parseDriveFolderId } from '../src/gdocs/folder'
import {
  buildDriveMultipart, chapterTxtFilename, sanitizeFilename,
} from '../src/gdocs/txt'

// Folder link parsing
{
  assert.equal(
    parseDriveFolderId('https://drive.google.com/drive/folders/abc123XYZ_99'),
    'abc123XYZ_99',
  )
  assert.equal(
    parseDriveFolderId('https://drive.google.com/drive/u/0/folders/abc123XYZ_99?usp=sharing'),
    'abc123XYZ_99',
  )
  assert.equal(
    parseDriveFolderId('https://drive.google.com/drive/folders/abc123XYZ_99/'),
    'abc123XYZ_99',
  )
  assert.equal(parseDriveFolderId('abc123XYZ_99'), 'abc123XYZ_99')
  assert.equal(parseDriveFolderId('https://example.com/folders/nope'), null)
  assert.equal(parseDriveFolderId('javascript:alert(1)'), null)
  assert.equal(parseDriveFolderId('short'), null)
  assert.equal(parseDriveFolderId(''), null)
}

// Filename sanitizing
{
  assert.equal(sanitizeFilename('Chapter 1: A Wild Ride'), 'Chapter 1 A Wild Ride')
  assert.equal(sanitizeFilename('  ...  '), 'chapter')
  assert.equal(sanitizeFilename('a/b\\c?"*x'), 'abcx')
  assert.equal(chapterTxtFilename({ title: 'Prologue' }), 'Prologue.txt')
  assert.equal(chapterTxtFilename({ title: 'Prologue' }, 0), '01 - Prologue.txt')
  assert.equal(chapterTxtFilename({ title: 'Prologue' }, 9), '10 - Prologue.txt')
}

// TipTap → plain
{
  const json = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Hello ' },
          { type: 'text', marks: [{ type: 'bold' }], text: 'world' },
        ],
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Next line' }],
      },
    ],
  })
  const plain = tipTapToPlain(json)
  assert.ok(plain.includes('Hello world'))
  assert.ok(plain.includes('Next line'))
  assert.ok(!plain.includes('<'))
  assert.ok(!plain.includes('bold'))
}

// Multipart body builder
{
  const { body, contentType } = buildDriveMultipart(
    { name: 'Ch1.txt', mimeType: 'text/plain', parents: ['folderId'] },
    'Hello\n\nWorld',
  )
  assert.ok(contentType.includes('multipart/related'))
  assert.ok(contentType.includes('boundary='))
  assert.ok(body.includes('"name":"Ch1.txt"'))
  assert.ok(body.includes('"parents":["folderId"]'))
  assert.ok(body.includes('text/plain'))
  assert.ok(body.includes('Hello\n\nWorld'))
  assert.ok(body.includes('--fabula_boundary_7MA4YWxkTrZu0gW--'))
}

console.log('drive checks ok')
