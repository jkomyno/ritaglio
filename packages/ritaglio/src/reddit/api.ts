import { asRecord } from '../internal/record'
import { fetchSameOrigin } from '../internal/request'
import { readBoundedText } from '../internal/text'

export type RedditSource = 'reddit' | 'arctic-shift'

export interface ExtractRedditOptions {
  source?: RedditSource
  env?: { readonly REDDIT_ACCESS_TOKEN?: string | undefined } | Readonly<Record<string, string | undefined>>
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  signal?: AbortSignal
  timeoutMs?: number
}

export type RedditErrorCode =
  | 'invalid_url'
  | 'post_unavailable'
  | 'unauthorized'
  | 'rate_limited'
  | 'invalid_document'
  | 'response_too_large'
  | 'upstream_failure'
  | 'timeout'

export class RedditError extends Error {
  constructor(
    public readonly code: RedditErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RedditError'
  }
}

export const permalink: RegExp = /^\/(?:r\/([\w]+)\/)?comments\/([a-z0-9]+)(?:\/[^/]+)?\/?$/i

export function postId(input: string): string {
  const url = URL.canParse(input) ? new URL(input) : undefined

  if (url?.protocol === 'https:' && !url.port && !url.username && !url.password) {
    const id =
      url.hostname === 'redd.it'
        ? /^\/([a-z0-9]+)\/?$/i.exec(url.pathname)?.[1]
        : /^(?:(?:www|old|new|np)\.)?reddit\.com$/.test(url.hostname) && permalink.exec(url.pathname)?.[2]

    if (id) {
      return id.toLowerCase()
    }
  }

  throw new RedditError('invalid_url', 'Expected a Reddit post permalink or redd.it post URL.')
}

export async function readPost(
  id: string,
  source: RedditSource,
  options: ExtractRedditOptions,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const archive = source === 'arctic-shift'
  const provider = archive ? 'Arctic Shift' : 'Reddit'
  const token = archive ? undefined : options.env?.REDDIT_ACCESS_TOKEN
  const origin = archive
    ? 'https://arctic-shift.photon-reddit.com'
    : token
      ? 'https://oauth.reddit.com'
      : 'https://www.reddit.com'
  const headers = new Headers({
    Accept: 'application/json',
    'User-Agent': 'ritaglio/0.1 (+https://github.com/jkomyno/ritaglio)',
  })

  if (token) {
    headers.set('Authorization', 'Bearer ' + token)
  }

  const endpoint = archive
    ? '/api/posts/ids?ids=' + id + '&md2html=true'
    : (token ? '/api/info/' : '/api/info.json') + '?raw_json=1&id=t3_' + id
  const response = await fetchSameOrigin(
    origin,
    endpoint,
    options.fetch ?? fetch,
    { headers, signal, credentials: 'omit' },
    () => new RedditError('upstream_failure', 'Unexpected ' + provider + ' redirect.'),
  )

  if (response.status === 401 || response.status === 403) {
    throw new RedditError('unauthorized', provider + ' denied access (HTTP ' + response.status + ').')
  }

  if (response.status === 429) {
    throw new RedditError('rate_limited', provider + ' rate limited the request.')
  }

  if (response.status === 404 || response.status === 410) {
    throw new RedditError('post_unavailable', provider + ' could not find the post.')
  }

  if (!response.ok || !response.body) {
    throw new RedditError('upstream_failure', provider + ' returned HTTP ' + response.status)
  }

  const body = await readBoundedText(
    response.body,
    2 * 1024 * 1024,
    () => new RedditError('response_too_large', provider + ' response exceeds 2 MiB.'),
  )
  const document = asRecord(JSON.parse(body))
  const entries = archive ? document?.data : document?.kind === 'Listing' && asRecord(document.data)?.children

  if (!Array.isArray(entries)) {
    throw new RedditError('invalid_document', 'Invalid ' + provider + ' post listing.')
  }

  if (!entries.length) {
    throw new RedditError('post_unavailable', provider + ' returned no post.')
  }

  for (const entry of entries) {
    const record = asRecord(entry)
    const post = archive ? record : record?.kind === 't3' && asRecord(record.data)

    if (post && post.id === id) {
      const { _meta: archiveMetadata } = post

      if (archive && asRecord(archiveMetadata)?.was_deleted_later === true) {
        throw new RedditError('post_unavailable', 'The archived post was subsequently deleted.')
      }

      return post
    }
  }

  throw new RedditError('invalid_document', provider + ' returned a different post.')
}
