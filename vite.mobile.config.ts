// Builds the whole web app into one HTML file that the phone app ships inside itself.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const root = import.meta.dirname
const fontsDir = resolve(root, 'mobile/node_modules/@fontsource')

/** Replaces exact source text, and fails the build if the text has moved. */
function replaceIn(code: string, find: string, replacement: string, file: string) {
  if (!code.includes(find)) throw new Error(`phone build: "${find}" not found in ${file}`)
  return code.replaceAll(find, () => replacement)
}

function phoneSources(): Plugin {
  const mark = `data:image/png;base64,${readFileSync(resolve(root, 'public/mark.png')).toString('base64')}`
  return {
    name: 'phone-sources',
    enforce: 'pre',
    transform(source, id) {
      const code = source.replaceAll('\r\n', '\n')
      const file = id.replaceAll('\\', '/')
      if (file.endsWith('/src/editor/nlp/client.ts')) {
        // The worker must be part of the file, and its no-Worker fallback would inline a second copy.
        let out = replaceIn(code, "new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })", 'new InlineWorker()', file)
        out = replaceIn(out, "const { runLocalEngine } = await import('./engine')\n    return runLocalEngine(opts)", "throw new Error('Checking is not available on this phone.')", file)
        return `import InlineWorker from './worker.ts?worker&inline'\n${out}`
      }
      if (/\/src\/screens\/(Library|ProjectShell)\.tsx$/.test(file)) {
        return replaceIn(code, '"./mark.png"', `"${mark}"`, file)
      }
      return null
    },
  }
}

/** The latin faces the website loads from Google Fonts, inlined so they work offline. */
function inlineFonts() {
  const faces = [
    ['cormorant-garamond', '500'], ['cormorant-garamond', '600'], ['cormorant-garamond', '700'],
    ['cormorant-garamond', '500-italic'], ['eb-garamond', '400'], ['eb-garamond', '500'],
    ['eb-garamond', '400-italic'], ['caveat', '500'],
  ]
  return faces.flatMap(([family, face]) => {
    const css = readFileSync(resolve(fontsDir, family, `${face}.css`), 'utf8')
    const blocks = css.match(/\/\* [^*]+ \*\/\s*@font-face\s*\{[^}]+\}/g) ?? []
    return blocks
      .filter((block) => /^\/\* [a-z-]+-latin(-ext)?-\d/.test(block))
      .map((block) => block.replace(/src:[^;]+;/, () => {
        const name = block.match(/url\(\.\/files\/([^)]+\.woff2)\)/)![1]
        const data = readFileSync(resolve(fontsDir, family, 'files', name)).toString('base64')
        return `src: url(data:font/woff2;base64,${data}) format('woff2');`
      }))
  }).join('\n')
}

/** Text placed inside <script> or <style> must not be able to close the element. */
const guard = (text: string) => text.replace(/<(\/script|\/style|!--)/gi, '\\x3C$1')

function singleFile(): Plugin {
  return {
    name: 'single-file',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle['index.html']
      if (!page || page.type !== 'asset') throw new Error('phone build: index.html missing')
      let html = String(page.source)
        .replace(/\s*<link[^>]+(fonts\.googleapis|fonts\.gstatic|rel="icon"|apple-touch-icon)[^>]*>/g, '')
      let styles = inlineFonts()
      let scripts = ''
      for (const [name, file] of Object.entries(bundle)) {
        if (name === 'index.html') continue
        if (file.type === 'chunk') {
          if (scripts) throw new Error('phone build: expected a single script')
          scripts = file.code
        } else if (name.endsWith('.css')) {
          styles += String(file.source)
        } else {
          throw new Error(`phone build: ${name} was not inlined`)
        }
        delete bundle[name]
      }
      html = html
        .replace(/\s*<script type="module"[^>]*src=[^>]*><\/script>/, '')
        .replace(/\s*<link rel="stylesheet"[^>]*>/, '')
        .replace('</head>', () => `<style>${styles}</style>\n</head>`)
        .replace('</body>', () => `<script type="module">${guard(scripts)}</script>\n</body>`)
      page.source = html
      page.fileName = 'web.html'
    },
  }
}

export default defineConfig({
  base: './',
  // No .env files: nothing from this machine's setup is baked into the phone app.
  envDir: false,
  publicDir: false,
  plugins: [phoneSources(), react(), singleFile()],
  build: {
    outDir: 'mobile/assets/web',
    emptyOutDir: true,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 20_000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
  worker: {
    format: 'es',
    plugins: () => [phoneSources()],
    rolldownOptions: { output: { codeSplitting: false } },
  },
})
