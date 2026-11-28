import { XError } from './error'
import { serializeXContent } from './markdown'
import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import { runExtraction, type ReadRequest, type Source } from '../internal/request'
import { normalizeStatus } from './normalize'
import { selfReplies } from './thread'
import { parseXPostUrl } from './url'

import type { XContentDocument } from './types'

export { parseXPostUrl } from './url'
export { XError, X_ERROR_CODES, type XErrorCode } from './error'
export type { XContentDocument, XPostReference, XContentMedia } from './types'

export interface ExtractXOptions {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  signal?: AbortSignal
  mode?: 'thread' | 'post'
  timeoutMs?: number
}

export interface XExtraction {
  thread: 'returned' | 'unavailable' | 'not_requested'
  posts: XContentDocument[]
  markdown: string
}

const FXEMBED: Source = { name: 'FxEmbed', error: XError }
// Article entities are keyed by their entity IDs.
const FXEMBED_JSON = { maps: new Set(['entityMap']) }
const UNAVAILABLE = new Set([401, 403, 404, 410])
const POST: ReadRequest = {
  accept: 'application/json',
  contentTypes: ['application/json'],
  maxBytes: 2 * 1024 * 1024,
  // FxEmbed answers 401 and 403 for protected or suspended accounts: the post is not public.
  reject: ({ status }) =>
    UNAVAILABLE.has(status) ? new XError('unavailable', 'The public post is unavailable.', { status }) : undefined,
}

/**
 * Extracts a public X post, article, or same-author thread as Markdown.
 *
 * @throws {XError} With a code from `X_ERROR_CODES`: `invalid_url` before any request, `unavailable` for a deleted
 * or protected post, `unsupported_content` for a post without renderable content, or a shared transport code.
 */
export async function extractX(url: string, options: ExtractXOptions = {}): Promise<XExtraction> {
  const reference = parseXPostUrl(url)
  const route = options.mode === 'post' ? 'status' : 'thread'

  return runExtraction(FXEMBED, options, async (session) => {
    const { text } = await session.read(`https://api.fxtwitter.com/2/${route}/${reference.id}`, POST)
    const body = asRecord(parseJson(text, FXEMBED_JSON))
    const code = typeof body?.code === 'number' ? body.code : undefined

    if (code !== undefined && UNAVAILABLE.has(code)) {
      throw new XError('unavailable', 'The public post is unavailable.', { status: code })
    }

    if (code === 429) {
      throw new XError('rate_limited', 'FxEmbed is temporarily rate limited.', { status: code })
    }

    const status = asRecord(body?.status)

    if (!body || code !== 200 || !status || status.id !== reference.id) {
      throw new XError('invalid_document', 'FxEmbed returned an incompatible post.')
    }

    const posts = [normalizeStatus(status, reference)]
    const thread =
      route === 'status'
        ? 'not_requested'
        : Array.isArray(body.thread) && typeof asRecord(status.author)?.id === 'string'
          ? 'returned'
          : 'unavailable'

    if (thread === 'returned') {
      for (const reply of selfReplies(status, body.thread)) {
        posts.push(normalizeStatus(reply.status, { id: reply.id, canonicalUrl: 'https://x.com/i/status/' + reply.id }))
      }
    }

    return { posts, thread, markdown: posts.map(serializeXContent).join('\n---\n\n') }
  })
}
