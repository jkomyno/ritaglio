import { readBoundedText } from '../internal/text'
import { XToMarkdownError } from './types'

const DEFAULT_TIMEOUT_MS = 5_000
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024

export type FxEmbedFetch = (input: string, init?: RequestInit) => Promise<Response>

export interface FxEmbedFetchOptions {
  fetch?: FxEmbedFetch
  timeoutMs?: number
}

export async function fetchFxEmbedJson(
  url: string,
  parentSignal: AbortSignal,
  options: FxEmbedFetchOptions = {},
): Promise<unknown> {
  const fetchImpl = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = DEFAULT_MAX_BYTES
  const unavailableStatuses = [401, 403, 404, 410]
  const controller = new AbortController()

  let timedOut = false
  const abortFromParent = () => controller.abort(parentSignal.reason)

  if (parentSignal.aborted) {
    abortFromParent()
  } else {
    parentSignal.addEventListener('abort', abortFromParent, { once: true })
  }

  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ritaglio',
      },
      redirect: 'manual',
      signal: controller.signal,
    })

    if (unavailableStatuses.includes(response.status)) {
      throw new XToMarkdownError('content_unavailable', 'The public post is unavailable.')
    }

    if (response.status === 429) {
      throw new XToMarkdownError('upstream_rate_limited', 'FxEmbed is temporarily rate limited.')
    }

    if (!response.ok) {
      throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an unsuccessful response.')
    }

    if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an incompatible response.')
    }

    const declaredLength = Number(response.headers.get('content-length'))

    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an oversized response.')
    }

    if (!response.body) {
      throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an empty response.')
    }

    const json = await readBoundedText(
      response.body,
      maxBytes,
      () => new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an oversized response.'),
    )

    return JSON.parse(json)
  } catch (error) {
    if (error instanceof XToMarkdownError) {
      throw error
    }

    if (timedOut) {
      throw new XToMarkdownError('upstream_timeout', 'FxEmbed exceeded the response deadline.')
    }

    if (parentSignal.aborted) {
      throw parentSignal.reason ?? error
    }

    if (error instanceof SyntaxError) {
      throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned invalid JSON.')
    }

    throw new XToMarkdownError('upstream_unavailable', 'FxEmbed could not be reached.')
  } finally {
    clearTimeout(timeout)
    parentSignal.removeEventListener('abort', abortFromParent)
  }
}
