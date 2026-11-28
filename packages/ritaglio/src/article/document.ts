import { DomUtils, ElementType, parseDocument } from 'htmlparser2'

import { articleMetadata, pageEntity, type ArticleMetadata } from './metadata'

export type Element = NonNullable<ReturnType<typeof DomUtils.findOne>>
export type Child = Element['children'][number]

export function webUrl(raw: string | undefined, base?: string): string | undefined {
  if (!raw?.trim() || !URL.canParse(raw, base)) {
    return undefined
  }

  const url = new URL(raw, base)

  return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
}

const excluded = new Set([
  'nav',
  'footer',
  'script',
  'style',
  'template',
  'noscript',
  'button',
  'form',
  'dialog',
  'iframe',
  'head',
])
const clutter =
  /(?:^|\s)(?:toc|sidebar|quicklinks|related-posts|share-buttons|social-share|image-modal|blog-labels|sr-only|visually-hidden|code-toolbar-buttons|linenos?|linenodiv)(?:$|\s)/i

export function omit(node: Element): boolean {
  const a = node.attribs

  return (
    excluded.has(node.name) ||
    a.hidden !== undefined ||
    a['aria-hidden'] === 'true' ||
    /^(navigation|banner|contentinfo|dialog|complementary)$/.test(a.role ?? '') ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(a.style ?? '') ||
    clutter.test((a.class ?? '') + ' ' + (a.id ?? ''))
  )
}

// Recommendation cards sometimes sit inside the article itself. Keep prose
// under the same heading when the section contains more than a list of links.
function articleNodes(root: Element): Child[] {
  if (root.name !== 'article') {
    return [root]
  }

  const last = root.children.findLast((n) => n.type === ElementType.Tag)
  const heading = last?.type === ElementType.Tag && DomUtils.findOne((n) => /^h[2-6]$/.test(n.name), last.children)

  if (
    last?.type !== ElementType.Tag ||
    !heading ||
    !/^(keep reading|related articles|related posts)$/i.test(DomUtils.textContent(heading).trim())
  ) {
    return [root]
  }

  const links = DomUtils.findAll((n) => n.name === 'a', last.children)
  const linkText = DomUtils.textContent(heading) + links.map((link) => DomUtils.textContent(link)).join('')

  return links.length >= 2 && linkText.replace(/\s+/g, '') === DomUtils.textContent(last).replace(/\s+/g, '')
    ? root.children.filter((n) => n !== last)
    : [root]
}

export interface Page extends ArticleMetadata {
  nodes: Child[]
  title: string
  canonicalUrl: string
  base: string
  feedUrl?: string
}

