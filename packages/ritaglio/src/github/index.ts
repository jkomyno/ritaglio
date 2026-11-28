import { asRecord } from '../internal/record'
import { apiClient, GitHubError, repositoryFromUrl, repositoryName, type ExtractGitHubOptions } from './api'
import { readReadme, type GitHubReadme } from './readme'
import { escapeMarkdown } from '../internal/markdown'

export { GitHubError, type ExtractGitHubOptions, type GitHubErrorCode } from './api'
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
  const value = asRecord(JSON.parse(text ?? 'null'))

  if (value?.private === true || value?.visibility === 'internal') {
    throw new GitHubError('repository_unavailable', 'Expected a public repository.')
  }

  if (
    value?.private !== false ||
    typeof value.full_name !== 'string' ||
    !repositoryName.test(value.full_name) ||
    typeof value.default_branch !== 'string' ||
    !value.default_branch ||
    (value.description !== null && typeof value.description !== 'string') ||
    !Array.isArray(value.topics) ||
    !value.topics.every((topic: unknown): topic is string => typeof topic === 'string') ||
    typeof value.stargazers_count !== 'number'
  ) {
    throw new GitHubError('invalid_document', 'Invalid GitHub repository metadata.')
  }

  return {
    repository: value.full_name,
    canonicalUrl: 'https://github.com/' + value.full_name,
    defaultBranch: value.default_branch,
    description: value.description,
    topics: value.topics,
    stars: value.stargazers_count,
  }
}

export async function extractGitHub(input: string, options: ExtractGitHubOptions = {}): Promise<GitHubExtraction> {
  const requested = repositoryFromUrl(input)
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

  signal.throwIfAborted()
  const get = apiClient(options, signal)

  try {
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
  } catch (error) {
    if (options.signal?.aborted) {
      throw options.signal.reason
    }

    if (timeout.aborted) {
      throw new GitHubError('timeout', 'GitHub exceeded the request deadline.')
    }

    if (error instanceof GitHubError) {
      throw error
    }

    if (error instanceof SyntaxError) {
      throw new GitHubError('invalid_document', 'Invalid GitHub repository response.')
    }

    throw new GitHubError('upstream_failure', 'Could not read the GitHub repository.')
  }
}
