import { fetchFxEmbedJson, type FxEmbedFetch } from './fetch'
import { serializeXContent } from './markdown'
import { asRecord } from '../internal/record'
import { normalizeStatus } from './normalize'
import { selfReplies } from './thread'
import { parseXPostUrl } from './url'
import { XToMarkdownError, type XContentDocument } from './types'

export { parseXPostUrl } from './url'
export {
  XToMarkdownError,
  type XToMarkdownErrorCode,
  type XContentDocument,
  type XPostReference,
  type XContentMedia,
} from './types'

export interface ExtractXOptions {
  fetch?: FxEmbedFetch
  signal?: AbortSignal
  mode?: 'thread' | 'post'
  timeoutMs?: number
}

export interface XExtraction {
  thread: 'returned' | 'unavailable' | 'not_requested'
  posts: XContentDocument[]
  markdown: string
}

export async function extractX(url: string, options: ExtractXOptions = {}): Promise<XExtraction> {
  const reference = parseXPostUrl(url)
  const signal = options.signal ?? new AbortController().signal

  signal.throwIfAborted()
  const route = options.mode === 'post' ? 'status' : 'thread'
  const body = asRecord(await fetchFxEmbedJson(`https://api.fxtwitter.com/2/${route}/${reference.id}`, signal, options))

  if ([401, 403, 404, 410].some((code) => body?.code === code)) {
    throw new XToMarkdownError('content_unavailable', 'The public post is unavailable.')
  }

  if (body?.code === 429) {
    throw new XToMarkdownError('upstream_rate_limited', 'FxEmbed is temporarily rate limited.')
  }

  const status = asRecord(body?.status)

  if (body?.code !== 200 || !status || status.id !== reference.id) {
    throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an incompatible post.')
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
}
