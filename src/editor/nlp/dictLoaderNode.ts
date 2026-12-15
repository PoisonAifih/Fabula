/** Node-only dictionary loader (tests). Browser uses vendored aff/dic assets. */
export async function loadNodeDicts() {
  const [{ default: en }, { default: gb }] = await Promise.all([
    import('dictionary-en'),
    import('dictionary-en-gb'),
  ])
  // Pass package buffers through as-is — nspell mis-reads a Uint8Array copy.
  return { en, gb }
}
