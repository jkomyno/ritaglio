import { readBoundedText } from '../internal/text'

export type GitHubErrorCode =
  | 'invalid_url'
  | 'repository_unavailable'
  | 'empty_repository'
  | 'rate_limited'
  | 'unauthorized'
  | 'invalid_document'
  | 'response_too_large'
  | 'upstream_failure'
  | 'timeout'

export class GitHubError extends Error {
  constructor(
    public readonly code: GitHubErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'GitHubError'
  }
}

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

export function apiClient(options: ExtractGitHubOptions, signal: AbortSignal) {
  return async (
    path: string,
    accept: string,
    resource: 'repository' | 'commit' | 'readme',
  ): Promise<string | undefined> => {
    const headers = new Headers({ Accept: accept, 'User-Agent': 'ritaglio', 'X-GitHub-Api-Version': '2022-11-28' })

    if (options.env?.GH_TOKEN) {
      headers.set('Authorization', 'Bearer ' + options.env.GH_TOKEN)
    }

    let url = new URL(path, 'https://api.github.com')

    for (let hop = 0; hop <= 3; hop++) {
      // eslint-disable-next-line no-await-in-loop -- A rename can only be followed after checking the redirect destination.
      const response = await (options.fetch ?? fetch)(url.href, { headers, signal, redirect: 'manual' })

      if (!response.ok && response.body) {
        // eslint-disable-next-line no-await-in-loop -- Release the previous response before following a rename.
        await response.body.cancel()
      }

      if ([301, 302, 307, 308].includes(response.status)) {
        const location = response.headers.get('location')
        const next = location && URL.canParse(location, url) ? new URL(location, url) : undefined

        if (!next || next.origin !== 'https://api.github.com' || next.username || next.password) {
          throw new GitHubError('upstream_failure', 'Unexpected GitHub API redirect.')
        }

        url = next
        continue
      }

      if (resource === 'readme' && response.status === 404) {
        return undefined
      }

      if (response.status === 404) {
        throw new GitHubError('repository_unavailable', 'The public repository or its default branch is unavailable.')
      }

      if (resource === 'commit' && response.status === 409) {
        throw new GitHubError('empty_repository', 'The repository has no commits.')
      }

      if (
        response.status === 429 ||
        (response.status === 403 &&
          (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))
      ) {
        throw new GitHubError('rate_limited', 'GitHub rate limited the request.')
      }

      if (response.status === 401 || response.status === 403) {
        throw new GitHubError('unauthorized', 'GitHub denied access.')
      }

      if (!response.ok || !response.body) {
        throw new GitHubError('upstream_failure', 'GitHub returned HTTP ' + response.status)
      }

      return readBoundedText(
        response.body,
        8 * 1024 * 1024,
        () => new GitHubError('response_too_large', 'GitHub response exceeds the document size limit.'),
      )
    }

    throw new GitHubError('upstream_failure', 'Too many GitHub API redirects.')
  }
}
