import { RedditError } from './error'
import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import type { Session } from '../internal/request'

/** Where a Reddit submission is read from: Reddit's API, or the Arctic Shift archive. */
export type RedditProvider = 'reddit' | 'arcticShift'

const MAX_BYTES = 2 * 1024 * 1024

export function providerName(source: RedditProvider): string {
  return source === 'arcticShift' ? 'Arctic Shift' : 'Reddit'
}

export async function readPost(
  session: Session,
  id: string,
  source: RedditProvider,
  token: string | undefined,
): Promise<Record<string, unknown>> {
  const archive = source === 'arcticShift'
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
    throw new RedditError('invalidDocument', 'Invalid ' + provider + ' post listing.')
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

  throw new RedditError('invalidDocument', provider + ' returned a different post.')
}
