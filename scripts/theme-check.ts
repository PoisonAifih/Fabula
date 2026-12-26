import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nextTheme, parseTheme, THEMES, themeSwitchHint, type Theme } from '../src/theme/theme.ts'
import { contrastRatio, RELATION_STYLE, RELATION_TYPES } from '../src/screens/trees/relationStyle.ts'

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const css = readFileSync(join(rootDir, 'src/theme/theme.css'), 'utf8')

assert.deepEqual(THEMES.map((t) => t.id), ['dark', 'light', 'obsidian'])
assert.deepEqual(THEMES.map((t) => t.label), ['Leather', 'Parchment', 'Obsidian'])
assert.equal(parseTheme('dark'), 'dark')
assert.equal(parseTheme('light'), 'light')
assert.equal(parseTheme('obsidian'), 'obsidian')
assert.equal(parseTheme(null), 'dark')
assert.equal(parseTheme('nope'), 'dark')
assert.equal(parseTheme(''), 'dark')
assert.equal(nextTheme('dark'), 'light')
assert.equal(nextTheme('light'), 'obsidian')
assert.equal(nextTheme('obsidian'), 'dark')

function block(re: RegExp) {
  const m = css.match(re)
  assert.ok(m, String(re))
  return m![1]
}

const rootBlock = block(/:root \{([\s\S]*?)\}/)
const obsBlock = block(/:root\[data-theme='obsidian'\] \{([\s\S]*?)\}/)

function tokens(src: string) {
  const map = new Map<string, string>()
  for (const m of src.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) map.set(m[1], m[2].trim())
  return map
}

const rootTokens = tokens(rootBlock)
const obsTokens = tokens(obsBlock)
const colourish = (v: string) => /#|rgb|hsl|color-mix/.test(v)

for (const [name, value] of rootTokens) {
  if (!colourish(value) && !value.startsWith('var(')) continue
  if (name.startsWith('font-') || name === 'radius') continue
  assert.ok(obsTokens.has(name), `obsidian missing --${name}`)
}

assert.equal(obsTokens.get('paper'), '#000000')
assert.equal(obsTokens.get('paper-ink'), '#ffffff')
assert.equal(obsTokens.get('ink'), '#ffffff')
assert.match(obsBlock, /color-scheme:\s*dark/)

const paper = obsTokens.get('paper')!
assert.ok(contrastRatio(obsTokens.get('paper-ink')!, paper) >= 7, 'body on black')
assert.ok(contrastRatio(obsTokens.get('ink')!, '#000000') >= 7, 'ink on black')
assert.ok(contrastRatio(obsTokens.get('muted')!, '#000000') >= 4.5, 'muted on black')
assert.ok(contrastRatio(obsTokens.get('paper-muted')!, paper) >= 4.5, 'paper-muted on black')
assert.ok(contrastRatio(obsTokens.get('gold')!, '#000000') >= 4.5, 'gold on black')
assert.ok(contrastRatio(obsTokens.get('accent')!, '#000000') >= 4.5, 'accent on black')

const obsLines = RELATION_TYPES.map((t) => RELATION_STYLE[t].obsidian)
assert.equal(new Set(obsLines).size, obsLines.length)
for (const t of RELATION_TYPES) {
  assert.ok(contrastRatio(RELATION_STYLE[t].obsidian, '#000000') >= 4.5, `${t} line on black`)
}

const cycle: Theme[] = ['dark']
for (let i = 0; i < 3; i++) cycle.push(nextTheme(cycle[cycle.length - 1]))
assert.deepEqual(cycle, ['dark', 'light', 'obsidian', 'dark'])

assert.equal(themeSwitchHint('obsidian'), 'Theme: Obsidian. Switch to Leather')
assert.equal(themeSwitchHint('dark'), 'Theme: Leather. Switch to Parchment')
for (const file of ['src/App.tsx', 'src/screens/ProjectShell.tsx']) {
  const source = readFileSync(join(rootDir, file), 'utf8')
  assert.match(source, /\{themeName\}/, `${file} shows the current theme`)
}

console.log('theme-check: ok')
