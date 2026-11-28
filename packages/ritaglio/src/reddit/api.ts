import { RedditError } from './error'
import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import type { Session } from '../internal/request'

export type RedditSource = 'reddit' | 'arctic-shift'

export interface ExtractRedditOptions {
  source?: RedditSource
  env?: { readonly REDDIT_ACCESS_TOKEN?: string | undefined } | Readonly<Record<string, string | undefined>>
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  signal?: AbortSignal
  timeoutMs?: number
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

const MAX_BYTES = 2 * 1024 * 1024

export function providerName(source: RedditSource): string {
  return source === 'arctic-shift' ? 'Arctic Shift' : 'Reddit'
}

export async function readPost(
  session: Session,
  id: string,
  source: RedditSource,
  token: string | undefined,
): Promise<Record<string, unknown>> {
  const archive = source === 'arctic-shift'
  const provider = providerName(source)
  const credential = archive ? undefined : token
  const origin = archive
    ? 'https://arctic-shift.photon-reddit.com'
    : credential
      ? 'https://oauth.reddit.com'
      : 'https://www.reddit.com'
  const endpoint = archive
    ? '/api/posts/ids?ids=' + id + '&md2html=true'
    : (credential ? '/api/info/' : '/api/info.json') + '?raw_json=1&id=t3_' + id
  const { text } = await session.read(origin + endpoint, {
    accept: 'application/json',
    maxBytes: MAX_BYTES,
    headers: credential ? { Authorization: 'Bearer ' + credential } : undefined,
  })
  const document = asRecord(parseJson(text))
  const entries = archive ? document?.data : document?.kind === 'Listing' && asRecord(document.data)?.children

  if (!Array.isArray(entries)) {
    throw new RedditError('invalid_document', 'Invalid ' + provider + ' post listing.')
  }

  if (!entries.length) {
    throw new RedditError('unavailable', provider + ' returned no post.')
  }

  for (const entry of entries) {
    const record = asRecord(entry)
    const post = archive ? record : record?.kind === 't3' && asRecord(record.data)

    if (post && post.id === id) {
      const { _meta: archiveMetadata } = post

      if (archive && asRecord(archiveMetadata)?.wasDeletedLater === true) {
        throw new RedditError('unavailable', 'The archived post was subsequently deleted.')
      }

      return post
    }
  }

  throw new RedditError('invalid_document', provider + ' returned a different post.')
}
