import { readBoundedText } from '../internal/text'
import { ArxivError } from './reference'

export type ArxivFetch = (url: string, init?: RequestInit) => Promise<Response>

const HTML_BYTE_LIMIT = 16 * 1024 * 1024

export function readDocument(url: string, fetcher: ArxivFetch, signal: AbortSignal, optional: false): Promise<string>
export function readDocument(
  url: string,
  fetcher: ArxivFetch,
  signal: AbortSignal,
  optional: true,
): Promise<string | undefined>

export async function readDocument(
  url: string,
  fetcher: ArxivFetch,
  signal: AbortSignal,
  optional: boolean,
): Promise<string | undefined> {
  const response = await fetcher(url, {
    headers: { Accept: 'text/html', 'User-Agent': 'ritaglio (https://github.com/jkomyno/ritaglio)' },
    signal,
    redirect: 'error',
  })

  if (response.status === 404 || response.status === 410) {
    if (optional) {
      return undefined
    }

    throw new ArxivError('paper_unavailable', 'arXiv could not find this paper or version.')
  }

  if (response.status === 429) {
    throw new ArxivError('rate_limited', 'arXiv rate limited the request.')
  }

  if (!response.ok) {
    throw new ArxivError('upstream_failure', 'arXiv returned HTTP ' + response.status)
  }

  if (
    !response.body ||
    !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw new ArxivError('invalid_document', 'Expected an arXiv HTML document.')
  }

  return readBoundedText(
    response.body,
    HTML_BYTE_LIMIT,
    () => new ArxivError('response_too_large', 'arXiv HTML exceeds the document size limit.'),
  )
}
