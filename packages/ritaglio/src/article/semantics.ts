import { DomUtils, ElementType } from 'htmlparser2'
import { omit, type Child, type Element } from './document'

interface ArticleSemantics {
  panels: Map<Element, string>
  questions: Set<Element>
  notes: Map<Element, Element>
  definitions: Set<Element>
  backlinks: Set<Element>
}

function fragment(href: string | undefined): string | undefined {
  if (!href?.startsWith('#')) {
    return undefined
  }

  try {
    return decodeURIComponent(href.slice(1))
  } catch {
    return undefined
  }
}

export function articleSemantics(nodes: Child[], localFragments: boolean): ArticleSemantics {
  const ids = new Map<string, Element>()
  const controls = new Map<string, Element>()
  const panels = new Map<Element, string>()
  const questions = new Set<Element>()
  const notes = new Map<Element, Element>()
  const backlinks = new Set<Element>()
  const definitions = new Set<Element>()
  const references: Element[] = []
  const regions: Element[] = []
  const anchors: Element[] = []

  function visit(node: Child): void {
    if (node.type !== ElementType.Tag) {
      return
    }

    const a = node.attribs
    const tab = a.role === 'tab'
    const panel = a.role === 'tabpanel' || (a.role === 'region' && !!a.id)
    const trigger = node.name === 'button' && a['aria-expanded'] !== undefined

    if (!tab && !trigger && !panel && omit(node)) {
      return
    }

    if (a.id) {
      ids.set(a.id, node)
    }

    if (tab || trigger) {
      for (const target of (a['aria-controls'] ?? '').split(/\s+/).filter(Boolean)) {
        controls.set(target, node)
      }

      if (trigger && node.parent?.type === ElementType.Tag && /^h[1-6]$/.test(node.parent.name)) {
        questions.add(node)
      }

      return
    }

    if (panel || a.role === 'region') {
      regions.push(node)
    }

    if (localFragments && node.name === 'a' && a.href?.startsWith('#')) {
      if (
        a['data-footnote-ref'] !== undefined ||
        a.role === 'doc-noteref' ||
        /(?:^|\s)footnote(?:-ref)?(?:\s|$)/.test(a.class ?? '') ||
        (node.parent?.type === ElementType.Tag &&
          node.parent.name === 'sup' &&
          /^#(?:fn[-:]?|footnote[-:])/i.test(a.href))
      ) {
        references.push(node)
      } else if (
        a['data-footnote-backref'] !== undefined ||
        a.role === 'doc-backlink' ||
        /footnote-backref|reversefootnote/.test(a.class ?? '')
      ) {
        anchors.push(node)
      }
    }

    for (const child of node.children) {
      visit(child)
    }
  }

  for (const node of nodes) {
    visit(node)
  }

  for (const region of regions) {
    const a = region.attribs
    const labels = (a['aria-labelledby'] ?? '')
      .split(/\s+/)
      .map((id) => ids.get(id))
      .filter((n): n is Element => !!n)
    const control = controls.get(a.id)
    const sources = labels.length ? labels : control ? [control] : []
    const label =
      a['aria-label'] ||
      sources
        .map((n) => n.attribs['aria-label'] || DomUtils.textContent(n))
        .join(' ')
        .trim()

    if (label && (a.role === 'tabpanel' || sources.some((n) => n.name === 'button'))) {
      panels.set(region, sources.some((n) => questions.has(n)) ? '' : label)
    }
  }

  const refIds = new Set<string>()

  for (const ref of references) {
    const def = ids.get(fragment(ref.attribs.href) ?? '')

    if (def && ['li', 'aside', 'div', 'p'].includes(def.name) && DomUtils.textContent(def).trim()) {
      notes.set(ref, def)
      definitions.add(def)

      if (ref.attribs.id) {
        refIds.add(ref.attribs.id)
      }
    }
  }

  for (const anchor of anchors) {
    if (refIds.has(fragment(anchor.attribs.href) ?? '')) {
      backlinks.add(anchor)
    }
  }

  return { panels, questions, notes, definitions, backlinks }
}
