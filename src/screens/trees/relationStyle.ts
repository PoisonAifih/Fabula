import type { RelationType } from '../../db/schema'

export type RelationStroke = {
  label: string
  cssVar: string
  dash?: string
  light: string
  dark: string
}

export const RELATION_STYLE: Record<RelationType, RelationStroke> = {
  spouse: { label: 'Married', cssVar: '--tree-spouse', light: '#d1246f', dark: '#c41d64' },
  parent: { label: 'Parent', cssVar: '--tree-parent', light: '#1f66d0', dark: '#1a5bbd' },
  partner: { label: 'Partner', cssVar: '--tree-partner', dash: '6 4', light: '#7b2cbf', dark: '#6a24a8' },
  sibling: { label: 'Sibling', cssVar: '--tree-sibling', light: '#1f8a3a', dark: '#187833' },
  adopted: { label: 'Adopted', cssVar: '--tree-adopted', dash: '7 4', light: '#0d8a80', dark: '#0b746c' },
  descendant: { label: 'Ancestor', cssVar: '--tree-descendant', dash: '2 3', light: '#c46a08', dark: '#a85a06' },
  rival: { label: 'Rival', cssVar: '--tree-rival', dash: '5 4', light: '#c62828', dark: '#b71c1c' },
  other: { label: 'Other', cssVar: '--tree-other', light: '#5c5348', dark: '#4a433c' },
}

export const RELATION_TYPES = Object.keys(RELATION_STYLE) as RelationType[]

export function relationCss(type: RelationType) {
  return `var(${RELATION_STYLE[type].cssVar})`
}

export function relationDash(type: RelationType) {
  return RELATION_STYLE[type].dash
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
