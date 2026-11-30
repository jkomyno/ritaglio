import { RedditError } from './error'
import { submissionPayload } from './payload'
import { parseJson } from '../internal/json'
import { array, boolean, literal, object, parse, string, transform, unknown, withDefault } from '../internal/parse'
import type { Schema } from '../internal/parse'
import type { SubmissionPayload } from './payload'
import type { Session } from '../internal/request'

/** Where a Reddit submission is read from: Reddit's API, or the Arctic Shift archive. */
export type RedditProvider = 'reddit' | 'arcticShift'

const MAX_BYTES = 2 * 1024 * 1024

/** The archive answers with `{ data: [post] }`. */
const archiveListing: Schema<unknown[]> = transform(object({ data: array(unknown) }), ({ data }) => data)
/** Reddit answers with a `Listing` of `{ kind, data }` wrappers, and `t3` marks a submission. */
const apiListing: Schema<unknown[]> = transform(
  object({ kind: literal('Listing'), data: object({ children: array(unknown) }) }),
  ({ data }) => data.children,
)
const apiEntry: Schema<{ data: unknown }> = transform(object({ kind: literal('t3'), data: unknown }), ({ data }) => ({
  data,
}))
/** What picks a submission out of a listing and says whether the archive saw it deleted afterwards. */
const postIdentity: Schema<{ id: string; meta: { wasDeletedLater: boolean } | undefined }> = transform(
  object({
    id: string,
    _meta: withDefault(object({ wasDeletedLater: withDefault(boolean, false) }), undefined),
  }),
  ({ id, _meta }) => ({ id, meta: _meta }),
)

export function providerName(source: RedditProvider): string {
  return source === 'arcticShift' ? 'Arctic Shift' : 'Reddit'
}

export async function readPost(
  session: Session,
  id: string,
  source: RedditProvider,
  token: string | undefined,
): Promise<SubmissionPayload> {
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
  const listing = parse(archive ? archiveListing : apiListing, parseJson(text))

  if (listing.issues) {
    throw new RedditError('invalidDocument', 'Invalid ' + provider + ' post listing.')
  }

  if (!listing.value.length) {
    throw new RedditError('unavailable', provider + ' returned no post.')
  }

  for (const entry of listing.value) {
    const post = archive ? entry : parse(apiEntry, entry).value?.data
    const identity = parse(postIdentity, post).value

    if (identity?.id === id) {
      if (archive && identity.meta?.wasDeletedLater) {
        throw new RedditError('unavailable', 'The archived post was subsequently deleted.')
      }

      const submission = parse(submissionPayload, post)

      if (submission.issues) {
        throw new RedditError('invalidDocument', 'Invalid Reddit submission.')
      }

      return submission.value
    }
  }

  throw new RedditError('invalidDocument', provider + ' returned a different post.')
}
