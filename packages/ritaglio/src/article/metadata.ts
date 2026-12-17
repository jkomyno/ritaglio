import { DomUtils, parseDocument } from 'htmlparser2'
import { webUrl } from '../internal/url'
import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import type { Element } from '../internal/html-markdown/dom'
import type { ArticleErrorPage } from './error'

export interface ArticleMetadata {
  authors: string[]
  publishedAt?: string
  language?: string
  description?: string
  thumbnailUrl?: string
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function records(scripts: Element[]): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = []

  function add(value: unknown): void {
    if (Array.isArray(value)) {
      value.forEach(add)
      return
    }

    const entry = asRecord(value)

    if (entry) {
      entries.push(entry)

      if (Array.isArray(entry['@graph'])) {
        entry['@graph'].forEach(add)
      }
    }
  }

  for (const script of scripts) {
    try {
      add(parseJson(DomUtils.textContent(script)))
    } catch {
      // Independent JSON-LD scripts may contain malformed publisher data.
    }
  }

  return entries
}

interface PageEntity {
  entries: Record<string, unknown>[]
  entry: Record<string, unknown> | undefined
}

export function pageEntity(scripts: Element[], title: string, url: string): PageEntity {
  const entries = records(scripts)
  const canonical = url.split('#')[0]
  const matches = entries.filter((item) => {
    const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']]

    if (
      !types.some((type) =>
        [
          'Article',
          'NewsArticle',
          'BlogPosting',
          'ReportageNewsArticle',
          'TechArticle',
          'ScholarlyArticle',
          'Book',
          'WebPage',
        ].includes(String(type)),
      )
    ) {
      return false
    }

    const page =
      text(item.url) ??
      text(asRecord(item.mainEntityOfPage)?.['@id']) ??
      text(item.mainEntityOfPage) ??
      text(item['@id'])

    if (page && URL.canParse(page, url)) {
      return new URL(page, url).href.split('#')[0] === canonical
    }

    return !!title && [item.headline, item.name].includes(title)
  })
  const entry = matches.find((item) => ![item['@type']].flat().every((type) => type === 'WebPage')) ?? matches[0]

  return { entry, entries }
}

export function articleMetadata(
  head: Element[],
  { entry, entries }: PageEntity,
  language: string | undefined,
  byline: string[],
  base: string,
): ArticleMetadata {
  const meta = (key: string) =>
    head
      .filter((n) => n.name === 'meta' && (n.attribs.property || n.attribs.name)?.toLowerCase() === key)
      .map((n) => text(n.attribs.content))
      .filter((value): value is string => !!value)
  const authors: string[] = []

  for (const author of Array.isArray(entry?.author) ? entry.author : [entry?.author]) {
    const person = asRecord(author)
    const ref = text(person?.['@id'])
    const name =
      text(author) ?? text(person?.name) ?? (ref && text(entries.find((n) => n['@id'] === ref && n.name)?.name))

    if (name) {
      authors.push(name)
    }
  }

  if (!authors.length) {
    authors.push(...meta('author'), ...meta('article:author'))
  }

  return {
    authors: [...new Set(byline.length ? byline : authors)],
    thumbnailUrl: [
      ...meta('og:image'),
      ...meta('twitter:image'),
      entry?.thumbnailUrl,
      ...[entry?.image].flat().map((image) => asRecord(image)?.url ?? image),
    ]
      .map((raw) => webUrl(raw, base))
      .find(Boolean),
    publishedAt: text(entry?.datePublished) ?? meta('article:published_time')[0],
    language: text(language) ?? text(entry?.inLanguage),
    description: meta('description')[0] ?? meta('og:description')[0] ?? text(entry?.description),
  }
}

/** The fields of `page` that have a value, or `undefined` when none does. */
export function errorPage(page: ArticleErrorPage): ArticleErrorPage | undefined {
  const { title, description, thumbnailUrl } = page
  const known = { ...(title && { title }), ...(description && { description }), ...(thumbnailUrl && { thumbnailUrl }) }

  return Object.keys(known).length ? known : undefined
}

/**
 * The title, description, and image a page declares for link previews, from its Open Graph and Twitter card tags.
 *
 * It ignores `<title>`, because the page a refused request returns is often a block or challenge page whose title
 * names the block, while only the publisher's own template declares preview tags.
 */
export function previewCard(html: string, url: string): ArticleErrorPage | undefined {
  const tags = DomUtils.getElementsByTagName('meta', parseDocument(html).children)
  const meta = (...keys: string[]) =>
    keys
      .flatMap((key) => tags.filter((tag) => (tag.attribs.property || tag.attribs.name)?.toLowerCase() === key))
      .map((tag) => text(tag.attribs.content))
      .find(Boolean)
  const image = meta('og:image', 'og:image:secure_url', 'og:image:url', 'twitter:image', 'twitter:image:src')

  return errorPage({
    title: meta('og:title', 'twitter:title'),
    description: meta('og:description', 'twitter:description'),
    thumbnailUrl: webUrl(image, url),
  })
}
