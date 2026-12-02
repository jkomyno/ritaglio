import { formatDestination } from '../internal/markdown'
import { number, parse, transform } from '../internal/parse'
import { runExtraction } from '../internal/request'
import { webUrl } from '../internal/url'
import { readItem } from './api'
import { HackerNewsError } from './error'
import { escapeText, renderBody } from './markdown'
import { hackerNewsPermalink, matchHackerNewsUrl } from './url'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'
import type { ItemPayload } from './payload'

export { HackerNewsError, HACKERNEWS_ERROR_CODES, type HackerNewsErrorCode } from './error'

/** Settings for Hacker News. The router accepts them under `hackernews`. */
export interface HackerNewsSettings {
  /** Maximum replies to retain, in breadth-first order. A non-negative safe integer. Default: 50. */
  readonly maxComments?: number | undefined
}

export interface ExtractHackerNewsOptions extends CommonOptions, HackerNewsSettings {}

export interface HackerNewsComment {
  id: string
  author: string | undefined
  publishedAt: string
  /** Top-level replies have depth 0. */
  depth: number
  /** The comment body, excluding its author and replies. */
  markdown: string
  children: HackerNewsComment[]
}

export interface HackerNewsExtraction extends ExtractionEnvelope<'hackernews'> {
  id: string
  /** Jobs and polls are read as stories. */
  kind: 'story' | 'comment'
  author: string | undefined
  /** Algolia omits the score for comments. */
  points: number | undefined
  publishedAt: string
  /** Total replies returned by Algolia, before `maxComments` is applied. */
  commentCount: number
  comments: HackerNewsComment[]
  destinationUrl?: string | undefined
}

const DEFAULT_MAX_COMMENTS = 50

const commentLimit = transform(number, (limit) => (Number.isSafeInteger(limit) && limit >= 0 ? limit : undefined))

function parseMaxComments(input: unknown): number {
  const setting = parse(commentLimit, input === undefined ? DEFAULT_MAX_COMMENTS : input)

  if (setting.issues) {
    throw new HackerNewsError('invalidOptions', 'Expected maxComments to be a non-negative safe integer.')
  }

  return setting.value
}

function itemKind(type: string): HackerNewsExtraction['kind'] | undefined {
  switch (type) {
    case 'story':
    case 'job':
    case 'poll':
      return 'story'
    case 'comment':
      return 'comment'
    default:
      return undefined
  }
}

function isUnavailable(item: ItemPayload): boolean {
  return item.dead || item.deleted || (item.type === 'comment' && !item.text?.trim())
}

function keepReplies(item: ItemPayload, limit: number): { kept: Set<ItemPayload>; count: number } {
  const queue = item.children.slice()
  const kept = new Set<ItemPayload>()

  for (const reply of queue) {
    if (kept.size < limit) {
      kept.add(reply)
    }

    for (const child of reply.children) {
      queue.push(child)
    }
  }

  return { kept, count: queue.length }
}

function byline(author: string | undefined, publishedAt: string, permalink: string): string {
  return escapeText(author || 'Unknown author') + ' · [' + publishedAt + '](' + formatDestination(permalink) + ')'
}

function renderReplies(
  children: ItemPayload[],
  kept: ReadonlySet<ItemPayload>,
  links: Set<string>,
  blocks: string[],
): HackerNewsComment[] {
  const comments: HackerNewsComment[] = []
  const pending: { reply: ItemPayload; siblings: HackerNewsComment[]; depth: number }[] = []

  function enqueue(replies: ItemPayload[], siblings: HackerNewsComment[], depth: number) {
    for (let index = replies.length - 1; index >= 0; index--) {
      const reply = replies[index]

      if (kept.has(reply)) {
        pending.push({ reply, siblings, depth })
      }
    }
  }

  enqueue(children, comments, 0)

  for (let node = pending.pop(); node; node = pending.pop()) {
    const { reply, siblings, depth } = node
    const permalink = hackerNewsPermalink(reply.id)
    const hidden = isUnavailable(reply)
    const author = hidden ? undefined : reply.author
    const body = hidden ? '*Comment unavailable.*' : reply.text ? renderBody(reply.text, permalink, links) : ''
    const comment: HackerNewsComment = {
      id: reply.id,
      author,
      publishedAt: reply.createdAtI,
      depth,
      markdown: body,
      children: [],
    }
    const indent = '  '.repeat(depth)

    siblings.push(comment)
    blocks.push(indent + '- ' + byline(author, reply.createdAtI, permalink))

    if (body) {
      blocks.push(
        body
          .split('\n')
          .map((line) => (line ? indent + '  ' + line : ''))
          .join('\n'),
      )
    }

    enqueue(reply.children, comment.children, depth + 1)
  }

  return comments
}

function extraction(item: ItemPayload, limit: number): HackerNewsExtraction {
  const { id, author, points, createdAtI: publishedAt } = item
  const kind = itemKind(item.type)

  if (!kind) {
    throw new HackerNewsError('invalidDocument', 'Expected a Hacker News story, job, poll, or comment.')
  }

  if (isUnavailable(item)) {
    throw new HackerNewsError('unavailable', 'The Hacker News item is dead or deleted.')
  }

  const canonicalUrl = hackerNewsPermalink(id)
  const title =
    item.title?.replace(/\s+/g, ' ').trim() ||
    (author ? author + ' on Hacker News' : (kind === 'story' ? 'Story' : 'Comment') + ' on Hacker News')
  const destinationUrl = kind === 'story' ? webUrl(item.url) : undefined
  const links = new Set<string>()
  const blocks = ['# ' + escapeText(title), byline(author, publishedAt, canonicalUrl)]

  if (destinationUrl) {
    links.add(destinationUrl)
    blocks.push('[Linked story](' + formatDestination(destinationUrl) + ')')
  }

  if (item.text) {
    const body = renderBody(item.text, canonicalUrl, links)

    if (body) {
      blocks.push(body)
    }
  }

  const { kept, count } = keepReplies(item, limit)
  const comments = renderReplies(item.children, kept, links, blocks)

  if (kept.size < count) {
    blocks.push('Showing ' + kept.size + ' of ' + count + ' comments (maxComments).')
  }

  return {
    source: 'hackernews',
    canonicalUrl,
    citationUrl: canonicalUrl,
    title,
    markdown: blocks.join('\n\n') + '\n',
    links: [...links],
    images: [],
    id,
    kind,
    author,
    points,
    publishedAt,
    commentCount: count,
    comments,
    destinationUrl,
  }
}

/** Reads one public Hacker News story or comment and its replies from Algolia without credentials. */
export async function extractHackerNews(
  url: string,
  options: ExtractHackerNewsOptions = {},
): Promise<HackerNewsExtraction> {
  const id = matchHackerNewsUrl(url)?.id

  if (!id) {
    throw new HackerNewsError('invalidUrl', 'Expected a Hacker News item URL with a numeric id.')
  }

  const limit = parseMaxComments(options.maxComments)

  return runExtraction({ name: 'Hacker News via Algolia', error: HackerNewsError }, options, async (session) => {
    const item = await readItem(session, id)

    return extraction(item, limit)
  })
}
