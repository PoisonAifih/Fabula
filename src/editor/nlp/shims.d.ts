declare module 'dictionary-en' {
  const dict: { aff: Uint8Array; dic: Uint8Array }
  export default dict
}
declare module 'dictionary-en-gb' {
  const dict: { aff: Uint8Array; dic: Uint8Array }
  export default dict
}

declare module 'nspell' {
  type Dictionary = { aff: Uint8Array | Buffer; dic: Uint8Array | Buffer }
  interface NSpell {
    correct(word: string): boolean
    suggest(word: string): string[]
    add(word: string): void
  }
  export default function nspell(dict: Dictionary): NSpell
}

declare module '*.aff?url' {
  const url: string
  export default url
}
declare module '*.dic?url' {
  const url: string
  export default url
}

declare module 'retext-english' {
  const plugin: unknown
  export default plugin
}

declare module 'retext-stringify' {
  const plugin: unknown
  export default plugin
}

declare module 'retext-repeated-words' {
  const plugin: unknown
  export default plugin
}

declare module 'retext-indefinite-article' {
  const plugin: unknown
  export default plugin
}

declare module 'retext-contractions' {
  const plugin: unknown
  export default plugin
}

declare module 'retext-sentence-spacing' {
  const plugin: unknown
  export default plugin
}

declare module 'retext-passive' {
  const plugin: unknown
  export default plugin
}

declare module 'compromise' {
  type Doc = {
    verbs: () => { json: () => unknown[] }
  }
  export default function nlp(text: string): Doc
}
