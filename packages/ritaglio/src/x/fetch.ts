import { XToMarkdownError } from './types'

const DEFAULT_TIMEOUT_MS = 5_000
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024

export type FxEmbedFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface FxEmbedFetchOptions {
  fetch?: FxEmbedFetch
  timeoutMs?: number
  maxBytes?: number
}

export async function fetchFxEmbedJson(
  url: string,
  parentSignal: AbortSignal,
  options: FxEmbedFetchOptions = {},
): Promise<unknown> {
  const fetchImpl = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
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

    const bytes = await readBoundedBody(response, maxBytes)

    return JSON.parse(new TextDecoder().decode(bytes))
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

async function readBoundedBody(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an empty response.')
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []

  let total = 0

  while (true) {
    // eslint-disable-next-line no-await-in-loop -- A stream reader consumes chunks in order.
    const { done, value } = await reader.read()

    if (done) {
      break
    }

    total += value.byteLength

    if (total > maxBytes) {
      // eslint-disable-next-line no-await-in-loop -- Cancel the reader before reporting overflow.
      await reader.cancel()
      throw new XToMarkdownError('upstream_unavailable', 'FxEmbed returned an oversized response.')
    }

    chunks.push(value)
  }

  const bytes = new Uint8Array(total)

  let offset = 0

  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  return bytes
}
