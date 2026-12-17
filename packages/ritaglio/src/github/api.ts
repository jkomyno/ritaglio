import { GitHubError } from './error'
import { retryAfterMs, type ReadRequest, type Session, type Source } from '../internal/request'

export const GITHUB: Source = { name: 'GitHub', error: GitHubError }

const MAX_BYTES = 8 * 1024 * 1024

type Resource = 'repository' | 'root' | 'readme' | 'languages'

export function apiClient(
  session: Session,
  token: string | undefined,
): (path: string, accept: string, resource?: Resource) => Promise<string | undefined> {
  const headers: Record<string, string> = { 'X-GitHub-Api-Version': '2022-11-28' }

  if (token) {
    headers.Authorization = 'Bearer ' + token
  }

  return async (path, accept, resource) => {
    const url = 'https://api.github.com' + path
    const request: ReadRequest = {
      accept,
      headers,
      maxBytes: MAX_BYTES,
      reject: (response) => reject(response, resource),
    }

    if (resource === 'readme') {
      return (await session.readOptional(url, request))?.text
    }

    return (await session.read(url, request)).text
  }
}

/**
 * Reads files from GitHub's raw host, which does not count against the API rate limit. It never sends the token, since
 * public files do not need it.
 */
export function rawClient(session: Session): (url: string) => Promise<string> {
  return async (url) => (await session.read(url, { accept: '*/*', maxBytes: MAX_BYTES })).text
}

function reject(response: Response, resource?: Resource): GitHubError | undefined {
  const { status, headers } = response

  if (status === 404 && resource) {
    return new GitHubError('unavailable', 'The public repository or its default branch is unavailable.', { status })
  }

  if (resource === 'root' && status === 409) {
    return new GitHubError('emptyRepository', 'The repository has no commits.', { status })
  }

  if (status === 403 && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after'))) {
    return new GitHubError('rateLimited', 'GitHub rate limited the request.', {
      status,
      retryAfterMs: retryAfterMs(headers),
    })
  }

  return undefined
}
