import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(root, 'assets', 'fabula_icon.png')
const assetsDir = path.join(root, 'assets')
const publicDir = path.join(root, 'public')

await mkdir(assetsDir, { recursive: true })
await mkdir(publicDir, { recursive: true })

const masterSize = 1024
const radius = Math.round(masterSize * 0.1)
const mask = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${masterSize}" height="${masterSize}">` +
  `<rect width="${masterSize}" height="${masterSize}" rx="${radius}" ry="${radius}" fill="#fff"/>` +
  `</svg>`,
)

const full = await sharp(sourcePath)
  .resize(masterSize, masterSize)
  .ensureAlpha()
  .png()
  .toBuffer()

const master = await sharp(full)
  .composite([{ input: mask, blend: 'dest-in' }])
  .png()
  .toBuffer()

await writeFile(path.join(assetsDir, 'icon.png'), master)
await writeFile(path.join(publicDir, 'favicon.png'), await sharp(master).resize(64, 64).png().toBuffer())
await writeFile(
  path.join(publicDir, 'apple-touch-icon.png'),
  await sharp(full).resize(180, 180).removeAlpha().png().toBuffer(),
)
await writeFile(path.join(publicDir, 'mark.png'), await sharp(master).resize(256, 256).png().toBuffer())

console.log('Wrote assets/icon.png, public/favicon.png, public/apple-touch-icon.png, public/mark.png')
