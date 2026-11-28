import { webUrl } from '../internal/url'
import { DomUtils, ElementType, parseDocument } from 'htmlparser2'
import { renderContent, type HtmlMarkdown } from '../internal/html-markdown/render'

import type { Element } from '../internal/html-markdown/dom'

function xmlBase(node: Element, documentUrl: string, fallback = documentUrl): string {
  const bases: string[] = []

  let current: Element | undefined = node

  while (current) {
    if (current.attribs['xml:base']) {
      bases.unshift(current.attribs['xml:base'])
    }

    current = current.parent?.type === ElementType.Tag ? current.parent : undefined
  }

  return bases.length ? bases.reduce((base, value) => webUrl(value, base) ?? base, documentUrl) : fallback
}

export function readEntry(
  xml: string,
  feedUrl: string,
  urls: string[],
  title: string,
): (HtmlMarkdown & { title: string }) | undefined {
  const doc = parseDocument(xml, { xmlMode: true })
  const entries = DomUtils.findAll((n) => n.name === 'entry' || n.name === 'item', doc.children)
  const identities = new Set(urls.map((u) => u.split('#')[0]))

  for (const entry of entries) {
    const fields = entry.children.filter((n): n is Element => n.type === ElementType.Tag)
    const href = fields
      .filter(
        (n) =>
          (n.name === 'link' && (!n.attribs.rel || n.attribs.rel === 'alternate')) ||
          (n.name === 'guid' && n.attribs.isPermaLink !== 'false'),
      )
      .map((n) => webUrl(n.attribs.href || DomUtils.textContent(n).trim(), xmlBase(n, feedUrl)))
      .find((u) => u && identities.has(u.split('#')[0]))

    if (!href) {
      continue
    }

    const content = fields.find(
      (n) => n.name === 'content:encoded' || (n.name === 'content' && ['html', 'xhtml'].includes(n.attribs.type)),
    )

    if (content && !content.attribs.src) {
      const html = content.attribs.type === 'xhtml' ? DomUtils.getInnerHTML(content) : DomUtils.textContent(content)
      const base = xmlBase(content, feedUrl, href)
      const field = fields.find((n) => n.name === 'title')
      const entryTitle = (field && DomUtils.textContent(field).trim()) || title
      const result = renderContent(parseDocument(html).children, base, href, entryTitle)

      if (result.markdown) {
        return { ...result, title: entryTitle }
      }
    }
  }

  return undefined
}