// Aggregate prose once. Prefer a declared body that covers most of the article,
// and use paragraph density to find prose in older, div-only layouts.
export function parsePage(html: string, url: string): Page {
  const doc = parseDocument(html)
  const head = DomUtils.findOne((n) => n.name === 'head', doc.children)
  const body = DomUtils.findOne((n) => n.name === 'body', doc.children)
  const elements = head ? DomUtils.findAll(() => true, head.children) : []
  const base = webUrl(elements.find((n) => n.name === 'base')?.attribs.href, url) ?? url
  const link = (rel: string, feed = false) =>
    elements.find(
      (n) =>
        n.name === 'link' &&
        n.attribs.rel?.toLowerCase().split(/\s+/).includes(rel) &&
        (!feed || /^application\/(?:rss|atom)\+xml(?:;|$)/i.test(n.attribs.type ?? '')),
    )
  const canonicalUrl = webUrl(link('canonical')?.attribs.href, base) ?? url
  const candidates: { node: Element; score: number; rank: number; declaredBodies: number }[] = []

  let heading = ''
  let headingRank = -1
  let declaredBodies = 0

  function measure(node: Child, linked: boolean, scope: number): number {
    if (node.type === ElementType.Text) {
      return linked ? 0 : node.data.trim().length
    }

    if (node.type !== ElementType.Tag || omit(node)) {
      return 0
    }

    // A highlighter's line wrappers cannot serve as the document body.
    if (node.name === 'pre') {
      return linked ? 0 : DomUtils.textContent(node).trim().length
    }

    const start = declaredBodies
    const headingScope = node.name === 'article' ? 2 : node.name === 'main' ? Math.max(1, scope) : scope

    let score = 0

    for (const child of node.children) {
      score += measure(child, linked || node.name === 'a', headingScope)
    }

    if (node.name === 'h1' && headingScope > headingRank) {
      headingRank = headingScope
      heading = DomUtils.textContent(node).trim()
    }

    if (node.name === 'p' && score > 20) {
      score += 100
    }

    const declared =
      node.attribs.itemprop?.split(/\s+/).includes('articleBody') ||
      /(?:^|\s)(?:post-content|entry-content|article-body|prose)(?:\s|$)/.test(node.attribs.class ?? '')
    const rank = declared
      ? 3
      : node.name === 'article'
        ? 2
        : node.name === 'main' || node.attribs.role === 'main'
          ? 1
          : 0

    if (declared) {
      declaredBodies++
    }

    if (rank || ['body', 'div', 'section'].includes(node.name)) {
      candidates.push({ node, score, rank, declaredBodies: declaredBodies - start })
    }

    return score
  }

  for (const child of body ? [body] : doc.children) {
    measure(child, false, 0)
  }

  let best: (typeof candidates)[number] | undefined

  // Postorder breaks ties toward the inner container. A small sidebar or
  // one of several prose sections must not replace the full main column.
  const total = candidates.reduce((max, c) => Math.max(max, c.score), 0)

  for (const c of candidates) {
    if (c.score < total * 0.55 || (c.rank === 3 && c.declaredBodies < declaredBodies)) {
      continue
    }

    if (!best || c.rank > best.rank || (c.rank === best.rank && c.score > best.score * 1.12)) {
      best = c
    }
  }

  const root = best?.node ?? body
  const title = (
    heading ||
    elements.find((n) => n.attribs.property === 'og:title')?.attribs.content ||
    elements.filter((n) => n.name === 'title').map((n) => DomUtils.textContent(n))[0] ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim()
  const entity = pageEntity(
    DomUtils.findAll(
      (n) => n.name === 'script' && n.attribs.type?.toLowerCase() === 'application/ld+json',
      doc.children,
    ),
    title,
    canonicalUrl,
  )

  let nodes = root ? articleNodes(root) : doc.children
  let byline: string[] = []

  // A book listing can surround its synopsis and author profiles with several
  // responsive copies of its checkout. Keep the publisher's editorial sections.
  if ([entity.entry?.['@type']].flat().includes('Book')) {
    const sections = DomUtils.findAll(
      (n) => n.attribs.class?.split(/\s+/).includes('product-page-section') ?? false,
      nodes,
    )
    const details = DomUtils.findOne(
      (n) => n.attribs.class?.split(/\s+/).includes('title-and-meta-cell') ?? false,
      nodes,
    )

    if (sections.length && details) {
      nodes = [details, ...sections]
      DomUtils.removeSubsets(nodes)
      const authors = DomUtils.findOne(
        (n) => n.attribs.class?.split(/\s+/).includes('product-authors') ?? false,
        details.children,
      )

      byline = (authors?.children ?? [])
        .filter((n) => n.type === ElementType.Tag && n.name === 'a')
        .map((n) => DomUtils.textContent(n).trim())
        .filter(Boolean)
    }
  }

  return {
    ...articleMetadata(
      elements,
      entity,
      DomUtils.findOne((n) => n.name === 'html', doc.children)?.attribs.lang,
      byline,
    ),
    nodes,
    title,
    base,
    canonicalUrl,
    feedUrl: webUrl(link('alternate', true)?.attribs.href, base),
  }
}
