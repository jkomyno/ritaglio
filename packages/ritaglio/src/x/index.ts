import { fetchFxEmbedJson, type FxEmbedFetch } from './fetch'
import { serializeXContent } from './markdown'
import { asRecord, normalizeStatus } from './normalize'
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
  timeoutMs?: number
}

export interface XExtraction {
  posts: XContentDocument[]
  markdown: string
}

export async function extractX(url: string, options: ExtractXOptions = {}): Promise<XExtraction> {
  const reference = parseXPostUrl(url)
  const signal = options.signal ?? new AbortController().signal

  signal.throwIfAborted()
  const body = asRecord(await fetchFxEmbedJson('https://api.fxtwitter.com/2/status/' + reference.id, signal, options))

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

  const post = normalizeStatus(status, reference)

  return { posts: [post], markdown: serializeXContent(post) }
}
