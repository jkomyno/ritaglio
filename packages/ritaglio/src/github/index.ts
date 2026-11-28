import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import { apiClient, GITHUB, repositoryFromUrl, repositoryName, type ExtractGitHubOptions } from './api'
import { GitHubError } from './error'
import { runExtraction } from '../internal/request'
import { readReadme, type GitHubReadme } from './readme'
import { escapeMarkdown } from '../internal/markdown'

export type { ExtractGitHubOptions } from './api'
export { GitHubError, GITHUB_ERROR_CODES, type GitHubErrorCode } from './error'
export type { GitHubReadme } from './readme'

export interface GitHubExtraction {
  repository: string
  canonicalUrl: string
  description: string | null
  defaultBranch: string
  topics: string[]
  stars: number
  commit: string
  readme?: GitHubReadme
  markdown: string
  links: string[]
}

function metadata(text?: string) {
  const value = asRecord(parseJson(text ?? 'null'))

  if (value?.private === true || value?.visibility === 'internal') {
    throw new GitHubError('unavailable', 'Expected a public repository.')
  }

  if (
    value?.private !== false ||
    typeof value.fullName !== 'string' ||
    !repositoryName.test(value.fullName) ||
    typeof value.defaultBranch !== 'string' ||
    !value.defaultBranch ||
    (value.description !== null && typeof value.description !== 'string') ||
    !Array.isArray(value.topics) ||
    !value.topics.every((topic: unknown): topic is string => typeof topic === 'string') ||
    typeof value.stargazersCount !== 'number'
  ) {
    throw new GitHubError('invalid_document', 'Invalid GitHub repository metadata.')
  }

  return {
    repository: value.fullName,
    canonicalUrl: 'https://github.com/' + value.fullName,
    defaultBranch: value.defaultBranch,
    description: value.description,
    topics: value.topics,
    stars: value.stargazersCount,
  }
}

/**
 * Extracts a public GitHub repository's metadata and its README at the default branch's current commit.
 *
 * @throws {GitHubError} With a code from `GITHUB_ERROR_CODES`: `invalid_url` before any request, `empty_repository`
 * for a repository without commits, or a shared transport code.
 */
export async function extractGitHub(input: string, options: ExtractGitHubOptions = {}): Promise<GitHubExtraction> {
  const requested = repositoryFromUrl(input)

  return runExtraction(GITHUB, options, async (session) => {
    const get = apiClient(session, options.env?.GH_TOKEN)
    const repo = metadata(await get('/repos/' + requested, 'application/vnd.github+json', 'repository'))
    const base = '/repos/' + repo.repository
    const commit = (
      await get(base + '/commits/' + encodeURIComponent(repo.defaultBranch), 'application/vnd.github.sha', 'commit')
    )?.trim()

    if (!commit || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) {
      throw new GitHubError('invalid_document', 'GitHub returned an invalid commit SHA.')
    }

    const html = await get(base + '/readme?ref=' + commit, 'application/vnd.github.html+json', 'readme')
    const readme = html === undefined ? undefined : readReadme(html, repo.repository, commit)
    const markdown =
      ['# ' + escapeMarkdown(repo.repository), repo.description && escapeMarkdown(repo.description), readme?.markdown]
        .filter(Boolean)
        .join('\n\n') + '\n'

    return { ...repo, commit, readme, markdown, links: readme?.links ?? [] }
  })
}
