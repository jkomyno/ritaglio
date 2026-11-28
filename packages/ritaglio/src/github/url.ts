import type { UrlReferenceOf } from '../internal/reference'

export const repositoryName: RegExp = /^[\w-]+\/[\w.-]+$/

/** Matches a public GitHub repository URL. Never throws. */
export function matchGitHubUrl(input: string): UrlReferenceOf<'github'> | undefined {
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
    return undefined
  }

  return { source: 'github', key: 'github:' + name.toLowerCase(), repository: name }
}
