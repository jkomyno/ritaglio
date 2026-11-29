import type { GitHubReference, GitHubWorkItemReference, UrlReferenceOf } from '../internal/reference'

export const repositoryName: RegExp = /^[\w-]+\/[\w.-]+$/

function githubUrl(input: string): URL | undefined {
  return /^https:\/\/(?:www\.)?github\.com\//i.test(input) && URL.canParse(input) ? new URL(input) : undefined
}

/** Matches a public GitHub repository URL. Never throws. */
export function matchGitHubRepositoryUrl(input: string): GitHubReference | undefined {
  const url = githubUrl(input)
  const name = url?.pathname
    .slice(1)
    .replace(/\/$/, '')
    .replace(/\.git$/i, '')

  if (!name || !repositoryName.test(name)) {
    return undefined
  }

  return { source: 'github', key: 'github:' + name.toLowerCase(), repository: name }
}

export function matchGitHubWorkItemUrl(input: string): GitHubWorkItemReference | undefined {
  const url = githubUrl(input)
  const [, repository, route, digits, tab] =
    /^\/([^/]+\/[^/]+)\/(issues|pull)\/([1-9]\d*)(?:\/(files|commits|checks|conversation))?\/?$/.exec(
      url?.pathname ?? '',
    ) ?? []
  const number = Number(digits)

  if (
    !url ||
    !repository ||
    !repositoryName.test(repository) ||
    !Number.isSafeInteger(number) ||
    (route === 'issues' && tab)
  ) {
    return undefined
  }

  const kind = route === 'pull' ? 'pullRequest' : 'issue'
  const hash = url.hash
  const anchor =
    /^#issuecomment-[1-9]\d*$/.test(hash) || (kind === 'pullRequest' && /^#discussion_r[1-9]\d*$/.test(hash))
      ? hash.slice(1)
      : undefined
  const key = 'github:' + repository.toLowerCase() + '/' + route + '/' + number + (anchor ? hash : '')

  return { source: 'github', key, repository, kind, number, ...(anchor ? { anchor } : {}) }
}

export function matchGitHubUrl(input: string): UrlReferenceOf<'github'> | undefined {
  return matchGitHubRepositoryUrl(input) ?? matchGitHubWorkItemUrl(input)
}
