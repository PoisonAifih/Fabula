import type { RelationType } from '../../db/schema'

export type RelationStroke = {
  label: string
  cssVar: string
  dash?: string
  light: string
  dark: string
  obsidian: string
}

export const RELATION_STYLE: Record<RelationType, RelationStroke> = {
  spouse: { label: 'Married', cssVar: '--tree-spouse', light: '#d1246f', dark: '#c41d64', obsidian: '#ff7eb6' },
  parent: { label: 'Parent', cssVar: '--tree-parent', light: '#1f66d0', dark: '#1a5bbd', obsidian: '#7eb6ff' },
  partner: { label: 'Partner', cssVar: '--tree-partner', dash: '6 4', light: '#7b2cbf', dark: '#6a24a8', obsidian: '#d4a0ff' },
  sibling: { label: 'Sibling', cssVar: '--tree-sibling', light: '#1f8a3a', dark: '#187833', obsidian: '#6ee08a' },
  cousin: { label: 'Cousin', cssVar: '--tree-cousin', dash: '10 4', light: '#7a7300', dark: '#5f5a00', obsidian: '#e8e35a' },
  adopted: { label: 'Adopted', cssVar: '--tree-adopted', dash: '7 4', light: '#0d8a80', dark: '#0b746c', obsidian: '#5ee0d4' },
  descendant: { label: 'Ancestor', cssVar: '--tree-descendant', dash: '2 3', light: '#c46a08', dark: '#a85a06', obsidian: '#ffb45a' },
  rival: { label: 'Rival', cssVar: '--tree-rival', dash: '5 4', light: '#c62828', dark: '#b71c1c', obsidian: '#ff6b6b' },
  incarnation: { label: 'Reincarnation', cssVar: '--tree-incarnation', dash: '10 3 2 3', light: '#2e2a8f', dark: '#27227a', obsidian: '#9d86ff' },
  other: { label: 'Other', cssVar: '--tree-other', light: '#5c5348', dark: '#4a433c', obsidian: '#d0d0d0' },
}

export const RELATION_TYPES = Object.keys(RELATION_STYLE) as RelationType[]

// A newer version may sync a type this one has not heard of; draw it as "other".
const styleOf = (type: RelationType) => RELATION_STYLE[type] ?? RELATION_STYLE.other

export function relationCss(type: RelationType) {
  return `var(${styleOf(type).cssVar})`
}

export function relationDash(type: RelationType) {
  return styleOf(type).dash
}

export function contrastRatio(fg: string, bg: string) {
  const lum = (hex: string) => {
    const n = hex.replace('#', '')
    const rgb = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
  }
  const a = lum(fg)
  const b = lum(bg)
  const hi = Math.max(a, b)
  const lo = Math.min(a, b)
  return (hi + 0.05) / (lo + 0.05)
}
