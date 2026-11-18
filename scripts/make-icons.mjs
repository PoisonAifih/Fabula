import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(root, 'assets', 'icon-source.png')
const assetsDir = path.join(root, 'assets')
const publicDir = path.join(root, 'public')

const PARCHMENT = { r: 0xf1, g: 0xe4, b: 0xc8 }
const LEATHER_TOP = { r: 0x5a, g: 0x2a, b: 0x1a }
const LEATHER_BOT = { r: 0x3b, g: 0x1a, b: 0x10 }

await mkdir(assetsDir, { recursive: true })
await mkdir(publicDir, { recursive: true })

const { data, info } = await sharp(sourcePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true })

// White → transparent; luminance drives alpha for antialiased edges.
const knocked = Buffer.alloc(data.length)
for (let i = 0; i < data.length; i += 4) {
  const lum = (data[i] + data[i + 1] + data[i + 2]) / 3
  const alpha = Math.max(0, Math.min(255, Math.round((255 - lum) * 1.15)))
  knocked[i] = 0
  knocked[i + 1] = 0
  knocked[i + 2] = 0
  knocked[i + 3] = alpha
}

const trimmed = await sharp(knocked, {
  raw: { width: info.width, height: info.height, channels: 4 },
})
  .trim({ threshold: 8 })
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true })

const markPng = await sharp(trimmed.data, {
  raw: { width: trimmed.info.width, height: trimmed.info.height, channels: 4 },
})
  .resize({ height: 256, fit: 'inside' })
  .png()
  .toBuffer()
await writeFile(path.join(publicDir, 'mark.png'), markPng)

const parchment = Buffer.from(trimmed.data)
for (let i = 0; i < parchment.length; i += 4) {
  if (parchment[i + 3] === 0) continue
  parchment[i] = PARCHMENT.r
  parchment[i + 1] = PARCHMENT.g
  parchment[i + 2] = PARCHMENT.b
}

const masterSize = 1024
const pad = Math.round(masterSize * 0.1)
const artBox = masterSize - pad * 2

const artFitted = await sharp(parchment, {
  raw: { width: trimmed.info.width, height: trimmed.info.height, channels: 4 },
})
  .resize({
    width: artBox,
    height: artBox,
    fit: 'inside',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .png()
  .toBuffer({ resolveWithObject: true })

const badge = await makeLeatherBadge(masterSize)
const left = Math.round((masterSize - artFitted.info.width) / 2)
const top = Math.round((masterSize - artFitted.info.height) / 2)

const master = await sharp(badge)
  .composite([{ input: artFitted.data, left, top }])
  .png()
  .toBuffer()

await writeFile(path.join(assetsDir, 'icon.png'), master)
await writeFile(path.join(publicDir, 'favicon.png'), await sharp(master).resize(64, 64).png().toBuffer())
await writeFile(path.join(publicDir, 'apple-touch-icon.png'), await sharp(master).resize(180, 180).png().toBuffer())

console.log('Wrote assets/icon.png, public/favicon.png, public/apple-touch-icon.png, public/mark.png')

async function makeLeatherBadge(size) {
  const radius = Math.round(size * 0.18)
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="rgb(${LEATHER_TOP.r},${LEATHER_TOP.g},${LEATHER_TOP.b})"/>
      <stop offset="100%" stop-color="rgb(${LEATHER_BOT.r},${LEATHER_BOT.g},${LEATHER_BOT.b})"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="url(#g)"/>
</svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}
