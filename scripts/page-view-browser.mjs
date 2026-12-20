// Run with Playwright installed against a local Vite instance in a fresh browser context.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const origin = new URL(process.argv[2]).origin
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(origin, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /begin a new story/i }).click()
  await page.locator('.parchment-card input').first().fill('Zoom Probe')
  await page.getByRole('button', { name: /bind the book/i }).click()
  await page.waitForURL(/\/p\//)
  const pid = page.url().match(/\/p\/([^/]+)/)[1]
  await page.goto(`${origin}/#/p/${pid}/manuscript`)
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '+ New chapter' }).click()
  await page.waitForSelector('.ProseMirror')
  await page.getByRole('button', { name: 'Page', exact: true }).click()
  await page.locator('.ProseMirror').fill('"Please come home," she said.\n"Why would I?"\nDear friend,\nThe letter arrived early this morning. I am writing to ask for help.\nYours sincerely, Anna\n'.repeat(120))
  await page.waitForSelector('.ms-break')
  const fits = await page.locator('.ms-page-sheet').evaluate(sheet =>
    sheet.clientHeight >= sheet.querySelector('.ProseMirror').scrollHeight &&
    sheet.clientHeight >= sheet.scrollHeight - 1)
  assert.ok(fits, 'Chapter overflowed the paper')
  await page.setViewportSize({ width: 720, height: 800 })
  await page.waitForSelector('.ms-pageless')
} finally {
  await browser.close()
}
