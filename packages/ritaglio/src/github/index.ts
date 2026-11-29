import { apiClient, GITHUB } from './api'
import { GitHubError } from './error'
import { parseRepository } from './payload'
import { runExtraction } from '../internal/request'
import { readReadme, type GitHubReadme } from './readme'
import { escapeMarkdown } from '../internal/markdown'
import { credential } from '../internal/options'
import { matchGitHubRepositoryUrl } from './url'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'

export { GitHubError, GITHUB_ERROR_CODES, type GitHubErrorCode } from './error'
export type { GitHubReadme } from './readme'
export { extractGitHubWorkItem, type GitHubComment, type GitHubWorkItemExtraction } from './work-item'

/** Reads `env.GH_TOKEN`, then `env.GITHUB_TOKEN`, as the gh CLI does. */
export interface ExtractGitHubOptions extends CommonOptions {}

export interface GitHubExtraction extends ExtractionEnvelope<'github'> {
  kind?: never
  repository: string
  description: string | null
  defaultBranch: string
  topics: string[]
  stars: number
  commit: string
  readme?: GitHubReadme
}

/**
 * Extracts a public GitHub repository's metadata and its README at the default branch's current commit.
 *
 * @throws {GitHubError} With a code from `GITHUB_ERROR_CODES`: `invalidUrl` before any request, `emptyRepository`
 * for a repository without commits, or a shared transport code.
 */
export async function extractGitHub(input: string, options: ExtractGitHubOptions = {}): Promise<GitHubExtraction> {
  const requested = matchGitHubRepositoryUrl(input)?.repository

  if (!requested) {
    throw new GitHubError('invalidUrl', 'Expected a public GitHub repository URL.')
  }

  return runExtraction(GITHUB, options, async (session) => {
    const get = apiClient(session, credential(options.env, 'GH_TOKEN', 'GITHUB_TOKEN'))
    const repo = parseRepository(await get('/repos/' + requested, 'application/vnd.github+json', 'repository'))
    const base = '/repos/' + repo.repository
    const commit = (
      await get(base + '/commits/' + encodeURIComponent(repo.defaultBranch), 'application/vnd.github.sha', 'commit')
    )?.trim()

    if (!commit || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) {
      throw new GitHubError('invalidDocument', 'GitHub returned an invalid commit SHA.')
    }

    const html = await get(base + '/readme?ref=' + commit, 'application/vnd.github.html+json', 'readme')
    const rendered = html === undefined ? undefined : readReadme(html, repo.repository, commit)
    const canonicalUrl = 'https://github.com/' + repo.repository
    const markdown =
      [
        '# ' + escapeMarkdown(repo.repository),
        repo.description && escapeMarkdown(repo.description),
        rendered?.readme.markdown,
      ]
        .filter(Boolean)
        .join('\n\n') + '\n'

    return {
      source: 'github',
      schemaVersion: 1,
      canonicalUrl,
      citationUrl: rendered?.readme.sourceUrl ?? canonicalUrl + '/tree/' + commit,
      title: repo.repository,
      markdown,
      links: rendered?.links ?? [],
      images: rendered?.images ?? [],
      ...repo,
      commit,
      readme: rendered?.readme,
    }
  })
}
