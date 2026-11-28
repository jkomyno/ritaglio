import { GitHubError } from './error'
import type { ReadRequest, Session, Source } from '../internal/request'

export interface ExtractGitHubOptions {
  env?: { readonly GH_TOKEN?: string | undefined } | Readonly<Record<string, string | undefined>>
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  signal?: AbortSignal
  timeoutMs?: number
}

export const repositoryName: RegExp = /^[\w-]+\/[\w.-]+$/

export function repositoryFromUrl(input: string): string {
  const url = URL.canParse(input) ? new URL(input) : undefined
  const name = url?.pathname
    .slice(1)
    .replace(/\/$/, '')
    .replace(/\.git$/i, '')

  if (
    !url ||
    !/^https:\/\/(?:www\.)?github\.com\//i.test(input) ||
    url.username ||
    url.password ||
    !name ||
    !repositoryName.test(name)
  ) {
    throw new GitHubError('invalid_url', 'Expected a public GitHub repository URL.')
  }

  return name
}

export const GITHUB: Source = { name: 'GitHub', error: GitHubError }

const MAX_BYTES = 8 * 1024 * 1024

type Resource = 'repository' | 'commit' | 'readme'

export function apiClient(
  session: Session,
  token: string | undefined,
): (path: string, accept: string, resource: Resource) => Promise<string | undefined> {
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

function reject(response: Response, resource: Resource): GitHubError | undefined {
  const { status } = response

  if (status === 404) {
    return new GitHubError('unavailable', 'The public repository or its default branch is unavailable.', { status })
  }

  if (resource === 'commit' && status === 409) {
    return new GitHubError('empty_repository', 'The repository has no commits.', { status })
  }

  if (
    status === 403 &&
    (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'))
  ) {
    return new GitHubError('rate_limited', 'GitHub rate limited the request.', { status })
  }

  return undefined
}
