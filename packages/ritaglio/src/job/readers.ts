import { DomUtils, parseDocument } from 'htmlparser2'
import { descriptionHtml } from '../internal/declared-text'
import { declaredJob } from '../internal/job-posting'
import { linkedData } from '../internal/json-ld'
import { parseJson } from '../internal/json'
import { parse, type Schema } from '../internal/parse'
import { compact } from '../internal/record'
import { webUrl } from '../internal/url'
import { JobError } from './error'

import type { Child, Element } from '../internal/html-markdown/dom'
import type { JobFacts } from '../internal/job-facts'
import type { Session } from '../internal/request'

/** What one reader learns about a posting. Every field is optional, because readers' findings are merged. */
export interface Finding extends Partial<JobFacts> {
  title?: string
  /** The posting's text, as HTML. */
  html?: string
  canonicalUrl?: string
}

export interface ReadContext {
  readonly session: Session
  readonly url: string
  /** The named groups of the board's URL pattern. Empty for a page on no known board. */
  readonly groups: Readonly<Record<string, string>>
}

/** One way to learn about a posting: a board's API, or the posting's page. */
export type Reader = (context: ReadContext) => Promise<Finding>

/** A parsed posting page, with the lookups extractors share. */
export interface PostingPage {
  readonly url: string
  readonly nodes: Child[]
  /** The JSON-LD nodes of the page. */
  readonly linkedData: unknown[]
  /** The content of the first `<meta>` among `keys`, by `name` or `property`. */
  readonly meta: (...keys: string[]) => string | undefined
  /** The first element that passes `test`. */
  readonly find: (test: (element: Element) => boolean) => Element | undefined
}

/** Reads a posting from its parsed page. `undefined` when the page is not one this extractor understands. */
export type PageExtractor = (page: PostingPage) => Finding | undefined

const MAX_PAGE_BYTES = 8 * 1024 * 1024
const MAX_API_BYTES = 4 * 1024 * 1024
const PAGE_TYPES = ['text/html', 'application/xhtml+xml']

/** `findings` as one, the first to state a field winning it. */
export function merge(...findings: Finding[]): Finding {
  const merged: Finding = {}

  // Later findings are assigned first, so a field the first finding states is the one that stays.
  for (const finding of findings.toReversed()) {
    Object.assign(merged, compact(finding))
  }

  return merged
}

/** Runs `readers` together and merges their findings, the first reader's winning a field they share. */
export function all(...readers: Reader[]): Reader {
  return async (context) => merge(...(await Promise.all(readers.map(async (read) => read(context)))))
}

/** Reads a board's JSON API: the endpoint for the posting, the payload's schema, and what the payload says. */
export function api<Payload>(
  endpoint: (groups: Readonly<Record<string, string>>) => string,
  payload: Schema<Payload>,
  find: (payload: Payload, context: ReadContext) => Finding,
): Reader {
  return async (context) => {
    const { text } = await context.session.read(endpoint(context.groups), {
      accept: 'application/json',
      contentTypes: ['application/json'],
      maxBytes: MAX_API_BYTES,
    })
    const parsed = parse(payload, parseJson(text))

    if (parsed.issues) {
      throw new JobError('invalidDocument', 'The job board returned an unexpected posting.')
    }

    return find(parsed.value, context)
  }
}

/** A `JobPosting` in the page's JSON-LD, as most boards and careers pages declare for search engines. */
export const declaredPosting: PageExtractor = (posting) => declaredJob(posting.linkedData)

/** A description long enough to be the posting's whole text, as Gem writes it. */
export const declaredDescription: PageExtractor = (posting) => {
  const html = descriptionHtml(posting.meta('description', 'og:description'))

  return html === undefined ? undefined : { html }
}

/**
 * Reads the posting's page once and asks `extractors` in turn, the first that understands the page winning. Its
 * Open Graph title and canonical URL fill in what the extractor leaves out.
 */
export function page(...extractors: PageExtractor[]): Reader {
  return async ({ session, url }) => {
    const document = await session.read(url, {
      accept: PAGE_TYPES.join(', '),
      contentTypes: PAGE_TYPES,
      maxBytes: MAX_PAGE_BYTES,
      charset: 'html',
      redirects: 'anyOrigin',
    })
    const nodes = parseDocument(document.text).children
    const head = DomUtils.findAll(
      (node) => node.name === 'meta' || node.name === 'link' || node.name === 'title',
      nodes,
    )
    const meta = (...keys: string[]) =>
      keys
        .flatMap((key) =>
          head.filter(
            (node) => node.name === 'meta' && (node.attribs.property || node.attribs.name)?.toLowerCase() === key,
          ),
        )
        .map((node) => node.attribs.content?.trim())
        .find(Boolean)
    const posting: PostingPage = {
      url: document.url,
      nodes,
      linkedData: linkedData(nodes),
      meta,
      find: (test) => DomUtils.findOne(test, nodes) ?? undefined,
    }
    const canonical = head.find((node) => node.name === 'link' && node.attribs.rel?.toLowerCase() === 'canonical')

    return merge(extractors.map((extract) => extract(posting)).find((finding) => finding !== undefined) ?? {}, {
      title:
        meta('og:title') ??
        head
          .find((node) => node.name === 'title')
          ?.children.map(DomUtils.textContent)
          .join('')
          .trim(),
      canonicalUrl: webUrl(canonical?.attribs.href, document.url) ?? document.url,
    })
  }
}

/** The posting page of a board that declares a `JobPosting`, or a long description when it declares none. */
export const declaredPage: Reader = page(declaredPosting, declaredDescription)
