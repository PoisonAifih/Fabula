/** Node-only dictionary loader (tests). Browser uses vendored aff/dic assets. */
export async function loadNodeDicts() {
  const [{ default: en }, { default: gb }] = await Promise.all([
    import('dictionary-en'),
    import('dictionary-en-gb'),
  ])
  // Pass package buffers through as-is — nspell mis-reads a Uint8Array copy.
  return { en, gb }
}

export async function loadNodeModel(): Promise<Uint8Array> {
  const { readFile } = await import('node:fs/promises')
  // A copy of its own, so it starts at the beginning of its buffer.
  return new Uint8Array(await readFile(new URL('./model/weights.bin', import.meta.url)))
}
